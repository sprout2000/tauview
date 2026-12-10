// App のテストで使う Tauri API の偽物。
// 各テストファイルで vi.mock から読み込み、同じ状態（tauri）を共有する

import { screen, waitFor } from "@testing-library/react";
import { expect, vi } from "vitest";

type Listener = (e: { payload: unknown }) => void;
type DragDropEvent = {
  payload: { type: string; paths?: string[] };
};

export const tauri = {
  files: [] as string[],
  listeners: new Map<string, Listener>(),
  dragDrop: null as ((e: DragDropEvent) => Promise<void>) | null,
  invoke: vi.fn(),
  setTitle: vi.fn(async (_title: string) => {}),
  setFullscreen: vi.fn(async (_fullscreen: boolean) => {}),
  isFullscreen: vi.fn(async () => false),
  minimize: vi.fn(async () => {}),
  reload: vi.fn(),
};

export const coreModule = {
  invoke: (...args: unknown[]) => tauri.invoke(...args),
  convertFileSrc: (path: string, protocol = "asset") =>
    `${protocol}://localhost/${encodeURIComponent(path)}`,
};

export const eventModule = {
  listen: async (name: string, cb: Listener) => {
    tauri.listeners.set(name, cb);
    // 古いリスナーの解除が、あとから登録したリスナーを消さないようにする
    return () => {
      if (tauri.listeners.get(name) === cb) tauri.listeners.delete(name);
    };
  },
};

export const pathModule = {
  dirname: async (path: string) => path.replace(/[/\\][^/\\]*$/, ""),
};

export const windowModule = {
  getCurrentWindow: () => ({
    setTitle: tauri.setTitle,
    setFullscreen: tauri.setFullscreen,
    isFullscreen: tauri.isFullscreen,
    minimize: tauri.minimize,
  }),
};

export const webviewModule = {
  getCurrentWebview: () => ({
    onDragDropEvent: async (cb: (e: DragDropEvent) => Promise<void>) => {
      tauri.dragDrop = cb;
      return () => {
        if (tauri.dragDrop === cb) tauri.dragDrop = null;
      };
    },
  }),
};

export const reloadModule = {
  reload: () => tauri.reload(),
};

// Leaflet で描く View は、表示中のパスを出すだけの部品に置き換える
export const viewModule = {
  View: ({ url, hidden }: { url: string; hidden?: boolean }) => (
    <div data-testid="view" data-hidden={hidden ? "true" : "false"}>
      {url}
    </div>
  ),
};

/** 既定の動作に戻す（a.png・b.png・c.png の 3 枚があるフォルダ） */
export const resetTauri = () => {
  tauri.files = ["/photos/a.png", "/photos/b.png", "/photos/c.png"];
  tauri.listeners.clear();
  tauri.dragDrop = null;
  for (const fn of [
    tauri.setTitle,
    tauri.setFullscreen,
    tauri.isFullscreen,
    tauri.minimize,
    tauri.reload,
  ]) {
    fn.mockClear();
  }
  tauri.invoke.mockReset();
  tauri.invoke.mockImplementation(
    async (cmd: string, args?: Record<string, string>) => {
      switch (cmd) {
        case "frontend_ready":
          return null;
        case "mime_check":
          return !args?.filepath?.endsWith(".txt");
        case "get_entries":
          return [...tauri.files];
        case "open_dialog":
          return "/photos/b.png";
        case "move_to_trash":
          tauri.files = tauri.files.filter((f) => f !== args?.url);
          return null;
        default:
          return null;
      }
    },
  );
};

export const emit = (name: string, payload: unknown = null) => {
  const listener = tauri.listeners.get(name);
  if (!listener) throw new Error(`no listener for ${name}`);
  listener({ payload });
};

/**
 * 表示中の画像が path になり、1 枚表示に戻るまで待つ。
 * 画面だけでなくタイトルも待つのは、useEffect（キーやメニューの処理の登録）が
 * 終わってから次の操作をするため（タイトルを変える useEffect はそれらより後に動く）
 */
export const expectCurrent = async (path: string) => {
  const name = path.replace(/.+(\/|\\)/, "");
  await waitFor(() => {
    expect(screen.getByTestId("view")).toHaveTextContent(path);
    expect(screen.getByTestId("view")).toHaveAttribute("data-hidden", "false");
    expect(tauri.setTitle).toHaveBeenLastCalledWith(name);
  });
};

export const openFile = async (path: string) => {
  await waitFor(() => expect(tauri.listeners.has("open")).toBe(true));
  emit("open", { message: path });
  await expectCurrent(path);
};
