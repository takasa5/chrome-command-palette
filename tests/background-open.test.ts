import assert from "node:assert/strict";
import { test } from "vitest";
import type { ItemKind } from "../extension/search.ts";
import { fakeItem } from "./support/fakes.ts";
import { backgroundKeyLabel, backgroundUrl, isBackgroundOpenKey, showsBackgroundHint } from "../extension/background-open.ts";

const key = (init: Partial<KeyboardEvent>) => ({ key: "Enter", ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...init });

test("backgroundUrl はページを開くだけの候補の URL を返す", () => {
  for (const kind of ["favorite", "bookmark", "history", "url", "siteSearch", "readingList", "deviceTab"] as ItemKind[]) {
    assert.equal(backgroundUrl(fakeItem({ kind, url: "https://a.example/" })), "https://a.example/", kind);
  }
});

test("backgroundUrl はタブ、閉じたタブ、検索、コマンド、フォルダ、タブグループでは null を返す", () => {
  for (const item of [
    fakeItem({ kind: "tab", url: "https://a.example/" }),
    fakeItem({ kind: "closedTab", url: "https://a.example/" }),
    fakeItem({ kind: "search", text: "a" }),
    fakeItem({ kind: "command" }),
    fakeItem({ kind: "folder" }),
    fakeItem({ kind: "tabGroup" }),
    // リーディングリストが空のときの案内の行は URL を持たない。
    fakeItem({ kind: "readingList", key: "readingList:empty" }),
    undefined,
  ]) {
    assert.equal(backgroundUrl(item), null, JSON.stringify(item));
  }
});

test("isBackgroundOpenKey は Mac で Cmd+Enter、それ以外で Ctrl+Enter だけを受け付ける", () => {
  assert.equal(isBackgroundOpenKey(key({ metaKey: true }), true), true);
  assert.equal(isBackgroundOpenKey(key({ ctrlKey: true }), true), false);
  assert.equal(isBackgroundOpenKey(key({ ctrlKey: true }), false), true);
  assert.equal(isBackgroundOpenKey(key({ metaKey: true }), false), false);
  assert.equal(isBackgroundOpenKey(key({}), true), false);
  assert.equal(isBackgroundOpenKey(key({}), false), false);
});

test("isBackgroundOpenKey は Shift や Alt を足したものや、Enter 以外を含めない", () => {
  for (const mac of [true, false]) {
    const mod = mac ? { metaKey: true } : { ctrlKey: true };
    assert.equal(isBackgroundOpenKey(key({ ...mod, shiftKey: true }), mac), false);
    assert.equal(isBackgroundOpenKey(key({ ...mod, altKey: true }), mac), false);
    assert.equal(isBackgroundOpenKey(key({ ...mod, ctrlKey: true, metaKey: true }), mac), false);
    assert.equal(isBackgroundOpenKey(key({ ...mod, key: "n" }), mac), false);
  }
});

test("showsBackgroundHint は Cmd（Mac 以外は Ctrl）だけを押している間に出す", () => {
  assert.equal(showsBackgroundHint(key({ key: "Meta", metaKey: true }), true), true);
  assert.equal(showsBackgroundHint(key({ key: "Control", ctrlKey: true }), true), false);
  assert.equal(showsBackgroundHint(key({ key: "Control", ctrlKey: true }), false), true);
  assert.equal(showsBackgroundHint(key({ key: "Meta", metaKey: true }), false), false);
  assert.equal(showsBackgroundHint(key({ ctrlKey: true, shiftKey: true }), false), false);
  assert.equal(showsBackgroundHint(key({ ctrlKey: true, altKey: true }), false), false);
  assert.equal(showsBackgroundHint(key({}), false), false);
});

test("backgroundKeyLabel は Mac では記号、それ以外では Ctrl+Enter", () => {
  assert.equal(backgroundKeyLabel(true), "⌘↵");
  assert.equal(backgroundKeyLabel(false), "Ctrl+Enter");
});
