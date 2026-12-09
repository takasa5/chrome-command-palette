import assert from "node:assert/strict";
import { test } from "node:test";
import { applyBufferedKeys, mergeBufferedKeys } from "../extension/overlay.ts";

test("文字キーをつなげる", () => {
  assert.deepEqual(applyBufferedKeys(["g", "i", "t", " ", "h"]), { text: "git h", submit: false });
});

test("Backspace で 1 文字消す", () => {
  assert.deepEqual(applyBufferedKeys(["a", "b", "Backspace", "c"]), { text: "ac", submit: false });
  assert.deepEqual(applyBufferedKeys(["Backspace"]), { text: "", submit: false });
});

test("文字以外のキーは無視する", () => {
  assert.deepEqual(applyBufferedKeys(["Shift", "A", "ArrowDown", "Tab"]), { text: "A", submit: false });
});

test("Enter で実行し、その後のキーは使わない", () => {
  assert.deepEqual(applyBufferedKeys(["r", "e", "Enter", "x"]), { text: "re", submit: true });
});

test("ためた文字は、返事を待つ間に打った文字の前に付けて検索し直す", () => {
  assert.deepEqual(mergeBufferedKeys(["r", "e", "l"], "ease"), { value: "release", search: true, submit: false });
});

test("ためた文字がなければ、入力欄に打った文字は検索し直さない", () => {
  // 検索し直すと、履歴やブックマークがそろうまで候補が戻り、選んでいた行が消える。
  assert.deepEqual(mergeBufferedKeys([], "release"), { value: "release", search: false, submit: false });
  assert.deepEqual(mergeBufferedKeys(["Shift", "a", "Backspace"], "release"), { value: "release", search: false, submit: false });
});

test("入力欄が空なら、最初の候補を出すために検索する", () => {
  assert.deepEqual(mergeBufferedKeys([], ""), { value: "", search: true, submit: false });
});

test("ためたキーに Enter があれば実行する", () => {
  assert.deepEqual(mergeBufferedKeys(["g", "o", "Enter"], ""), { value: "go", search: true, submit: true });
});
