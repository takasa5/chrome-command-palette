import assert from "node:assert/strict";
import { test } from "node:test";
import { otherWindowIds } from "../extension/commands.ts";
import { fakeWindow } from "./support/fakes.ts";

test("パレットのあるウィンドウ以外を閉じる", () => {
  assert.deepEqual(otherWindowIds([fakeWindow({ id: 1 }), fakeWindow({ id: 2 }), fakeWindow({ id: 3 })], 2), [1, 3]);
});

test("ほかにウィンドウがなければ何も閉じない", () => {
  assert.deepEqual(otherWindowIds([fakeWindow({ id: 2 })], 2), []);
});
