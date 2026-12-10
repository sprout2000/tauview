import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../App";
import { expectCurrent, openFile, resetTauri, tauri } from "./tauri";

// App は読み込み時に OS を判定するので、読み込む前に Windows のユーザーエージェントにする
vi.hoisted(() => {
  Object.defineProperty(window.navigator, "userAgent", {
    value: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
    configurable: true,
  });
});

vi.mock(
  "@tauri-apps/api/core",
  async () => (await import("./tauri")).coreModule,
);
vi.mock(
  "@tauri-apps/api/event",
  async () => (await import("./tauri")).eventModule,
);
vi.mock(
  "@tauri-apps/api/path",
  async () => (await import("./tauri")).pathModule,
);
vi.mock(
  "@tauri-apps/api/window",
  async () => (await import("./tauri")).windowModule,
);
vi.mock(
  "@tauri-apps/api/webview",
  async () => (await import("./tauri")).webviewModule,
);
vi.mock("../reload", async () => (await import("./tauri")).reloadModule);
vi.mock("../View", async () => (await import("./tauri")).viewModule);

const press = (key: string, init: KeyboardEventInit = {}) => {
  fireEvent.keyDown(window, { key, ...init });
};

beforeEach(() => {
  resetTauri();
});

describe("App on Windows", () => {
  it("moves between images with J and K", async () => {
    render(<App />);
    await openFile("/photos/a.png");

    press("j");
    await expectCurrent("/photos/b.png");

    press("K");
    await expectCurrent("/photos/a.png");
  });

  it("toggles the grid view with H and leaves it with J", async () => {
    render(<App />);
    await openFile("/photos/a.png");

    press("h");
    await screen.findByAltText("b.png");

    press("j");
    await expectCurrent("/photos/b.png");
  });

  it("leaves the grid view with K", async () => {
    render(<App />);
    await openFile("/photos/b.png");

    press("h");
    await screen.findByAltText("a.png");

    press("k");
    await expectCurrent("/photos/a.png");
  });

  it("moves the image to the trash with Delete", async () => {
    render(<App />);
    await openFile("/photos/a.png");

    press("Delete");

    await expectCurrent("/photos/b.png");
    expect(tauri.invoke).toHaveBeenCalledWith("move_to_trash", {
      url: "/photos/a.png",
    });
  });

  it("opens the dialog with Ctrl+O and minimizes with Ctrl+M", async () => {
    render(<App />);

    press("o", { ctrlKey: true });
    await expectCurrent("/photos/b.png");

    press("m", { ctrlKey: true });
    expect(tauri.minimize).toHaveBeenCalledTimes(1);
  });

  it("toggles fullscreen with F11", async () => {
    render(<App />);

    press("F11");

    await waitFor(() => expect(tauri.setFullscreen).toHaveBeenCalledWith(true));
  });

  it("ignores key repeat except for moving between images", async () => {
    render(<App />);
    await openFile("/photos/a.png");

    press("h", { repeat: true });
    press("Delete", { repeat: true });
    press("o", { ctrlKey: true, repeat: true });
    press("F11", { repeat: true });
    await expectCurrent("/photos/a.png");
    expect(screen.queryByAltText("b.png")).not.toBeInTheDocument();
    expect(tauri.invoke).not.toHaveBeenCalledWith(
      "move_to_trash",
      expect.anything(),
    );
    expect(tauri.invoke).not.toHaveBeenCalledWith("open_dialog");
    expect(tauri.setFullscreen).not.toHaveBeenCalled();

    press("j", { repeat: true });
    await expectCurrent("/photos/b.png");

    press("k", { repeat: true });
    await expectCurrent("/photos/a.png");
  });

  it("ignores the shortcuts with other modifier keys", async () => {
    render(<App />);
    await openFile("/photos/a.png");

    press("j", { altKey: true });
    press("j", { metaKey: true });
    press("j", { shiftKey: true });
    press("o", { ctrlKey: true, shiftKey: true });
    press("x", { ctrlKey: true });

    await expectCurrent("/photos/a.png");
    expect(tauri.invoke).not.toHaveBeenCalledWith("open_dialog");
  });

  it("shows the menu on right click, but not in the grid view", async () => {
    render(<App />);
    await openFile("/photos/a.png");

    fireEvent.contextMenu(window);
    await waitFor(() =>
      expect(tauri.invoke).toHaveBeenCalledWith("show_context_menu"),
    );

    press("h");
    await screen.findByAltText("a.png");
    tauri.invoke.mockClear();
    fireEvent.contextMenu(window);

    expect(tauri.invoke).not.toHaveBeenCalledWith("show_context_menu");
  });

  it("logs when the menu cannot be shown", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    tauri.invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "show_context_menu") throw new Error("no menu");
      return null;
    });
    render(<App />);

    fireEvent.contextMenu(window);

    await waitFor(() =>
      expect(log).toHaveBeenCalledWith(
        expect.stringContaining("show_context_menu"),
      ),
    );
    log.mockRestore();
  });

  it("logs when the open dialog fails", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    tauri.invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "open_dialog") throw new Error("no dialog");
      return null;
    });
    render(<App />);

    press("o", { ctrlKey: true });

    await waitFor(() =>
      expect(log).toHaveBeenCalledWith(expect.stringContaining("no dialog")),
    );
    log.mockRestore();
  });
});
