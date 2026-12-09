import assert from "node:assert/strict";
import { test } from "node:test";
import { findDiscardableTabs } from "../extension/discard-tabs.ts";
import { fakeTab } from "./support/fakes.ts";

const tab = (id: number, extra: Partial<chrome.tabs.Tab> = {}) => fakeTab({ id, active: false, pinned: false, audible: false, discarded: false, autoDiscardable: true, ...extra });
const ids = (tabs: chrome.tabs.Tab[], options?: Parameters<typeof findDiscardableTabs>[1]) => findDiscardableTabs(tabs, options).map((t) => t.id);

test("表示していないタブを返す", () => {
  assert.deepEqual(ids([tab(1), tab(2)]), [1, 2]);
});

test("各ウィンドウの表示中のタブは残す", () => {
  assert.deepEqual(ids([tab(1, { active: true }), tab(2), tab(3, { active: true })]), [2]);
});

test("固定、音が出ている、破棄済みのタブは残す", () => {
  assert.deepEqual(ids([tab(1, { pinned: true }), tab(2, { audible: true }), tab(3, { discarded: true }), tab(4)]), [4]);
});

test("自動で破棄しない設定のタブは残す", () => {
  assert.deepEqual(ids([tab(1, { autoDiscardable: false }), tab(2)]), [2]);
});

test("パレットを開く前に見ていたタブは残す", () => {
  assert.deepEqual(ids([tab(1), tab(2)], { keepTabIds: [1, undefined] }), [2]);
});

test("音が止まっているミュートのタブは破棄する", () => {
  assert.deepEqual(ids([tab(1, { mutedInfo: { muted: true } })]), [1]);
});
