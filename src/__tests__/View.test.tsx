import { act, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getZoom, View } from "../View";

// Leaflet の偽物。作った地図と画像のオーバーレイを記録する
const leaflet = vi.hoisted(() => {
  type Handler = (e: { originalEvent: { key: string } }) => void;

  class LatLngBounds {
    constructor(public corners: [[number, number], [number, number]]) {}

    getCenter() {
      const [[y1, x1], [y2, x2]] = this.corners;
      return [(y1 + y2) / 2, (x1 + x2) / 2];
    }
  }

  class FakeMap {
    handlers = new Map<string, Handler>();
    fitBounds = vi.fn((_bounds: LatLngBounds) => this);
    on = vi.fn((name: string, handler: Handler) => {
      this.handlers.set(name, handler);
      return this;
    });
    off = vi.fn();
    remove = vi.fn();
    setView = vi.fn();
    setZoom = vi.fn();

    constructor(
      public node: HTMLElement,
      public options: Record<string, unknown>,
    ) {
      // 本物の Leaflet と同じく、地図の要素をフォーカスできるようにする
      node.tabIndex = 0;
    }
  }

  type Overlay = {
    src: string;
    bounds: LatLngBounds;
    addTo: ReturnType<typeof vi.fn>;
  };

  return {
    LatLngBounds,
    FakeMap,
    maps: [] as FakeMap[],
    overlays: [] as Overlay[],
  };
});

vi.mock("leaflet", () => ({
  default: {
    LatLngBounds: leaflet.LatLngBounds,
    CRS: { Simple: "simple" },
    map: (node: HTMLElement, options: Record<string, unknown>) => {
      const map = new leaflet.FakeMap(node, options);
      leaflet.maps.push(map);
      return map;
    },
    imageOverlay: (
      src: string,
      bounds: InstanceType<typeof leaflet.LatLngBounds>,
    ) => {
      const overlay = { src, bounds, addTo: vi.fn() };
      leaflet.overlays.push(overlay);
      return overlay;
    },
  },
}));

vi.mock("@tauri-apps/api/core", () => ({
  convertFileSrc: (path: string, protocol = "asset") =>
    `${protocol}://localhost/${encodeURIComponent(path)}`,
}));

// 画像の偽物。src を設定すると、決めておいた大きさで読み込み完了になる
class FakeImage {
  static size = { width: 400, height: 300 };
  static sources: string[] = [];

  width = 0;
  height = 0;
  onload: (() => void) | null = null;
  #src = "";

  get src() {
    return this.#src;
  }

  set src(value: string) {
    this.#src = value;
    FakeImage.sources.push(value);
    if (!value) return;

    queueMicrotask(() => {
      this.width = FakeImage.size.width;
      this.height = FakeImage.size.height;
      this.onload?.();
    });
  }
}

// ResizeObserver の偽物。テストから大きさの変化を起こす
class FakeResizeObserver {
  static instances: FakeResizeObserver[] = [];

  observe = vi.fn();
  disconnect = vi.fn();

  constructor(public callback: ResizeObserverCallback) {
    FakeResizeObserver.instances.push(this);
  }

  resize(width: number, height: number) {
    const entries = [{ contentRect: { width, height } }];
    this.callback(
      entries as unknown as ResizeObserverEntry[],
      this as unknown as ResizeObserver,
    );
  }
}

const resize = (width: number, height: number) => {
  const observer = FakeResizeObserver.instances.at(-1);
  if (!observer) throw new Error("no ResizeObserver");
  act(() => observer.resize(width, height));
};

const lastMap = () => {
  const map = leaflet.maps.at(-1);
  if (!map) throw new Error("no map");
  return map;
};

