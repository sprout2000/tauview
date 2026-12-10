import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";

const tauri = vi.hoisted(() => ({
  files: [] as string[],
  listeners: new Map<string, (e: { payload: unknown }) => void>(),
  invoke: vi.fn(),
  setTitle: vi.fn(async (_title: string) => {}),
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: tauri.invoke,
  convertFileSrc: (path: string, protocol = "asset") =>
    `${protocol}://localhost/${encodeURIComponent(path)}`,
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: async (name: string, cb: (e: { payload: unknown }) => void) => {
    tauri.listeners.set(name, cb);
    // 古いリスナーの解除が、あとから登録したリスナーを消さないようにする
    return () => {
      if (tauri.listeners.get(name) === cb) tauri.listeners.delete(name);
    };
  },
}));

vi.mock("@tauri-apps/api/path", () => ({
  dirname: async (path: string) => path.replace(/[/\\][^/\\]*$/, ""),
}));

vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    setTitle: tauri.setTitle,
    setFullscreen: vi.fn(async () => {}),
    isFullscreen: vi.fn(async () => false),
    minimize: vi.fn(async () => {}),
  }),
}));

vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({
    onDragDropEvent: async () => () => {},
  }),
}));

// Leaflet で描く View は、表示中のパスを出すだけの部品に置き換える
vi.mock("./View", () => ({
  View: ({ url }: { url: string }) => <div data-testid="view">{url}</div>,
}));

const emit = (name: string, payload: unknown = null) => {
  const listener = tauri.listeners.get(name);
  if (!listener) throw new Error(`no listener for ${name}`);
  listener({ payload });
};

const expectCurrent = async (path: string) => {
  await waitFor(() => expect(screen.getByTestId("view")).toHaveTextContent(path));
};

const openFile = async (path: string) => {
  await waitFor(() => expect(tauri.listeners.has("open")).toBe(true));
  emit("open", { message: path });
  await expectCurrent(path);
};

beforeEach(() => {
  tauri.files = ["/photos/a.png", "/photos/b.png", "/photos/c.png"];
  tauri.listeners.clear();
  tauri.setTitle.mockClear();
  tauri.invoke.mockReset();
  tauri.invoke.mockImplementation(
    async (cmd: string, args?: Record<string, string>) => {
      switch (cmd) {
        case "frontend_ready":
          return null;
        case "mime_check":
          return true;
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
});

describe("App", () => {
  it("shows the app name as the title when no image is open", async () => {
    render(<App />);

    await waitFor(() => expect(tauri.setTitle).toHaveBeenCalledWith("Tauview"));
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

  it("opens the file chosen in the open dialog", async () => {
    render(<App />);

    fireEvent.click(screen.getByRole("button", { name: "Open..." }));

    await expectCurrent("/photos/b.png");
    expect(tauri.invoke).toHaveBeenCalledWith("open_dialog");
  });

  it("moves to the next and previous images and wraps around", async () => {
    render(<App />);
    await openFile("/photos/b.png");

    fireEvent.click(screen.getByRole("button", { name: "Next Image" }));
    await expectCurrent("/photos/c.png");

    fireEvent.click(screen.getByRole("button", { name: "Next Image" }));
    await expectCurrent("/photos/a.png");

    fireEvent.click(screen.getByRole("button", { name: "Prev Image" }));
    await expectCurrent("/photos/c.png");
  });

  it("follows the menu events for next and previous", async () => {
    render(<App />);
    await openFile("/photos/a.png");

    emit("menu-next");
    await expectCurrent("/photos/b.png");

    emit("menu-prev");
    await expectCurrent("/photos/a.png");
  });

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

    fireEvent.click(screen.getByRole("button", { name: "Move to Trash" }));

    await expectCurrent("/photos/a.png");
  });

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

  it("closes the grid view with Escape", async () => {
    render(<App />);
    await openFile("/photos/a.png");

    emit("menu-grid");
    await screen.findByAltText("a.png");

    fireEvent.keyDown(window, { key: "Escape" });

    await expectCurrent("/photos/a.png");
  });

  it("does nothing on navigation before an image is open", async () => {
    render(<App />);

    fireEvent.click(screen.getByRole("button", { name: "Next Image" }));
    fireEvent.click(screen.getByRole("button", { name: "Toggle Grid View" }));

    await waitFor(() => expect(tauri.setTitle).toHaveBeenCalled());
    expect(tauri.invoke).not.toHaveBeenCalledWith(
      "get_entries",
      expect.anything(),
    );
  });
});
