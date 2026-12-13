// tests/ のテストにミューテーションテスト（Stryker）をかける。使い方: npm run mutation
// 結果は reports/mutation/mutation.html に出る。
import { readFileSync, readdirSync } from "node:fs";
import { Stryker } from "@stryker-mutator/core";
import { mutationTargets } from "./targets.ts";

const tests = readdirSync("tests", { recursive: true, encoding: "utf8" })
  .filter((file) => file.endsWith(".ts"))
  .map((file) => {
    const path = `tests/${file}`;
    return { path, source: readFileSync(path, "utf8") };
  });
const mutate = mutationTargets(tests);
console.log(`変異させるファイル（${mutate.length} 個）:\n${mutate.join("\n")}`);

const stryker = new Stryker({
  mutate,
  testRunner: "command",
  // e2e/ は拡張機能を読み込んだブラウザが要るので含めない
  commandRunner: { command: 'node --test "tests/**/*.test.ts"' },
  reporters: ["html", "clear-text", "progress"],
  // Stryker の一時ファイル（.stryker-tmp/）やレポートを tests/ の走査に含めない
  ignorePatterns: ["reports", "build", "dist", "e2e/.output"],
  // 生き残った変異があっても失敗にはしない（スコアを測るのが目的）
  thresholds: { high: 80, low: 60, break: null },
});
await stryker.runMutationTest();
