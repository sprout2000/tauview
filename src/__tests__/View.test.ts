import { describe, expect, it } from "vitest";
import { getZoom } from "../View";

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
