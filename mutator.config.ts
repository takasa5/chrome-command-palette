// ミューテーションテスト（npm run mutation）の設定。tests/ のテストが import している extension/ のファイルを変異させる
import { readFileSync, readdirSync } from "node:fs";
import { defineConfig } from "@mizchi/mutator";
import { mutationTargets } from "./scripts/mutation/targets.ts";

const tests = readdirSync("tests", { recursive: true, encoding: "utf8" })
  .filter((file) => file.endsWith(".ts"))
  .map((file) => ({ path: `tests/${file}`, source: readFileSync(`tests/${file}`, "utf8") }));

export default defineConfig({
  include: mutationTargets(tests),
  reporters: ["text", "html", "json"],
  // スコアが 99% を下回ると失敗にする。直し方は .claude/skills/mutation/SKILL.md
  thresholds: { break: 99 },
  plugins: ["./scripts/mutation/ignore.ts"],
});
