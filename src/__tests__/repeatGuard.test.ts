import { describe, expect, it } from "vitest";
import { createRepeatGuard } from "../repeatGuard";

describe("createRepeatGuard", () => {
  it("accepts the first action", () => {
    const guard = createRepeatGuard(600);

    expect(guard(0)).toBe(true);
  });

  it("ignores actions while a key is held down", () => {
    const guard = createRepeatGuard(600);

    expect(guard(0)).toBe(true);
    // リピートが始まるまでの時間と、その後のリピート
    expect(guard(500)).toBe(false);
    expect(guard(530)).toBe(false);
    expect(guard(1100)).toBe(false);
  });

  it("accepts again after the key has been released", () => {
    const guard = createRepeatGuard(600);

    guard(0);
    guard(500);

    expect(guard(1100)).toBe(true);
  });
});
