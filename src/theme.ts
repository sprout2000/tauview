import { invoke } from "@tauri-apps/api/core";
import { type Event, listen } from "@tauri-apps/api/event";

export type ThemeMode = "system" | "light" | "dark";

/**
 * テーマを画面に反映する。
 * システムに合わせるときは属性を外し、CSS の prefers-color-scheme に任せる
 */
export const applyTheme = (mode: ThemeMode) => {
  const root = document.documentElement;
  if (mode === "light" || mode === "dark") {
    root.dataset.theme = mode;
  } else {
    delete root.dataset.theme;
  }
};

/** 保存されているテーマを読み込み、メニューで切り替えられたら反映する */
export const initTheme = async () => {
  try {
    applyTheme(await invoke<ThemeMode>("get_theme"));
  } catch (err) {
    console.log(`Error in get_theme(): ${err}`);
  }

  return listen("theme-changed", (e: Event<ThemeMode>) => {
    applyTheme(e.payload);
  });
};
