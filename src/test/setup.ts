import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, vi } from "vitest";
import { setLocales } from "../setLocales";

// jsdom には scrollIntoView がない
Element.prototype.scrollIntoView = vi.fn();

// ボタンのラベルなどを英語で確かめる
setLocales("en");

afterEach(() => {
  cleanup();
});
