import assert from "node:assert/strict";
import { test } from "vitest";
import { withDefaults } from "../extension/settings.ts";

const DEFAULTS = { enabled: true, hours: 6, name: "a" };

test("withDefaults は既定値と同じ型の値だけを使う", () => {
  assert.deepEqual(withDefaults({ enabled: false, hours: 3, name: "b" }, DEFAULTS), { enabled: false, hours: 3, name: "b" });
});

test("withDefaults はない値、型の違う値、既定値にないキーを使わない", () => {
  assert.deepEqual(withDefaults({ enabled: "no", hours: null, extra: 1 }, DEFAULTS), DEFAULTS);
});

test("withDefaults は既定値を書き換えない", () => {
  const defaults = { ...DEFAULTS };
  withDefaults({ hours: 1 }, defaults);
  assert.deepEqual(defaults, DEFAULTS);
});
