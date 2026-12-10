import i18next from "i18next";
import { describe, expect, it } from "vitest";
import de from "../../src-tauri/locales/de.json";
import ja from "../../src-tauri/locales/ja.json";
import zh_TW from "../../src-tauri/locales/zh_TW.json";

// setLocales("en") は src/__tests__/setup.ts で呼んでいる。
// 再初期化はせず、登録された各言語の訳を getFixedT で確かめる
describe("setLocales", () => {
  it("registers the translations for each locale", () => {
    expect(i18next.getFixedT("ja")("Open...")).toBe(ja["Open..."]);
    expect(i18next.getFixedT("zh-TW")("Open...")).toBe(zh_TW["Open..."]);
  });

  it("maps regional variants to the same translation", () => {
    expect(i18next.getFixedT("de-AT")("Open...")).toBe(de["Open..."]);
  });

  it("falls back to English for an unknown locale", () => {
    expect(i18next.getFixedT("xx-YY")("Open...")).toBe("Open...");
  });
});
