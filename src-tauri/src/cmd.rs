use std::env::consts;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

use crate::format;

#[derive(Clone, serde::Serialize)]
pub struct Payload {
    pub message: Option<PathBuf>,
}

/// 関連付けやコマンドライン引数で渡されたファイルを、フロントエンドの準備ができるまで預かる
#[derive(Default)]
pub struct Opened {
    ready: bool,
    pending: Option<PathBuf>,
}

pub type OpenedState = Mutex<Opened>;

/// ファイルを開く。フロントエンドの準備ができていなければ預かっておく
pub fn open_path(app: &AppHandle, path: PathBuf) {
    let state = app.state::<OpenedState>();
    let mut opened = state.lock().unwrap();
    if opened.ready {
        app.emit(
            "open",
            Payload {
                message: Some(path),
            },
        )
        .expect("Error while emitting open event");
    } else {
        opened.pending = Some(path);
    }
}

fn is_dot(path: &Path) -> bool {
    match path.file_name().and_then(|name| name.to_str()) {
        Some(name) => {
            if consts::OS == "macos" {
                name.starts_with('.')
            } else {
                name.starts_with("._")
            }
        }
        None => true,
    }
}

/// フロントエンドの準備ができたことを受け取り、預かっていたファイルを返す。
/// 起動直後の白い画面を見せないように、ウィンドウはここで初めて表示する
#[tauri::command]
pub fn frontend_ready(window: WebviewWindow, state: State<'_, OpenedState>) -> Option<PathBuf> {
    let _ = window.show();
    let _ = window.set_focus();

    let mut opened = state.lock().unwrap();
    opened.ready = true;
    opened.pending.take()
}

#[tauri::command]
pub async fn open_dialog(app: AppHandle) -> Option<PathBuf> {
    let extensions = format::dialog_extensions();
    let extensions: Vec<&str> = extensions.iter().map(String::as_str).collect();
    app.dialog()
        .file()
        .add_filter("Image File", &extensions)
        .blocking_pick_file()
        .and_then(|f| f.into_path().ok())
}

#[tauri::command]
pub async fn mime_check(filepath: String) -> bool {
    format::detect(filepath).is_some()
}

#[tauri::command]
pub async fn move_to_trash(url: String) -> Result<(), String> {
    let result = trash::delete(url).map_err(|error| error.to_string());
    // 直後の get_entries が、消したファイルを含む古い一覧を返さないようにする
    crate::watcher::invalidate();
    result
}

/// フォルダ内の画像を名前順に返す（隠しファイルとフォルダは除く）
pub fn list_images(dir: &Path) -> Vec<PathBuf> {
    let entries = match fs::read_dir(dir) {
        Err(why) => {
            println!("Error in read_dir(): {:?}", why);
            return Vec::new();
        }
        Ok(list) => list,
    };

    let mut paths = entries
        .filter_map(|entry| entry.ok().map(|e| e.path()))
        .filter(|path| !path.is_dir() && !is_dot(path) && format::detect(path).is_some())
        .collect::<Vec<PathBuf>>();

    paths.sort();
    paths
}

#[tauri::command]
pub async fn get_entries(dir: String) -> Vec<PathBuf> {
    // 監視中のフォルダは、通知で更新した一覧を使い回す（数秒ごとには読み直す）
    crate::watcher::cached_entries(&dir)
}

#[cfg(test)]
mod tests {
    use super::*;

    const PNG: &[u8] = b"\x89PNG\r\n\x1a\n0000IHDR";

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("tauview-cmd-{}-{}", std::process::id(), name));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn detects_hidden_files() {
        assert!(is_dot(Path::new("/photos/._a.png")));
        assert!(!is_dot(Path::new("/photos/a.png")));
        assert_eq!(
            is_dot(Path::new("/photos/.a.png")),
            cfg!(target_os = "macos")
        );
    }

    #[test]
    fn checks_whether_a_file_is_an_image() {
        let dir = temp_dir("mime");
        fs::write(dir.join("a.png"), PNG).unwrap();
        fs::write(dir.join("a.txt"), b"hello").unwrap();

        let check = |name: &str| {
            tauri::async_runtime::block_on(mime_check(
                dir.join(name).to_string_lossy().into_owned(),
            ))
        };
        assert!(check("a.png"));
        assert!(!check("a.txt"));
        assert!(!check("missing.png"));
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn lists_only_images_in_order() {
        let dir = temp_dir("entries");
        fs::write(dir.join("c.png"), PNG).unwrap();
        fs::write(dir.join("a.png"), PNG).unwrap();
        fs::write(dir.join("b.txt"), b"hello").unwrap();
        fs::write(dir.join("._d.png"), PNG).unwrap();
        fs::create_dir(dir.join("e.png")).unwrap();

        let entries =
            tauri::async_runtime::block_on(get_entries(dir.to_string_lossy().into_owned()));

        assert_eq!(entries, vec![dir.join("a.png"), dir.join("c.png")]);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn returns_nothing_for_a_missing_folder() {
        let entries =
            tauri::async_runtime::block_on(get_entries("/path/that/does/not/exist".to_string()));

        assert!(entries.is_empty());
    }
}
