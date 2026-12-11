use std::collections::{HashMap, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::SystemTime;
use tauri::http::{header::CONTENT_TYPE, Request, Response, StatusCode};

use crate::format::{self, Format};

/// 変換結果をメモリに保持する数（サムネイルは小さいので多めに、等倍は大きいので少なめに）
const THUMB_CACHE_SIZE: usize = 512;
const FULL_CACHE_SIZE: usize = 8;

/// ファイルが変わったら別のキーになるように、更新日時とサイズも含める
#[derive(Clone, PartialEq, Eq, Hash)]
struct CacheKey {
    path: PathBuf,
    modified: Option<SystemTime>,
    len: u64,
}

type Converted = Arc<(Vec<u8>, &'static str)>;

/// 古いものから捨てる簡単なキャッシュ
struct Cache {
    capacity: usize,
    map: HashMap<CacheKey, Converted>,
    order: VecDeque<CacheKey>,
}

impl Cache {
    fn new(capacity: usize) -> Self {
        Cache {
            capacity,
            map: HashMap::new(),
            order: VecDeque::new(),
        }
    }

    fn get(&self, key: &CacheKey) -> Option<Converted> {
        self.map.get(key).cloned()
    }

    fn insert(&mut self, key: CacheKey, value: Converted) {
        if self.map.insert(key.clone(), value).is_none() {
            self.order.push_back(key);
        }
        while self.order.len() > self.capacity {
            if let Some(old) = self.order.pop_front() {
                self.map.remove(&old);
            }
        }
    }
}

static THUMB_CACHE: LazyLock<Mutex<Cache>> =
    LazyLock::new(|| Mutex::new(Cache::new(THUMB_CACHE_SIZE)));
static FULL_CACHE: LazyLock<Mutex<Cache>> =
    LazyLock::new(|| Mutex::new(Cache::new(FULL_CACHE_SIZE)));

fn cache_key(path: &Path) -> Option<CacheKey> {
    let meta = std::fs::metadata(path).ok()?;
    Some(CacheKey {
        path: path.to_path_buf(),
        modified: meta.modified().ok(),
        len: meta.len(),
    })
}

/// 変換が必要な画像を、キャッシュがあればそれを、なければ変換して返す
fn convert_cached(path: &Path, format: Format, thumbnail: bool) -> Result<Converted, String> {
    let cache = if thumbnail { &THUMB_CACHE } else { &FULL_CACHE };
    let key = cache_key(path).ok_or("failed to read metadata")?;

    if let Some(hit) = cache.lock().unwrap().get(&key) {
        return Ok(hit);
    }

    // 変換は時間がかかるので、ロックを外して行う
    let converted = Arc::new(format::convert(path, format, thumbnail)?);
    cache.lock().unwrap().insert(key, converted.clone());
    Ok(converted)
}

/// URL のクエリに `size=thumb` があればサムネイルを要求している
fn wants_thumbnail(query: Option<&str>) -> bool {
    query
        .map(|q| q.split('&').any(|pair| pair == "size=thumb"))
        .unwrap_or(false)
}

/// `convertFileSrc(path, "tauview")` で作った URL のパス部分を元のファイルパスに戻す
fn decode_path(encoded: &str) -> Option<PathBuf> {
    let bytes = encoded.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hex = std::str::from_utf8(bytes.get(i + 1..i + 3)?).ok()?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok().map(PathBuf::from)
}

fn error(status: StatusCode) -> Response<Vec<u8>> {
    Response::builder().status(status).body(Vec::new()).unwrap()
}

/// 画像を WebView に渡す。WebView が表示できない形式（RAW・ICNS）は変換する
pub fn handle(request: &Request<Vec<u8>>) -> Response<Vec<u8>> {
    let Some(path) = decode_path(request.uri().path().trim_start_matches('/')) else {
        return error(StatusCode::BAD_REQUEST);
    };

    let Some(format) = format::detect(&path) else {
        return error(StatusCode::UNSUPPORTED_MEDIA_TYPE);
    };

    let result = if format.is_native() {
        std::fs::read(&path)
            .map(|bytes| (bytes, format.mime()))
            .map_err(|e| e.to_string())
    } else {
        let thumbnail = wants_thumbnail(request.uri().query());
        convert_cached(&path, format, thumbnail).map(|c| (c.0.clone(), c.1))
    };

    match result {
        Ok((bytes, mime)) => Response::builder()
            .status(StatusCode::OK)
            .header(CONTENT_TYPE, mime)
            .body(bytes)
            .unwrap(),
        Err(why) => {
            println!("Error while loading {}: {}", path.display(), why);
            error(StatusCode::NOT_FOUND)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_encoded_paths() {
        assert_eq!(
            decode_path("%2FUsers%2Ffoo%2F%E7%94%BB%E5%83%8F.png"),
            Some(PathBuf::from("/Users/foo/画像.png"))
        );
        assert_eq!(
            decode_path("C%3A%5CUsers%5Cfoo.png"),
            Some(PathBuf::from("C:\\Users\\foo.png"))
        );
        assert_eq!(decode_path("%2"), None);
    }

    fn temp_dir(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("tauview-protocol-{}-{}", std::process::id(), name));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn request(path: &Path, query: Option<&str>) -> Request<Vec<u8>> {
        let encoded: String = path
            .to_string_lossy()
            .bytes()
            .map(|b| format!("%{b:02X}"))
            .collect();
        let uri = match query {
            Some(q) => format!("tauview://localhost/{encoded}?{q}"),
            None => format!("tauview://localhost/{encoded}"),
        };
        Request::builder().uri(uri).body(Vec::new()).unwrap()
    }

    #[test]
    fn serves_native_images_as_they_are() {
        let dir = temp_dir("native");
        let path = dir.join("画像.png");
        let bytes = b"\x89PNG\r\n\x1a\n0000IHDR".to_vec();
        std::fs::write(&path, &bytes).unwrap();

        let response = handle(&request(&path, None));

        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(response.headers()[CONTENT_TYPE], "image/png");
        assert_eq!(response.body(), &bytes);
        std::fs::remove_dir_all(dir).unwrap();
    }

    /// フロントエンドの `encodeURIComponent` と同じように、URL で特別な意味を持つ文字だけを変換する
    fn encode_uri_component(s: &str) -> String {
        s.bytes()
            .map(|b| match b {
                b'A'..=b'Z'
                | b'a'..=b'z'
                | b'0'..=b'9'
                | b'-'
                | b'_'
                | b'.'
                | b'!'
                | b'~'
                | b'*'
                | b'\''
                | b'('
                | b')' => (b as char).to_string(),
                _ => format!("%{b:02X}"),
            })
            .collect()
    }

    #[test]
    fn decodes_paths_with_url_special_characters() {
        for name in [
            "a#1.png", "b?.png", "100%.png", "%20.png", "c+d.png", "a b.png",
        ] {
            let path = format!("/tmp/{name}");
            assert_eq!(
                decode_path(&encode_uri_component(&path)),
                Some(PathBuf::from(&path)),
                "{name}"
            );
        }
    }

    #[test]
    fn serves_files_with_url_special_characters() {
        let dir = temp_dir("special");
        let bytes = b"\x89PNG\r\n\x1a\n0000IHDR".to_vec();

        // Windows では `?` をファイル名に使えない
        let mut names = vec!["a#1.png", "100%.png", "%20.png", "c+d.png", "#?%+.png"];
        if cfg!(windows) {
            names.retain(|name| !name.contains('?'));
        } else {
            names.push("b?.png");
        }

        for name in names {
            let path = dir.join(name);
            std::fs::write(&path, &bytes).unwrap();

            let encoded = encode_uri_component(&path.to_string_lossy());
            for uri in [
                format!("tauview://localhost/{encoded}"),
                format!("tauview://localhost/{encoded}?size=thumb&v=1"),
            ] {
                let request = Request::builder().uri(&uri).body(Vec::new()).unwrap();
                let response = handle(&request);
                assert_eq!(response.status(), StatusCode::OK, "{uri}");
                assert_eq!(response.body(), &bytes, "{uri}");
            }
        }
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn rejects_files_that_are_not_images() {
        let dir = temp_dir("not-image");
        let path = dir.join("notes.txt");
        std::fs::write(&path, b"hello").unwrap();

        assert_eq!(
            handle(&request(&path, None)).status(),
            StatusCode::UNSUPPORTED_MEDIA_TYPE
        );
        assert_eq!(
            handle(&request(&dir.join("missing.png"), None)).status(),
            StatusCode::UNSUPPORTED_MEDIA_TYPE
        );
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn rejects_malformed_paths() {
        let request = Request::builder()
            .uri("tauview://localhost/%E3%81")
            .body(Vec::new())
            .unwrap();

        assert_eq!(handle(&request).status(), StatusCode::BAD_REQUEST);
    }

    #[cfg(not(target_os = "macos"))]
    #[test]
    fn converts_and_caches_tiff() {
        use image::{DynamicImage, ImageFormat, RgbImage};

        let dir = temp_dir("tiff");
        let path = dir.join("photo.tiff");
        DynamicImage::ImageRgb8(RgbImage::new(600, 300))
            .save_with_format(&path, ImageFormat::Tiff)
            .unwrap();

        let full = handle(&request(&path, None));
        assert_eq!(full.status(), StatusCode::OK);
        assert_eq!(full.headers()[CONTENT_TYPE], "image/jpeg");
        let decoded = image::load_from_memory(full.body()).unwrap();
        assert_eq!((decoded.width(), decoded.height()), (600, 300));

        let thumb = handle(&request(&path, Some("size=thumb")));
        let decoded = image::load_from_memory(thumb.body()).unwrap();
        assert_eq!((decoded.width(), decoded.height()), (256, 128));

        // 2 回目はキャッシュから同じ内容が返る
        let again = handle(&request(&path, Some("size=thumb")));
        assert_eq!(again.body(), thumb.body());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn evicts_the_oldest_cache_entry() {
        let key = |name: &str| CacheKey {
            path: PathBuf::from(name),
            modified: None,
            len: 0,
        };
        let value = || Arc::new((Vec::new(), "image/png"));
        let mut cache = Cache::new(2);

        cache.insert(key("a"), value());
        cache.insert(key("b"), value());
        cache.insert(key("a"), value());
        assert_eq!(cache.order.len(), 2);

        cache.insert(key("c"), value());
        assert!(cache.get(&key("a")).is_none());
        assert!(cache.get(&key("b")).is_some());
        assert!(cache.get(&key("c")).is_some());
    }

    #[test]
    fn parses_thumbnail_query() {
        assert!(wants_thumbnail(Some("size=thumb")));
        assert!(wants_thumbnail(Some("a=1&size=thumb")));
        assert!(!wants_thumbnail(Some("size=full")));
        assert!(!wants_thumbnail(None));
    }
}
