import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../App";
import { emit, expectCurrent, openFile, resetTauri, tauri } from "./tauri";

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

beforeEach(() => {
  resetTauri();
});

describe("App", () => {
  describe("opening files", () => {
    it("shows the app name as the title when no image is open", async () => {
      render(<App />);

      await waitFor(() =>
        expect(tauri.setTitle).toHaveBeenCalledWith("Tauview"),
      );
    });

    it("opens the file passed by a file association on launch", async () => {
      tauri.invoke.mockImplementation(async (cmd: string) =>
        cmd === "frontend_ready" ? "/photos/c.png" : cmd === "mime_check",
      );
      render(<App />);

      await expectCurrent("/photos/c.png");
      expect(tauri.setTitle).toHaveBeenLastCalledWith("c.png");
    });

    it("ignores a launch file that is not an image", async () => {
      tauri.invoke.mockImplementation(async (cmd: string) =>
        cmd === "frontend_ready" ? "/photos/notes.txt" : false,
      );
      render(<App />);

      await waitFor(() =>
        expect(tauri.invoke).toHaveBeenCalledWith("mime_check", {
          filepath: "/photos/notes.txt",
        }),
      );
      expect(screen.getByTestId("view")).toBeEmptyDOMElement();
    });

    it("keeps running when frontend_ready fails", async () => {
      const log = vi.spyOn(console, "log").mockImplementation(() => {});
      tauri.invoke.mockImplementation(async (cmd: string) => {
        if (cmd === "frontend_ready") throw new Error("boom");
        return null;
      });
      render(<App />);

      await waitFor(() =>
        expect(log).toHaveBeenCalledWith(
          expect.stringContaining("frontend_ready"),
        ),
      );
      log.mockRestore();
    });

    it("opens the file chosen in the open dialog", async () => {
      render(<App />);

      fireEvent.click(
        within(screen.getByTestId("empty")).getByRole("button", {
          name: "Open...",
        }),
      );

      await expectCurrent("/photos/b.png");
      expect(tauri.invoke).toHaveBeenCalledWith("open_dialog");
    });

    it("shows the drop hint only while no image is open", async () => {
      render(<App />);

      expect(
        screen.getByText("Drag and drop an image here"),
      ).toBeInTheDocument();

      await openFile("/photos/a.png");
      expect(screen.queryByTestId("empty")).not.toBeInTheDocument();
    });

    it("keeps the current image when the open dialog is canceled", async () => {
      render(<App />);
      await openFile("/photos/a.png");
      tauri.invoke.mockImplementation(async () => null);

      fireEvent.click(screen.getByRole("button", { name: "Open..." }));

      await waitFor(() =>
        expect(tauri.invoke).toHaveBeenCalledWith("open_dialog"),
      );
      await expectCurrent("/photos/a.png");
    });

    it("ignores an open event without a path", async () => {
      render(<App />);
      await openFile("/photos/a.png");

      emit("open", { message: null });

      await expectCurrent("/photos/a.png");
    });
  });

  describe("drag and drop", () => {
    const drop = async (type: string, paths?: string[]) => {
      await waitFor(() => expect(tauri.dragDrop).not.toBeNull());
      await tauri.dragDrop?.({ payload: { type, paths } });
    };

    it("opens a dropped image", async () => {
      render(<App />);

      await drop("drop", ["/photos/c.png"]);

      await expectCurrent("/photos/c.png");
    });

    it("ignores dropped files that are not images", async () => {
      render(<App />);
      await openFile("/photos/a.png");

      await drop("drop", ["/photos/notes.txt"]);

      await expectCurrent("/photos/a.png");
    });

    it("ignores other drag events and empty drops", async () => {
      render(<App />);
      await openFile("/photos/a.png");

      await drop("over", ["/photos/c.png"]);
      await drop("drop", []);

      await expectCurrent("/photos/a.png");
      expect(tauri.invoke).not.toHaveBeenCalledWith("mime_check", {
        filepath: "/photos/c.png",
      });
    });

    it("ignores drops in the grid view", async () => {
      render(<App />);
      await openFile("/photos/a.png");
      emit("menu-grid");
      await screen.findByAltText("b.png");

      await drop("drop", ["/photos/c.png"]);
      fireEvent.keyDown(window, { key: "Escape" });

      await expectCurrent("/photos/a.png");
    });
  });

  describe("navigation", () => {
    it("moves to the next and previous images and wraps around", async () => {
      render(<App />);
      await openFile("/photos/b.png");

      fireEvent.click(screen.getByRole("button", { name: "Next Image" }));
      await expectCurrent("/photos/c.png");

      fireEvent.click(screen.getByRole("button", { name: "Next Image" }));
      await expectCurrent("/photos/a.png");

      fireEvent.click(screen.getByRole("button", { name: "Prev Image" }));
      await expectCurrent("/photos/c.png");

      fireEvent.click(screen.getByRole("button", { name: "Prev Image" }));
      await expectCurrent("/photos/b.png");
    });

    it("follows the menu events for next and previous", async () => {
      render(<App />);
      await openFile("/photos/a.png");

      emit("menu-next");
      await expectCurrent("/photos/b.png");

      emit("menu-prev");
      await expectCurrent("/photos/a.png");
    });

    it("leaves the grid view when moving with the menu", async () => {
      render(<App />);
      await openFile("/photos/a.png");
      emit("menu-grid");
      await screen.findByAltText("b.png");

      emit("menu-next");

      await expectCurrent("/photos/b.png");
    });

    it("leaves the grid view when moving back with the menu", async () => {
      render(<App />);
      await openFile("/photos/b.png");
      emit("menu-grid");
      await screen.findByAltText("a.png");

      emit("menu-prev");

      await expectCurrent("/photos/a.png");
    });

    it("jumps to the first image when the current one is gone", async () => {
      render(<App />);
      await openFile("/photos/x.png");

      fireEvent.click(screen.getByRole("button", { name: "Next Image" }));
      await expectCurrent("/photos/a.png");

      emit("open", { message: "/photos/y.png" });
      await expectCurrent("/photos/y.png");
      fireEvent.click(screen.getByRole("button", { name: "Prev Image" }));
      await expectCurrent("/photos/a.png");
    });

    it("stays on the only image in the folder", async () => {
      tauri.files = ["/photos/a.png"];
      render(<App />);
      await openFile("/photos/a.png");

      fireEvent.click(screen.getByRole("button", { name: "Next Image" }));
      fireEvent.click(screen.getByRole("button", { name: "Prev Image" }));

      await waitFor(() =>
        expect(tauri.invoke).toHaveBeenCalledWith("get_entries", {
          dir: "/photos",
        }),
      );
      await expectCurrent("/photos/a.png");
    });

    it("reloads when the folder has no images left", async () => {
      render(<App />);
      await openFile("/photos/a.png");
      tauri.files = [];

      fireEvent.click(screen.getByRole("button", { name: "Next Image" }));
      await waitFor(() => expect(tauri.reload).toHaveBeenCalledTimes(1));

      fireEvent.click(screen.getByRole("button", { name: "Prev Image" }));
      await waitFor(() => expect(tauri.reload).toHaveBeenCalledTimes(2));

      fireEvent.click(screen.getByRole("button", { name: "Toggle Grid View" }));
      await waitFor(() => expect(tauri.reload).toHaveBeenCalledTimes(3));
    });

    it("does nothing before an image is open", async () => {
      render(<App />);

      fireEvent.click(screen.getByRole("button", { name: "Next Image" }));
      fireEvent.click(screen.getByRole("button", { name: "Prev Image" }));
      fireEvent.click(screen.getByRole("button", { name: "Move to Trash" }));
      fireEvent.click(screen.getByRole("button", { name: "Toggle Grid View" }));

      await waitFor(() => expect(tauri.setTitle).toHaveBeenCalled());
      expect(tauri.invoke).not.toHaveBeenCalledWith(
        "get_entries",
        expect.anything(),
      );
    });
  });

  describe("move to trash", () => {
    it("moves the image to the trash and shows the next one", async () => {
      render(<App />);
      await openFile("/photos/b.png");

      fireEvent.click(screen.getByRole("button", { name: "Move to Trash" }));

      await expectCurrent("/photos/c.png");
      expect(tauri.invoke).toHaveBeenCalledWith("move_to_trash", {
        url: "/photos/b.png",
      });
    });

    it("shows the first image after trashing the last one", async () => {
      render(<App />);
      await openFile("/photos/c.png");

      emit("menu-remove");

      await expectCurrent("/photos/a.png");
    });

    it("ignores the trash menu repeated by a held key", async () => {
      let clock = 0;
      const now = vi.spyOn(Date, "now").mockImplementation(() => clock);
      render(<App />);
      await openFile("/photos/a.png");

      emit("menu-remove");
      await expectCurrent("/photos/b.png");
      for (const t of [500, 530, 560]) {
        clock = t;
        emit("menu-remove");
      }

      await expectCurrent("/photos/b.png");
      expect(
        tauri.invoke.mock.calls.filter(([cmd]) => cmd === "move_to_trash"),
      ).toHaveLength(1);
      now.mockRestore();
    });

    it("reloads after trashing the only image", async () => {
      tauri.files = ["/photos/a.png"];
      render(<App />);
      await openFile("/photos/a.png");

      fireEvent.click(screen.getByRole("button", { name: "Move to Trash" }));

      await waitFor(() => expect(tauri.reload).toHaveBeenCalled());
    });

    it("reloads when the folder is already empty", async () => {
      render(<App />);
      await openFile("/photos/a.png");
      tauri.files = [];

      fireEvent.click(screen.getByRole("button", { name: "Move to Trash" }));

      await waitFor(() => expect(tauri.reload).toHaveBeenCalled());
      expect(tauri.invoke).not.toHaveBeenCalledWith(
        "move_to_trash",
        expect.anything(),
      );
    });

    it("reloads when moving to the trash fails", async () => {
      const log = vi.spyOn(console, "log").mockImplementation(() => {});
      const fallback = tauri.invoke.getMockImplementation();
      tauri.invoke.mockImplementation(async (cmd: string, args?: unknown) => {
        if (cmd === "move_to_trash") throw new Error("denied");
        return fallback?.(cmd, args);
      });
      render(<App />);
      await openFile("/photos/a.png");

      fireEvent.click(screen.getByRole("button", { name: "Move to Trash" }));

      await waitFor(() => expect(tauri.reload).toHaveBeenCalled());
      expect(log).toHaveBeenCalledWith(
        expect.stringContaining("move_to_trash"),
      );
      log.mockRestore();
    });
  });

  describe("grid view", () => {
    it("toggles the grid view and opens a clicked thumbnail", async () => {
      render(<App />);
      await openFile("/photos/a.png");

      fireEvent.click(screen.getByRole("button", { name: "Toggle Grid View" }));
      const thumbnail = await screen.findByAltText("c.png");
      expect(screen.getByTestId("container")).toHaveClass("grid");

      fireEvent.click(thumbnail);

      await expectCurrent("/photos/c.png");
      expect(screen.getByTestId("container")).not.toHaveClass("grid");
    });

    it("closes the grid view with the menu and with Escape", async () => {
      // キーリピートとみなされないよう、メニューの操作の間隔を空ける
      let clock = 0;
      const now = vi.spyOn(Date, "now").mockImplementation(() => clock);
      render(<App />);
      await openFile("/photos/a.png");

      emit("menu-grid");
      await screen.findByAltText("a.png");
      clock += 1000;
      emit("menu-grid");
      await expectCurrent("/photos/a.png");

      clock += 1000;
      emit("menu-grid");
      await screen.findByAltText("a.png");
      fireEvent.keyDown(window, { key: "Escape" });
      await expectCurrent("/photos/a.png");
      now.mockRestore();
    });

    it("ignores the grid menu repeated by a held key", async () => {
      let clock = 0;
      const now = vi.spyOn(Date, "now").mockImplementation(() => clock);
      render(<App />);
      await openFile("/photos/a.png");

      emit("menu-grid");
      await screen.findByAltText("a.png");
      for (const t of [500, 530, 560, 590]) {
        clock = t;
        emit("menu-grid");
      }

      await waitFor(() =>
        expect(screen.getByTestId("container")).toHaveClass("grid"),
      );

      // キーを離して時間がたてば、また受け付ける
      clock = 1500;
      emit("menu-grid");
      await expectCurrent("/photos/a.png");
      now.mockRestore();
    });

    it("closes the grid view when another file is opened", async () => {
      render(<App />);
      await openFile("/photos/a.png");
      emit("menu-grid");
      await screen.findByAltText("a.png");

      emit("open", { message: "/photos/c.png" });

      await expectCurrent("/photos/c.png");
    });

    it("reloads when the current image is not in the folder", async () => {
      render(<App />);
      await openFile("/photos/x.png");

      emit("menu-grid");

      await waitFor(() => expect(tauri.reload).toHaveBeenCalled());
    });

    it("reloads when a clicked thumbnail is gone", async () => {
      render(<App />);
      await openFile("/photos/a.png");
      emit("menu-grid");
      const thumbnail = await screen.findByAltText("c.png");
      tauri.files = ["/photos/a.png"];

      fireEvent.click(thumbnail);

      await waitFor(() => expect(tauri.reload).toHaveBeenCalled());
    });

    it("reloads when closing after the image is gone", async () => {
      render(<App />);
      await openFile("/photos/a.png");
      emit("menu-grid");
      await screen.findByAltText("a.png");
      tauri.files = ["/photos/b.png"];

      fireEvent.keyDown(window, { key: "Escape" });

      await waitFor(() => expect(tauri.reload).toHaveBeenCalled());
    });
  });

  describe("folder watching", () => {
    const changeFolder = (entries: string[], changed: string[] = []) =>
      emit("folder-changed", { dir: "/photos", entries, changed });

    it("watches the folder of the current image", async () => {
      render(<App />);
      await openFile("/photos/a.png");

      await waitFor(() =>
        expect(tauri.invoke).toHaveBeenCalledWith("watch_folder", {
          dir: "/photos",
        }),
      );
    });

    it("updates the grid view when files are added", async () => {
      render(<App />);
      await openFile("/photos/a.png");
      emit("menu-grid");
      await screen.findByAltText("c.png");

      changeFolder(
        ["/photos/a.png", "/photos/b.png", "/photos/c.png", "/photos/d.png"],
        ["d.png"],
      );

      expect(await screen.findByAltText("d.png")).toBeInTheDocument();
    });

    it("moves to the image at the same position when the current one is deleted", async () => {
      render(<App />);
      await openFile("/photos/a.png");
      fireEvent.click(screen.getByRole("button", { name: "Next Image" }));
      await expectCurrent("/photos/b.png");

      changeFolder(["/photos/a.png", "/photos/c.png"], ["b.png"]);

      await expectCurrent("/photos/c.png");
    });

    it("moves to the new last image when the last one is deleted", async () => {
      render(<App />);
      await openFile("/photos/b.png");
      fireEvent.click(screen.getByRole("button", { name: "Next Image" }));
      await expectCurrent("/photos/c.png");

      changeFolder(["/photos/a.png", "/photos/b.png"], ["c.png"]);

      await expectCurrent("/photos/b.png");
    });

    it("closes the image when the folder becomes empty", async () => {
      render(<App />);
      await openFile("/photos/a.png");
      emit("menu-grid");
      await screen.findByAltText("a.png");

      changeFolder([], ["a.png", "b.png", "c.png"]);

      await waitFor(() =>
        expect(screen.getByTestId("view")).toBeEmptyDOMElement(),
      );
      expect(tauri.setTitle).toHaveBeenLastCalledWith("Tauview");
    });

    it("reloads the current image when it is rewritten", async () => {
      render(<App />);
      await openFile("/photos/a.png");

      changeFolder(
        ["/photos/a.png", "/photos/b.png", "/photos/c.png"],
        ["a.png"],
      );

      await waitFor(() =>
        expect(screen.getByTestId("view")).toHaveAttribute("data-version", "1"),
      );
    });

    it("ignores changes before an image is open", async () => {
      render(<App />);
      await waitFor(() =>
        expect(tauri.listeners.has("folder-changed")).toBe(true),
      );

      changeFolder(["/photos/a.png"], ["a.png"]);

      await waitFor(() =>
        expect(tauri.setTitle).toHaveBeenCalledWith("Tauview"),
      );
      expect(screen.getByTestId("view")).toBeEmptyDOMElement();
    });

    it("refreshes the list without reloading images after a rescan", async () => {
      render(<App />);
      await openFile("/photos/a.png");
      emit("menu-grid");
      await screen.findByAltText("c.png");

      changeFolder([
        "/photos/a.png",
        "/photos/b.png",
        "/photos/c.png",
        "/photos/d.png",
      ]);

      const thumbnail = await screen.findByAltText("d.png");
      expect(thumbnail.getAttribute("src")).toMatch(/\?size=thumb$/);
      expect(screen.getByAltText("a.png").getAttribute("src")).toMatch(
        /\?size=thumb$/,
      );
    });

    it("ignores changes in other folders", async () => {
      render(<App />);
      await openFile("/photos/a.png");

      emit("folder-changed", {
        dir: "/other",
        entries: [],
        changed: ["a.png"],
      });

      await expectCurrent("/photos/a.png");
      expect(screen.getByTestId("view")).toHaveAttribute("data-version", "0");
    });

    it("logs when the folder cannot be watched", async () => {
      const log = vi.spyOn(console, "log").mockImplementation(() => {});
      const fallback = tauri.invoke.getMockImplementation();
      tauri.invoke.mockImplementation(async (cmd: string, args?: unknown) => {
        if (cmd === "watch_folder") throw new Error("no watcher");
        return fallback?.(cmd, args);
      });
      render(<App />);
      await openFile("/photos/a.png");

      await waitFor(() =>
        expect(log).toHaveBeenCalledWith(
          expect.stringContaining("watch_folder"),
        ),
      );
      log.mockRestore();
    });
  });

  describe("on Linux (no platform-specific behavior)", () => {
    it("shows no context menu and ignores the Windows shortcuts", async () => {
      render(<App />);
      await openFile("/photos/a.png");

      const event = new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
      });
      window.dispatchEvent(event);
      fireEvent.keyDown(window, { key: "j" });

      expect(event.defaultPrevented).toBe(true);
      expect(tauri.invoke).not.toHaveBeenCalledWith("show_context_menu");
      await expectCurrent("/photos/a.png");
    });

    it("blocks the WebView's own drag and drop", () => {
      render(<App />);

      const event = new Event("dragover", { bubbles: true, cancelable: true });
      window.dispatchEvent(event);

      expect(event.defaultPrevented).toBe(true);
    });
  });
});
