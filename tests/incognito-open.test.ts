import assert from "node:assert/strict";
import { test } from "vitest";
import type { ItemKind } from "../extension/search.ts";
import { fakeItem } from "./support/fakes.ts";
import { incognitoKeyLabel, incognitoUrl, isIncognitoModifier, isIncognitoOpenKey } from "../extension/incognito-open.ts";

const key = (init: Partial<KeyboardEvent>) => ({ key: "Enter", ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...init });

test("incognitoUrl はページの URL を持つ候補の URL を返す", () => {
  for (const kind of ["favorite", "tab", "closedTab", "bookmark", "history", "url", "siteSearch", "readingList", "deviceTab"] as ItemKind[]) {
    assert.equal(incognitoUrl(fakeItem({ kind, url: "https://a.example/" })), "https://a.example/", kind);
  }
  assert.equal(incognitoUrl(fakeItem({ kind: "history", url: "http://a.example/x" })), "http://a.example/x");
});

test("incognitoUrl は検索、コマンド、フォルダ、タブグループ、ウィンドウ、URL のない行では null を返す", () => {
  for (const item of [
    fakeItem({ kind: "search", text: "a" }),
    fakeItem({ kind: "command" }),
    fakeItem({ kind: "folder" }),
    fakeItem({ kind: "tabGroup" }),
    fakeItem({ kind: "window" }),
    // リーディングリストが空のときの案内の行は URL を持たない。
    fakeItem({ kind: "readingList", key: "readingList:empty" }),
    // 読み込み中で URL がまだないタブ。
    fakeItem({ kind: "tab", url: "" }),
    undefined,
    null,
  ]) {
    assert.equal(incognitoUrl(item), null, JSON.stringify(item));
  }
});

test("incognitoUrl は http と https 以外のページでは null を返す", () => {
  for (const url of ["chrome://settings/", "chrome-extension://abc/palette.html", "file:///tmp/a.html", "about:blank", "javascript:alert(1)", "ftp://a.example/", "xhttps://a.example/", "httpsx://a.example/", "not a url"]) {
    assert.equal(incognitoUrl(fakeItem({ kind: "history", url })), null, url);
  }
});

test("isIncognitoOpenKey は Mac で Cmd+Shift+Enter、それ以外で Ctrl+Shift+Enter だけを受け付ける", () => {
  assert.equal(isIncognitoOpenKey(key({ metaKey: true, shiftKey: true }), true), true);
  assert.equal(isIncognitoOpenKey(key({ ctrlKey: true, shiftKey: true }), true), false);
  assert.equal(isIncognitoOpenKey(key({ ctrlKey: true, shiftKey: true }), false), true);
  assert.equal(isIncognitoOpenKey(key({ metaKey: true, shiftKey: true }), false), false);
});

test("isIncognitoOpenKey は Shift がないもの、Alt を足したもの、Enter 以外を含めない", () => {
  for (const mac of [true, false]) {
    const mod = mac ? { metaKey: true } : { ctrlKey: true };
    assert.equal(isIncognitoOpenKey(key({ ...mod }), mac), false);
    assert.equal(isIncognitoOpenKey(key({ shiftKey: true }), mac), false);
    assert.equal(isIncognitoOpenKey(key({ ...mod, shiftKey: true, altKey: true }), mac), false);
    assert.equal(isIncognitoOpenKey(key({ ...mod, shiftKey: true, ctrlKey: true, metaKey: true }), mac), false);
    assert.equal(isIncognitoOpenKey(key({ ...mod, shiftKey: true, key: "n" }), mac), false);
  }
});

test("isIncognitoModifier は Cmd+Shift（Mac 以外は Ctrl+Shift）だけを押している間に true を返す", () => {
  assert.equal(isIncognitoModifier(key({ metaKey: true, shiftKey: true }), true), true);
  assert.equal(isIncognitoModifier(key({ ctrlKey: true, shiftKey: true }), false), true);
  assert.equal(isIncognitoModifier(key({ metaKey: true }), true), false);
  assert.equal(isIncognitoModifier(key({ shiftKey: true }), false), false);
  assert.equal(isIncognitoModifier(key({ ctrlKey: true, shiftKey: true, altKey: true }), false), false);
  assert.equal(isIncognitoModifier(key({}), false), false);
});

test("incognitoKeyLabel は Mac では記号、それ以外では Ctrl+Shift+Enter", () => {
  assert.equal(incognitoKeyLabel(true), "⌘⇧↵");
  assert.equal(incognitoKeyLabel(false), "Ctrl+Shift+Enter");
});
