//! Windows・Linux で、WebView が表示できない画像（TIFF・ICNS・JPEG XL、Linux では AVIF も）を変換する。
//!
//! AVIF 以外は Rust だけで書かれたクレートなので、システムのライブラリは要らない。
//! AVIF（Linux のみ）はシステムの libdav1d を使う。
//! macOS では WebKit と ImageIO で表示するので、このモジュールは使わない。

use std::fs::File;
use std::io::{BufReader, Cursor};
use std::path::Path;

use icns::IconFamily;
use image::codecs::jpeg::JpegEncoder;
use image::{DynamicImage, ImageFormat, ImageReader};
use jxl_oxide::integration::JxlDecoder;

use crate::format::THUMB_PIXEL_SIZE;

/// 写真向けの JPEG の画質
const JPEG_QUALITY: u8 = 90;

fn open(path: &Path) -> Result<BufReader<File>, String> {
    File::open(path)
        .map(BufReader::new)
        .map_err(|e| e.to_string())
}

/// 透過があれば PNG、なければ JPEG にする（大きな写真を速く渡すため）
fn encode(image: DynamicImage) -> Result<(Vec<u8>, &'static str), String> {
    let mut buf = Cursor::new(Vec::new());

    if image.color().has_alpha() {
        image
            .into_rgba8()
            .write_to(&mut buf, ImageFormat::Png)
            .map_err(|e| e.to_string())?;
        Ok((buf.into_inner(), "image/png"))
    } else {
        JpegEncoder::new_with_quality(&mut buf, JPEG_QUALITY)
            .encode_image(&image.into_rgb8())
            .map_err(|e| e.to_string())?;
        Ok((buf.into_inner(), "image/jpeg"))
    }
}

/// サムネイルなら縮小してから変換する
fn finish(image: DynamicImage, thumbnail: bool) -> Result<(Vec<u8>, &'static str), String> {
    if thumbnail {
        encode(image.thumbnail(THUMB_PIXEL_SIZE, THUMB_PIXEL_SIZE))
    } else {
        encode(image)
    }
}

/// TIFF を変換する
pub fn convert_tiff(path: &Path, thumbnail: bool) -> Result<(Vec<u8>, &'static str), String> {
    let image = ImageReader::new(open(path)?)
        .with_guessed_format()
        .map_err(|e| e.to_string())?
        .decode()
        .map_err(|e| e.to_string())?;
    finish(image, thumbnail)
}

/// AVIF を変換する（Linux のみ。WebView2 は AVIF を表示できるので Windows では使わない）
#[cfg(target_os = "linux")]
pub fn convert_avif(path: &Path, thumbnail: bool) -> Result<(Vec<u8>, &'static str), String> {
    let mut reader = ImageReader::new(open(path)?);
    reader.set_format(ImageFormat::Avif);
    let image = reader.decode().map_err(|e| e.to_string())?;
    finish(image, thumbnail)
}

/// JPEG XL を変換する。
/// 埋め込みの ICC プロファイルによる色変換はしないので、sRGB 以外の画像は色が少し変わることがある
pub fn convert_jxl(path: &Path, thumbnail: bool) -> Result<(Vec<u8>, &'static str), String> {
    let decoder = JxlDecoder::new(open(path)?).map_err(|e| e.to_string())?;
    let image = DynamicImage::from_decoder(decoder).map_err(|e| e.to_string())?;
    finish(image, thumbnail)
}

/// ICNS を PNG に変換する。
/// 等倍表示ではいちばん大きい解像度を、サムネイルではサムネイルの大きさ以上で最小のものを使う。
/// JPEG 2000 で保存されたアイコンは読めないので、読めるものが見つかるまで次の候補を試す
pub fn convert_icns(path: &Path, thumbnail: bool) -> Result<(Vec<u8>, &'static str), String> {
    let family = IconFamily::read(open(path)?).map_err(|e| e.to_string())?;

    let mut types = family.available_icons();
    types.sort_by_key(|t| t.pixel_width());

    let mut candidates: Vec<_> = if thumbnail {
        let (small, large): (Vec<_>, Vec<_>) = types
            .into_iter()
            .partition(|t| t.pixel_width() < THUMB_PIXEL_SIZE);
        // 大きい側は小さい順、足りなければ小さい側を大きい順に
        large.into_iter().chain(small.into_iter().rev()).collect()
    } else {
        types.into_iter().rev().collect()
    };

    let mut last_error = String::from("no icon in the file");
    for icon_type in candidates.drain(..) {
        match family.get_icon_with_type(icon_type) {
            Ok(image) => {
                let mut png = Vec::new();
                image.write_png(&mut png).map_err(|e| e.to_string())?;
                return Ok((png, "image/png"));
            }
            Err(e) => last_error = e.to_string(),
        }
    }
    Err(last_error)
}

#[cfg(test)]
mod tests {
    use super::*;
    use icns::{IconType, PixelFormat};
    use image::{RgbImage, RgbaImage};
    use std::path::PathBuf;

    fn temp_dir(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("tauview-decode-{}-{}", std::process::id(), name));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn size_of(data: &[u8]) -> (u32, u32) {
        let image = image::load_from_memory(data).unwrap();
        (image.width(), image.height())
    }

    #[test]
    fn converts_tiff_without_alpha_to_jpeg() {
        let dir = temp_dir("tiff-rgb");
        let path = dir.join("photo.tif");
        DynamicImage::ImageRgb8(RgbImage::new(400, 800))
            .save_with_format(&path, ImageFormat::Tiff)
            .unwrap();

        let (data, mime) = convert_tiff(&path, false).unwrap();
        assert_eq!(mime, "image/jpeg");
        assert_eq!(size_of(&data), (400, 800));

        let (data, _) = convert_tiff(&path, true).unwrap();
        assert_eq!(size_of(&data), (128, 256));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn converts_tiff_with_alpha_to_png() {
        let dir = temp_dir("tiff-rgba");
        let path = dir.join("icon.tiff");
        DynamicImage::ImageRgba8(RgbaImage::new(64, 64))
            .save_with_format(&path, ImageFormat::Tiff)
            .unwrap();

        let (data, mime) = convert_tiff(&path, false).unwrap();
        assert_eq!(mime, "image/png");
        assert_eq!(size_of(&data), (64, 64));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn picks_the_right_icns_size() {
        let dir = temp_dir("icns");
        let path = dir.join("app.icns");
        let mut family = IconFamily::new();
        for (size, icon_type) in [
            (32, IconType::RGBA32_32x32),
            (256, IconType::RGBA32_256x256),
            (512, IconType::RGBA32_512x512),
        ] {
            let image = icns::Image::new(PixelFormat::RGBA, size, size);
            family.add_icon_with_type(&image, icon_type).unwrap();
        }
        family.write(File::create(&path).unwrap()).unwrap();

        let (data, mime) = convert_icns(&path, false).unwrap();
        assert_eq!(mime, "image/png");
        assert_eq!(size_of(&data), (512, 512));

        let (data, _) = convert_icns(&path, true).unwrap();
        assert_eq!(size_of(&data), (256, 256));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn reports_broken_files() {
        let dir = temp_dir("broken");
        let path = dir.join("broken.jxl");
        std::fs::write(&path, b"not an image").unwrap();

        assert!(convert_jxl(&path, false).is_err());
        assert!(convert_tiff(&path, false).is_err());
        assert!(convert_icns(&path, false).is_err());
        std::fs::remove_dir_all(dir).unwrap();
    }
}
