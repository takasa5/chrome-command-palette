import assert from "node:assert/strict";
import { test } from "node:test";
import { otherTabIds } from "../extension/commands.ts";
import { fakeTab } from "./support/fakes.ts";

const tabs = [
  { id: 1, index: 0, pinned: true },
  { id: 2, index: 1, pinned: false },
  { id: 3, index: 2, pinned: false },
  { id: 4, index: 3, pinned: false },
].map(fakeTab);

test("対象のタブ以外の、固定していないタブを閉じる", () => {
  assert.deepEqual(otherTabIds(tabs, tabs[2]), [2, 4]);
});

test("対象のタブが固定されていても、固定していない他のタブを閉じる", () => {
  assert.deepEqual(otherTabIds(tabs, tabs[0]), [2, 3, 4]);
});

test("ほかに固定していないタブがなければ何も閉じない", () => {
  assert.deepEqual(otherTabIds([tabs[0], tabs[1]], tabs[1]), []);
});
