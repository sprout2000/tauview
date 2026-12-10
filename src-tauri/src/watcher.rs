//! 表示中の画像があるフォルダを監視し、変化をフロントエンドに知らせる。

use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use notify_debouncer_mini::notify::{RecommendedWatcher, RecursiveMode};
use notify_debouncer_mini::{new_debouncer, DebounceEventResult, DebouncedEventBatch, Debouncer};
use tauri::{AppHandle, Emitter, State};

use crate::cmd;

/// 変化が続くとき（コピー中など）に、まとめて 1 回だけ知らせるための待ち時間
const DEBOUNCE: Duration = Duration::from_millis(300);

/// 監視中のフォルダ。新しいフォルダを監視するときに置き換え、古い監視は止まる
pub struct FolderWatcher {
    dir: String,
    _debouncer: Debouncer<RecommendedWatcher>,
}

pub type WatcherState = Mutex<Option<FolderWatcher>>;

#[derive(Clone, serde::Serialize)]
struct FolderChanged {
    /// watch_folder に渡されたフォルダ（フロントエンドで今のフォルダか確かめるため）
    dir: String,
    /// 変化のあとのフォルダ内の画像
    entries: Vec<PathBuf>,
    /// 変化したファイルの名前（パスの表記の違いに左右されないよう、名前だけにする）
    changed: Vec<String>,
}

/// 変化したファイルの名前を、重複なく返す
fn changed_names<'a>(paths: impl IntoIterator<Item = &'a Path>) -> Vec<String> {
    let mut names: Vec<String> = paths
        .into_iter()
        .filter_map(|path| path.file_name())
        .map(|name| name.to_string_lossy().into_owned())
        .collect();
    names.sort();
    names.dedup();
    names
}

/// フォルダの監視を始める（同じフォルダなら何もしない）
#[tauri::command]
pub fn watch_folder(
    app: AppHandle,
    state: State<'_, WatcherState>,
    dir: String,
) -> Result<(), String> {
    let mut current = state.lock().unwrap();
    if current.as_ref().is_some_and(|w| w.dir == dir) {
        return Ok(());
    }
    // 先に古い監視を止める
    *current = None;

    let watched = dir.clone();
    let mut debouncer = new_debouncer(DEBOUNCE, move |result: DebounceEventResult| {
        let changed = match result {
            Ok(DebouncedEventBatch::Events(events)) => {
                changed_names(events.iter().map(|e| e.path.as_path()))
            }
            // 取りこぼしがあったとき（Rescan など）は、一覧だけ送り直す
            Ok(_) => Vec::new(),
            Err(why) => {
                println!("Error while watching {watched}: {why:?}");
                return;
            }
        };
        let entries = cmd::list_images(Path::new(&watched));
        let _ = app.emit(
            "folder-changed",
            FolderChanged {
                dir: watched.clone(),
                entries,
                changed,
            },
        );
    })
    .map_err(|e| e.to_string())?;

    debouncer
        .watcher()
        .watch(Path::new(&dir), RecursiveMode::NonRecursive)
        .map_err(|e| e.to_string())?;

    *current = Some(FolderWatcher {
        dir,
        _debouncer: debouncer,
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn collects_unique_file_names() {
        let paths = [
            PathBuf::from("/photos/b.png"),
            PathBuf::from("/photos/a.png"),
            PathBuf::from("/photos/b.png"),
            PathBuf::from("/"),
        ];

        assert_eq!(
            changed_names(paths.iter().map(|p| p.as_path())),
            vec!["a.png".to_string(), "b.png".to_string()]
        );
    }
}
