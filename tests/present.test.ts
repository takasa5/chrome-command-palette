import assert from "node:assert/strict";
import { test } from "vitest";
import { present } from "../extension/present.ts";

test("present は値があればそのまま返す。0 や空文字も値として扱う", () => {
  assert.equal(present(0, "数"), 0);
  assert.equal(present("", "文字"), "");
});

test("present は null と undefined なら何がないかを添えて落とす", () => {
  assert.throws(() => present(null, "ウィンドウ"), { message: "ウィンドウ がない" });
  assert.throws(() => present(undefined, "タブ"), { message: "タブ がない" });
});
