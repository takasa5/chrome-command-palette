// Claude Code が編集したファイルに、その場で eslint をかける（.claude/settings.json の PostToolUse フック）。
// テストの悪い傾向を止める lint のルールを、CI を待たずに書いた直後に知らせるため。
// 標準入力にフックの入力（JSON）が来る。eslint が落ちたら、結果を標準エラーに出して 2 で終わる（Claude に返る）。
// 最後の砦は CI の lint で、このフックは早く知らせるためのもの。node_modules がないときや lint の範囲の外のファイルは何もしない。
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { lintTarget } from "./lint-target.ts";

const root = process.env.CLAUDE_PROJECT_DIR ?? process.cwd();
let input: unknown = null;
try {
  input = JSON.parse(readFileSync(0, "utf8"));
} catch {
  process.exit(0);
}
const file = lintTarget(input, root);
const eslint = join(root, "node_modules", ".bin", "eslint");
if (!file || !existsSync(join(root, file)) || !existsSync(eslint)) process.exit(0);
try {
  execFileSync(eslint, [file], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
} catch (error) {
  const { stdout = "", stderr = "" } = error as { stdout?: string; stderr?: string };
  process.stderr.write(`${file} が lint を通らない（eslint.config.ts）。直してから先に進む:\n${stdout}${stderr}`);
  process.exit(2);
}
