import assert from "node:assert/strict";
import { test } from "vitest";
import { isMacPlatform, quickPickIndex, quickPickLabel, showsQuickPick } from "../extension/quick-pick.ts";

const key = (code: string | undefined, modifiers: Partial<KeyboardEvent> = {}) => ({ altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, code, ...modifiers });

test("quickPickIndex は Alt+1〜9 を 0〜8 番目にする", () => {
  assert.equal(quickPickIndex(key("Digit1", { altKey: true })), 0);
  assert.equal(quickPickIndex(key("Digit9", { altKey: true })), 8);
});

test("quickPickIndex は Shift を一緒に押しても番号を返す", () => {
  assert.equal(quickPickIndex(key("Digit3", { altKey: true, shiftKey: true })), 2);
});

test("quickPickIndex は Alt なしの数字、Alt+0、数字以外を無視する", () => {
  assert.equal(quickPickIndex(key("Digit1")), null);
  assert.equal(quickPickIndex(key("Digit0", { altKey: true })), null);
  assert.equal(quickPickIndex(key("KeyA", { altKey: true })), null);
  assert.equal(quickPickIndex(key("Numpad1", { altKey: true })), null);
  assert.equal(quickPickIndex(key(undefined, { altKey: true })), null);
});

test("quickPickIndex は Ctrl+Alt（AltGr）や Cmd+Option と一緒の数字を無視する", () => {
  assert.equal(quickPickIndex(key("Digit1", { altKey: true, ctrlKey: true })), null);
  assert.equal(quickPickIndex(key("Digit1", { altKey: true, metaKey: true })), null);
});

test("showsQuickPick は Alt（Shift と一緒でも）を押している間だけ true", () => {
  assert.equal(showsQuickPick(key("AltLeft", { altKey: true })), true);
  assert.equal(showsQuickPick(key("ShiftLeft", { altKey: true, shiftKey: true })), true);
  assert.equal(showsQuickPick(key("AltLeft")), false);
});

test("showsQuickPick は Ctrl+Alt（AltGr）や Cmd+Option のときは false", () => {
  assert.equal(showsQuickPick(key("AltRight", { altKey: true, ctrlKey: true })), false);
  assert.equal(showsQuickPick(key("AltLeft", { altKey: true, metaKey: true })), false);
});

test("isMacPlatform は userAgentData と navigator.platform の Mac を見分ける", () => {
  assert.equal(isMacPlatform("macOS"), true);
  assert.equal(isMacPlatform("MacIntel"), true);
  assert.equal(isMacPlatform("Windows"), false);
  assert.equal(isMacPlatform("Linux x86_64"), false);
  assert.equal(isMacPlatform("Chrome OS"), false);
  assert.equal(isMacPlatform(undefined), false);
});

test("quickPickLabel は Mac で ⌥、それ以外で Alt+ を付け、10 番目からは空にする", () => {
  assert.equal(quickPickLabel(0, true), "⌥1");
  assert.equal(quickPickLabel(8, false), "Alt+9");
  assert.equal(quickPickLabel(9, true), "");
  assert.equal(quickPickLabel(-1, false), "");
});

test("quickPickIndex は Digit で始まり数字 1 文字で終わるキーだけを見る", () => {
  assert.equal(quickPickIndex(key("XDigit1", { altKey: true })), null);
  assert.equal(quickPickIndex(key("Digit1X", { altKey: true })), null);
});

test("isMacPlatform は先頭が mac のときだけ Mac とみなす", () => {
  assert.equal(isMacPlatform("Linux mac"), false);
});
