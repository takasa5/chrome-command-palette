// 候補の行（Item）を、kind を確かめてから読むためのもの。
import assert from "node:assert/strict";
import type { Item, ItemKind, ItemOf, RunItem } from "../../extension/search.ts";

// kind が違えば失敗し、合えばその kind の値（url や command など）を ! なしで読める。
export function ofKind<K extends ItemKind>(item: Item | undefined, kind: K): ItemOf<K> {
  assert.equal(item?.kind, kind);
  return item as ItemOf<K>;
}

// 選ぶと run を呼ぶ行（スコープの行）。run がなければ失敗する。
export function runItem(item: Item | undefined): RunItem {
  assert.ok(item && "run" in item, `run のない行: ${item?.key}`);
  return item;
}
