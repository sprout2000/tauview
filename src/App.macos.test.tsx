import { fireEvent, render, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { expectCurrent, openFile, resetTauri, tauri } from "./test/tauri";

// App は読み込み時に OS を判定するので、読み込む前に macOS のユーザーエージェントにする
vi.hoisted(() => {
  Object.defineProperty(window.navigator, "userAgent", {
    value:
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15",
    configurable: true,
  });
});

vi.mock(
  "@tauri-apps/api/core",
  async () => (await import("./test/tauri")).coreModule,
);
vi.mock(
  "@tauri-apps/api/event",
  async () => (await import("./test/tauri")).eventModule,
);
vi.mock(
  "@tauri-apps/api/path",
  async () => (await import("./test/tauri")).pathModule,
);
vi.mock(
  "@tauri-apps/api/window",
  async () => (await import("./test/tauri")).windowModule,
);
vi.mock(
  "@tauri-apps/api/webview",
  async () => (await import("./test/tauri")).webviewModule,
);
vi.mock("./reload", async () => (await import("./test/tauri")).reloadModule);
vi.mock("./View", async () => (await import("./test/tauri")).viewModule);

beforeEach(() => {
  resetTauri();
});

describe("App on macOS", () => {
  it("shows the menu on right click", async () => {
    render(<App />);

    fireEvent.contextMenu(window);

    await waitFor(() =>
      expect(tauri.invoke).toHaveBeenCalledWith("show_context_menu"),
    );
  });

  it("leaves the keyboard shortcuts to the menu bar", async () => {
    render(<App />);
    await openFile("/photos/a.png");

    fireEvent.keyDown(window, { key: "j" });

    await expectCurrent("/photos/a.png");
  });
});
