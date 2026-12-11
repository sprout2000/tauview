//! テーマ（システムに合わせる・ライト・ダーク）の保存と適用

use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::menu::MenuItemKind;
use tauri::window::Color;
use tauri::{AppHandle, Emitter, Manager, Runtime, State, Theme};

/// ダークのときの背景色（フロントエンドの App.scss の `--bg` と揃える）
const DARK_BACKGROUND: Color = Color(0x1e, 0x1e, 0x1e, 0xff);
/// ライトのときの背景色（フロントエンドの App.scss の `--bg` と揃える）
const LIGHT_BACKGROUND: Color = Color(0xf2, 0xf2, 0xf2, 0xff);

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Mode {
    #[default]
    System,
    Light,
    Dark,
}

impl Mode {
    pub const ALL: [Mode; 3] = [Mode::System, Mode::Light, Mode::Dark];

    /// 保存やフロントエンドとのやり取りに使う名前
    pub fn as_str(self) -> &'static str {
        match self {
            Mode::System => "system",
            Mode::Light => "light",
            Mode::Dark => "dark",
        }
    }

    pub fn parse(s: &str) -> Option<Mode> {
        Mode::ALL.into_iter().find(|mode| mode.as_str() == s.trim())
    }

    /// メニュー項目の ID（`theme-system` など）
    pub fn menu_id(self) -> String {
        format!("theme-{}", self.as_str())
    }

    pub fn from_menu_id(id: &str) -> Option<Mode> {
        id.strip_prefix("theme-").and_then(Mode::parse)
    }

    /// ウィンドウに設定するテーマ（`None` はシステムの設定に従う）
    fn window_theme(self) -> Option<Theme> {
        match self {
            Mode::System => None,
            Mode::Light => Some(Theme::Light),
            Mode::Dark => Some(Theme::Dark),
        }
    }
}

#[derive(Default)]
pub struct ThemeState(Mutex<Mode>);

/// 今のテーマ
pub fn current<R: Runtime>(app: &AppHandle<R>) -> Mode {
    app.try_state::<ThemeState>()
        .map(|state| *state.0.lock().unwrap())
        .unwrap_or_default()
}

fn config_file<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    app.path()
        .app_config_dir()
        .ok()
        .map(|dir| dir.join("theme"))
}

fn load<R: Runtime>(app: &AppHandle<R>) -> Mode {
    config_file(app)
        .and_then(|path| fs::read_to_string(path).ok())
        .and_then(|s| Mode::parse(&s))
        .unwrap_or_default()
}

fn save<R: Runtime>(app: &AppHandle<R>, mode: Mode) {
    let Some(path) = config_file(app) else {
        return;
    };
    if let Some(dir) = path.parent() {
        let _ = fs::create_dir_all(dir);
    }
    let _ = fs::write(path, mode.as_str());
}

/// ウィンドウのテーマ（タイトルバーなど）と、背景色を合わせる
fn apply<R: Runtime>(app: &AppHandle<R>) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.set_theme(current(app).window_theme());
    }
    apply_background(app);
}

/// ウィンドウの背景色を、今のテーマに合わせる（システムのテーマが変わったときにも呼ぶ）
pub fn apply_background<R: Runtime>(app: &AppHandle<R>) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };

    // システムに合わせるときは、ウィンドウが受け取ったシステムのテーマで決める
    let dark = match current(app) {
        Mode::Light => false,
        Mode::Dark => true,
        Mode::System => matches!(window.theme(), Ok(Theme::Dark)),
    };
    let color = if dark {
        DARK_BACKGROUND
    } else {
        LIGHT_BACKGROUND
    };
    let _ = window.set_background_color(Some(color));
}

/// 起動時に、保存しておいたテーマを読み込んで適用する
pub fn init<R: Runtime>(app: &AppHandle<R>) {
    let mode = load(app);
    *app.state::<ThemeState>().0.lock().unwrap() = mode;
    apply(app);
    refresh_menu(app);
}

/// メニューで選んだテーマに切り替えて保存し、フロントエンドに知らせる
pub fn set<R: Runtime>(app: &AppHandle<R>, mode: Mode) {
    *app.state::<ThemeState>().0.lock().unwrap() = mode;
    save(app, mode);
    apply(app);
    refresh_menu(app);
    let _ = app.emit("theme-changed", mode.as_str());
}

/// メニューバーのチェックを今のテーマに合わせる（Windows の右クリックメニューは毎回作り直す）。
///
/// メニューを作り直すと、Linux（GTK）で古いメニューのショートカットを外すときに
/// 警告が出るので、テーマの項目のチェックだけを書き換える
fn refresh_menu<R: Runtime>(app: &AppHandle<R>) {
    let Some(menu) = app.menu() else {
        return;
    };
    let current = current(app);
    if let Ok(items) = menu.items() {
        check_items(items, current);
    }
}

/// サブメニューをたどって、テーマの項目のチェックを付け直す
fn check_items<R: Runtime>(items: Vec<MenuItemKind<R>>, current: Mode) {
    for item in items {
        match item {
            MenuItemKind::Submenu(submenu) => {
                if let Ok(children) = submenu.items() {
                    check_items(children, current);
                }
            }
            MenuItemKind::Check(check) => {
                if let Some(mode) = Mode::from_menu_id(check.id().as_ref()) {
                    let _ = check.set_checked(mode == current);
                }
            }
            _ => {}
        }
    }
}

/// フロントエンドが起動時に今のテーマを受け取る
#[tauri::command]
pub fn get_theme(state: State<'_, ThemeState>) -> &'static str {
    state.0.lock().unwrap().as_str()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_saved_modes() {
        for mode in Mode::ALL {
            assert_eq!(Mode::parse(mode.as_str()), Some(mode));
        }
        assert_eq!(Mode::parse("dark\n"), Some(Mode::Dark));
        assert_eq!(Mode::parse("blue"), None);
    }

    #[test]
    fn maps_menu_ids_to_modes() {
        for mode in Mode::ALL {
            assert_eq!(Mode::from_menu_id(&mode.menu_id()), Some(mode));
        }
        assert_eq!(Mode::from_menu_id("theme-blue"), None);
        assert_eq!(Mode::from_menu_id("dark"), None);
    }

    #[test]
    fn follows_the_system_by_default() {
        assert_eq!(Mode::default(), Mode::System);
        assert_eq!(Mode::System.window_theme(), None);
        assert_eq!(Mode::Dark.window_theme(), Some(Theme::Dark));
        assert_eq!(Mode::Light.window_theme(), Some(Theme::Light));
    }
}
