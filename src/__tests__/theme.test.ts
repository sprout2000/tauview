import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyTheme, initTheme } from "../theme";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  listeners: new Map<string, (e: { payload: unknown }) => void>(),
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => mocks.invoke(...args),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: async (name: string, cb: (e: { payload: unknown }) => void) => {
    mocks.listeners.set(name, cb);
    return () => mocks.listeners.delete(name);
  },
}));

const theme = () => document.documentElement.dataset.theme;

beforeEach(() => {
  mocks.invoke.mockReset();
  mocks.listeners.clear();
  delete document.documentElement.dataset.theme;
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("applyTheme", () => {
  it("sets the chosen light or dark theme", () => {
    applyTheme("dark");
    expect(theme()).toBe("dark");

    applyTheme("light");
    expect(theme()).toBe("light");
  });

  it("leaves the theme to the system", () => {
    applyTheme("dark");
    applyTheme("system");
    expect(theme()).toBeUndefined();
  });
});

describe("initTheme", () => {
  it("applies the saved theme", async () => {
    mocks.invoke.mockResolvedValue("dark");

    await initTheme();

    expect(mocks.invoke).toHaveBeenCalledWith("get_theme");
    expect(theme()).toBe("dark");
  });

  it("follows the theme chosen from the menu", async () => {
    mocks.invoke.mockResolvedValue("system");
    await initTheme();
    expect(theme()).toBeUndefined();

    mocks.listeners.get("theme-changed")?.({ payload: "light" });
    expect(theme()).toBe("light");
  });

  it("keeps following the system when the saved theme cannot be read", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    mocks.invoke.mockRejectedValue(new Error("boom"));

    const unlisten = await initTheme();

    expect(theme()).toBeUndefined();
    expect(log).toHaveBeenCalledWith(expect.stringContaining("get_theme"));
    expect(typeof unlisten).toBe("function");
  });
});
