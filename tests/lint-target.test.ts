import assert from "node:assert/strict";
import { test } from "vitest";
import { lintTarget } from "../scripts/check/lint-target.ts";

const ROOT = "/repo";
const edited = (file_path: unknown) => ({ tool_name: "Edit", tool_input: { file_path } });

test("lintTarget は package.json の lint と同じ範囲の TypeScript を、リポジトリからのパスで返す", () => {
  for (const file of ["extension/search.ts", "tests/search.test.ts", "e2e/example/theme.e2e.ts", "scripts/build.ts", "eslint-rules/test-must-assert.ts", ".github/merge-gate/gate.ts", "eslint.config.ts", "vitest.config.ts", "mutator.config.ts"]) {
    assert.equal(lintTarget(edited(`${ROOT}/${file}`), ROOT), file);
  }
});

test("lintTarget は lint の範囲の外のファイルと、形の違う入力には何も返さない", () => {
  for (const file of ["README.md", "extension/manifest.json", "docs/store/listing.md", ".github/workflows/test.yml", "other.ts", "../outside/extension/a.ts"]) {
    assert.equal(lintTarget(edited(`${ROOT}/${file}`), ROOT), undefined, file);
  }
  assert.equal(lintTarget(edited(42), ROOT), undefined);
  assert.equal(lintTarget({ tool_input: {} }, ROOT), undefined);
  assert.equal(lintTarget(null, ROOT), undefined);
});
