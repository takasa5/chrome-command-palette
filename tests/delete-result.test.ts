import assert from "node:assert/strict";
import { test } from "vitest";
import { translator } from "./support/i18n.ts";
import { deletableKind, deleteHint, deleteKeyLabel, isUndoKey, restoreDetails, showsDeleteHint } from "../extension/delete-result.ts";
import type { FlatBookmark } from "../extension/search.ts";
import { rankFolderContents, rankResults } from "../extension/search.ts";
import { fakeBookmark, fakeItem, fakeTab } from "./support/fakes.ts";
import { ofKind } from "./support/items.ts";

const t = translator("ja");

test("deletableKind は履歴、ブックマーク、スペースの候補を消せるもの、タブの候補を閉じられるものとする", () => {
  assert.equal(deletableKind(fakeItem({ kind: "history", url: "https://a.example/" })), "history");
  assert.equal(deletableKind(fakeItem({ kind: "bookmark", url: "https://a.example/", bookmarkId: "5" })), "bookmark");
  assert.equal(deletableKind(fakeItem({ kind: "tab", url: "https://a.example/" })), "tab");
  assert.equal(deletableKind(fakeItem({ kind: "space", space: { name: "a", tabs: [], groups: [] } })), "space");
  for (const item of [
    fakeItem({ kind: "folder", folder: { id: "3" } as FlatBookmark }),
    fakeItem({ kind: "closedTab", url: "https://a.example/" }),
    fakeItem({ kind: "favorite", url: "https://a.example/" }),
    fakeItem({ kind: "bookmark", url: "https://a.example/" }),
    fakeItem({ kind: "spaceSave" }),
    undefined,
  ]) {
    assert.equal(deletableKind(item), null, JSON.stringify(item));
  }
});

test("検索結果とフォルダの中のブックマークの候補は消せる", () => {
  const bookmark = fakeBookmark({ id: "5", parentId: "9", index: 0, title: "Alpha docs", url: "https://alpha.example/" });
  const [found] = rankResults("alpha docs", { t, bookmarks: [bookmark as FlatBookmark] });
  assert.equal(found.kind, "bookmark");
  assert.equal(deletableKind(found), "bookmark");
  assert.equal(found.bookmarkId, "5");

  const [inFolder] = rankFolderContents("", fakeBookmark({ id: "9", title: "Docs", children: [bookmark] }), { t });
  assert.equal(deletableKind(inFolder), "bookmark");
  assert.equal(ofKind(inFolder, "bookmark").bookmarkId, "5");
});

test("フォルダの候補は消せない", () => {
  const folder = fakeBookmark({ id: "9", title: "Docs", children: [{ id: "7", title: "Inner", children: [] }] });
  const [item] = rankFolderContents("", folder, { t });
  assert.equal(item.kind, "folder");
  assert.equal(deletableKind(item), null);
});

test("isUndoKey は Ctrl+Z だけを元に戻すキーとする", () => {
  const key = (key: string, modifiers: Partial<KeyboardEvent> = {}) => ({ key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...modifiers });
  assert.equal(isUndoKey(key("z", { ctrlKey: true })), true);
  assert.equal(isUndoKey(key("Z", { ctrlKey: true })), true);
  assert.equal(isUndoKey(key("z")), false);
  assert.equal(isUndoKey(key("z", { metaKey: true })), false);
  assert.equal(isUndoKey(key("z", { ctrlKey: true, metaKey: true })), false);
  assert.equal(isUndoKey(key("Z", { ctrlKey: true, shiftKey: true })), false);
  assert.equal(isUndoKey(key("z", { ctrlKey: true, altKey: true })), false);
  assert.equal(isUndoKey(key("y", { ctrlKey: true })), false);
});

test("restoreDetails は消す前と同じフォルダ、位置、タイトル、URL で作り直す", () => {
  const node = fakeBookmark({ id: "5", parentId: "9", index: 2, title: "Alpha", url: "https://alpha.example/", dateAdded: 1 });
  assert.deepEqual(restoreDetails(node, 4), { parentId: "9", index: 2, title: "Alpha", url: "https://alpha.example/" });
});

test("restoreDetails はフォルダの項目が減っていたら末尾に作り直す", () => {
  const node = fakeBookmark({ id: "5", parentId: "9", index: 3, title: "Alpha", url: "https://alpha.example/" });
  assert.equal(restoreDetails(node, 1).index, 1);
  assert.equal(restoreDetails(node, 0).index, 0);
});

test("showsDeleteHint は Shift だけを押している間に真", () => {
  const keys = { shiftKey: false, altKey: false, ctrlKey: false, metaKey: false };
  assert.equal(showsDeleteHint({ ...keys, shiftKey: true }), true);
  assert.equal(showsDeleteHint(keys), false);
  // Shift+Alt+数字は今のウィンドウへ移して開くので、番号の表示を優先する。
  assert.equal(showsDeleteHint({ ...keys, shiftKey: true, altKey: true }), false);
  assert.equal(showsDeleteHint({ ...keys, shiftKey: true, ctrlKey: true }), false);
  assert.equal(showsDeleteHint({ ...keys, shiftKey: true, metaKey: true }), false);
});

test("検索結果のタブの候補は閉じられる", () => {
  const [found] = rankResults("walrus", { t, tabs: [fakeTab({ id: 4, title: "Walrus Notes", url: "https://walrus.example/" })] });
  assert.equal(found.kind, "tab");
  assert.equal(deletableKind(found), "tab");
});

test("deleteHint はタブでは閉じる、履歴とブックマークでは削除と出す", () => {
  assert.equal(deleteHint("tab", false, t), "Shift+Delete 閉じる");
  assert.equal(deleteHint("history", false, t), "Shift+Delete 削除");
  assert.equal(deleteHint("bookmark", true, t), "fn⇧⌫ 削除");
  const en = translator("en");
  assert.equal(deleteHint("tab", true, en), "fn⇧⌫ Close");
  assert.equal(deleteHint("history", false, en), "Shift+Delete Delete");
});

test("deleteKeyLabel は Mac では実際に押す fn⇧⌫、それ以外では Shift+Delete", () => {
  assert.equal(deleteKeyLabel(true), "fn⇧⌫");
  assert.equal(deleteKeyLabel(false), "Shift+Delete");
});