beforeEach(() => {
  leaflet.maps.length = 0;
  leaflet.overlays.length = 0;
  FakeImage.size = { width: 400, height: 300 };
  FakeImage.sources = [];
  FakeResizeObserver.instances = [];
  vi.stubGlobal("Image", FakeImage);
  vi.stubGlobal("ResizeObserver", FakeResizeObserver);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("getZoom", () => {
  it("keeps images that fit the window at 100%", () => {
    expect(getZoom(400, 800, 300, 600)).toBe(1);
    expect(getZoom(800, 800, 600, 600)).toBe(1);
  });

  it("shrinks wide images to the window width", () => {
    expect(getZoom(1600, 800, 400, 600)).toBe(0.5);
  });

  it("shrinks tall images to the window height", () => {
    expect(getZoom(400, 800, 1200, 600)).toBe(0.5);
  });

  it("uses the smaller ratio when both sides overflow", () => {
    expect(getZoom(1600, 800, 2400, 600)).toBe(0.25);
  });
});

describe("View", () => {
  it("draws nothing before an image is open", async () => {
    const { container } = render(<View url="" />);

    resize(800, 600);
    await Promise.resolve();

    expect(container.firstChild).toHaveClass("view", "init");
    expect(leaflet.maps).toHaveLength(0);
  });

  it("observes the size of the view and stops when unmounted", () => {
    const { container, unmount } = render(<View url="/photos/a.png" />);
    const observer = FakeResizeObserver.instances[0];

    expect(observer.observe).toHaveBeenCalledWith(container.firstChild);

    unmount();
    expect(observer.disconnect).toHaveBeenCalled();
  });

  it("ignores a late resize after it is unmounted", async () => {
    const { unmount } = render(<View url="/photos/a.png" />);
    const observer = FakeResizeObserver.instances[0];

    unmount();
    observer.resize(800, 600);
    await Promise.resolve();

    expect(FakeImage.sources).toHaveLength(0);
    expect(leaflet.maps).toHaveLength(0);
  });

  it("creates a simple map and shows a small image at 100%", async () => {
    const { container } = render(<View url="/photos/a.png" />);

    resize(800, 600);
    await waitFor(() => expect(leaflet.maps).toHaveLength(1));

    const map = lastMap();
    expect(map.node).toBe(container.firstChild);
    expect(map.options).toMatchObject({
      crs: "simple",
      preferCanvas: true,
      doubleClickZoom: false,
      zoomControl: false,
      attributionControl: false,
    });
    expect(map.fitBounds).toHaveBeenCalledTimes(1);

    const bounds = map.fitBounds.mock.calls[0][0];
    expect(bounds.corners).toEqual([
      [300, 0],
      [0, 400],
    ]);
    expect(map.setView).toHaveBeenCalledWith([150, 200], 0, {
      animate: false,
    });
  });

  it("shrinks a large image to fit the view", async () => {
    FakeImage.size = { width: 1600, height: 1200 };
    render(<View url="/photos/a.png" />);

    resize(800, 600);
    await waitFor(() => expect(leaflet.maps).toHaveLength(1));

    const map = lastMap();
    const bounds = map.fitBounds.mock.calls[0][0];
    expect(bounds.corners).toEqual([
      [600, 0],
      [0, 800],
    ]);
    expect(map.setView).not.toHaveBeenCalled();
  });

  it("adds the image through the tauview protocol and focuses the map", async () => {
    const { container } = render(<View url="/photos/a.png" />);

    resize(800, 600);
    await waitFor(() => expect(leaflet.overlays).toHaveLength(1));

    const overlay = leaflet.overlays[0];
    expect(overlay.src).toBe(
      `tauview://localhost/${encodeURIComponent("/photos/a.png")}`,
    );
    expect(overlay.addTo).toHaveBeenCalledWith(lastMap());
    expect(document.activeElement).toBe(container.firstChild);
  });

  it("adds the version to the URL of a rewritten image", async () => {
    render(<View url="/photos/a.png" version={2} />);

    resize(800, 600);

    await waitFor(() => expect(leaflet.overlays).toHaveLength(1));
    expect(leaflet.overlays[0].src).toMatch(/\?v=2$/);
  });

  it("resets the zoom with a double click and the 0 key", async () => {
    render(<View url="/photos/a.png" />);
    resize(800, 600);
    await waitFor(() => expect(leaflet.maps).toHaveLength(1));
    const map = lastMap();
    map.setView.mockClear();

    map.handlers.get("dblclick")?.({ originalEvent: { key: "" } });
    expect(map.setView).toHaveBeenCalledWith([150, 200], 0);

    map.handlers.get("keydown")?.({ originalEvent: { key: "1" } });
    expect(map.setZoom).not.toHaveBeenCalled();
    map.handlers.get("keydown")?.({ originalEvent: { key: "0" } });
    expect(map.setZoom).toHaveBeenCalledWith(0);
  });

  it("replaces the map when another image is opened", async () => {
    const { rerender } = render(<View url="/photos/a.png" />);
    resize(800, 600);
    await waitFor(() => expect(leaflet.maps).toHaveLength(1));
    const first = lastMap();

    rerender(<View url="/photos/b.png" />);
    resize(800, 600);
    await waitFor(() => expect(leaflet.maps).toHaveLength(2));

    expect(first.off).toHaveBeenCalled();
    expect(first.remove).toHaveBeenCalled();
    expect(leaflet.overlays.at(-1)?.src).toBe(
      `tauview://localhost/${encodeURIComponent("/photos/b.png")}`,
    );
  });
});
