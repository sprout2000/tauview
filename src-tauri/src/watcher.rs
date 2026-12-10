//! 表示中の画像があるフォルダを監視し、変化をフロントエンドに知らせる。

use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};

use notify_debouncer_mini::notify::{RecommendedWatcher, RecursiveMode};
use notify_debouncer_mini::{new_debouncer, DebounceEventResult, DebouncedEventBatch, Debouncer};
use tauri::{AppHandle, Emitter, State};

use crate::cmd;

/// 変化が続くとき（コピー中など）に、まとめて 1 回だけ知らせるための待ち時間
const DEBOUNCE: Duration = Duration::from_millis(300);

/// フォルダ内の画像の一覧をこの時間だけ使い回す。
/// 監視の通知が届かない場所（WSL の /mnt/c やネットワークドライブなど）でも、
/// この時間がたてば読み直すので、一覧が古いままにならない
const MAX_AGE: Duration = Duration::from_secs(5);

/// 最後に読んだフォルダ内の画像の一覧（フォルダは 1 つだけ覚える）
struct CachedList {
    dir: String,
    entries: Vec<PathBuf>,
    updated: Instant,
}

static CACHE: LazyLock<Mutex<Option<CachedList>>> = LazyLock::new(|| Mutex::new(None));

fn store(cache: &Mutex<Option<CachedList>>, dir: &str, entries: &[PathBuf], now: Instant) {
    *cache.lock().unwrap() = Some(CachedList {
        dir: dir.to_string(),
        entries: entries.to_vec(),
        updated: now,
    });
}

fn entries_with(
    cache: &Mutex<Option<CachedList>>,
    dir: &str,
    now: Instant,
    read: impl FnOnce(&Path) -> Vec<PathBuf>,
) -> Vec<PathBuf> {
    if let Some(cached) = cache.lock().unwrap().as_ref() {
        if cached.dir == dir && now.duration_since(cached.updated) < MAX_AGE {
            return cached.entries.clone();
        }
    }

    // フォルダの読み直しは時間がかかるので、ロックを外して行う
    let entries = read(Path::new(dir));
    store(cache, dir, &entries, now);
    entries
}

/// フォルダ内の画像の一覧を返す。監視の通知で更新した一覧があればそれを使い、
/// なければ（または MAX_AGE より古ければ）読み直す
pub fn cached_entries(dir: &str) -> Vec<PathBuf> {
    entries_with(&CACHE, dir, Instant::now(), cmd::list_images)
}

/// 一覧を捨てる（アプリ自身がファイルを消したときなど、通知を待たずに読み直すため）
pub fn invalidate() {
    *CACHE.lock().unwrap() = None;
}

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
        store(&CACHE, &watched, &entries, Instant::now());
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

    fn list(names: &[&str]) -> Vec<PathBuf> {
        names.iter().map(PathBuf::from).collect()
    }

    #[test]
    fn reuses_a_fresh_list_for_the_same_folder() {
        let cache = Mutex::new(None);
        let start = Instant::now();

        let first = entries_with(&cache, "/photos", start, |_| list(&["a.png"]));
        let second = entries_with(&cache, "/photos", start + Duration::from_secs(1), |_| {
            panic!("should not read the folder again")
        });

        assert_eq!(first, list(&["a.png"]));
        assert_eq!(second, list(&["a.png"]));
    }

    #[test]
    fn reads_again_when_the_list_is_old_or_for_another_folder() {
        let cache = Mutex::new(None);
        let start = Instant::now();
        entries_with(&cache, "/photos", start, |_| list(&["a.png"]));

        let old = entries_with(&cache, "/photos", start + MAX_AGE, |_| list(&["b.png"]));
        assert_eq!(old, list(&["b.png"]));

        let other = entries_with(&cache, "/other", start + MAX_AGE, |_| list(&["c.png"]));
        assert_eq!(other, list(&["c.png"]));
    }

    #[test]
    fn uses_the_list_stored_by_the_watcher() {
        let cache = Mutex::new(None);
        let start = Instant::now();
        entries_with(&cache, "/photos", start, |_| list(&["a.png"]));

        store(&cache, "/photos", &list(&["a.png", "b.png"]), start);
        let entries = entries_with(&cache, "/photos", start, |_| {
            panic!("should not read the folder again")
        });

        assert_eq!(entries, list(&["a.png", "b.png"]));
    }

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
