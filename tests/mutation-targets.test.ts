import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { extensionImports, mutationTargets } from "../scripts/mutation/targets.ts";

describe("extensionImports", () => {
  it("テストから見た相対パスを、リポジトリからのパスに直す", () => {
    const source = `import { search } from "../extension/search.ts";\nimport { x } from '../../extension/i18n.ts';`;
    assert.deepEqual(extensionImports("tests/search.test.ts", source), ["extension/search.ts"]);
    assert.deepEqual(extensionImports("tests/support/i18n.ts", source), ["extension/i18n.ts"]);
  });

  it("extension/ の外やパッケージの import は含めない", () => {
    const source = [
      `import assert from "node:assert/strict";`,
      `import { fakes } from "./support/fakes.ts";`,
      `import { check } from "../scripts/check/permissions.ts";`,
      `import manifest from "../extension/manifest.json" with { type: "json" };`,
    ].join("\n");
    assert.deepEqual(extensionImports("tests/a.test.ts", source), []);
  });

  it("複数行の import も拾う", () => {
    const source = `import {\n  a,\n  b,\n} from "../extension/commands.ts";`;
    assert.deepEqual(extensionImports("tests/a.test.ts", source), ["extension/commands.ts"]);
  });
});

describe("mutationTargets", () => {
  it("重複を除いて並べ、画面の入口のファイルは外す", () => {
    const targets = mutationTargets([
      { path: "tests/b.test.ts", source: `import { s } from "../extension/search.ts";\nimport { p } from "../extension/palette.ts";` },
      { path: "tests/a.test.ts", source: `import { s } from "../extension/search.ts";\nimport { c } from "../extension/commands.ts";` },
      { path: "tests/c.test.ts", source: `import { o } from "../extension/options.ts";\nimport { b } from "../extension/background.ts";` },
    ]);
    assert.deepEqual(targets, ["extension/commands.ts", "extension/search.ts"]);
  });
});
