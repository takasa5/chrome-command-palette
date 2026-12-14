// claude -p で PR の種類を判定する。merge-gate の judge ジョブと eval（eval/run.ts）が同じ呼び方を使う。
// claude は PATH にあるものを使い、トークンは環境変数（CLAUDE_CODE_OAUTH_TOKEN）から読む。
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { claudeArgs } from "./gate.ts";

const PROMPT = fileURLToPath(new URL("./prompt.md", import.meta.url));

// input を標準入力に渡し、claude の出力（--output-format json）をそのまま返す。claude が失敗したら reject する。
export function runClaude(input: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn("claude", claudeArgs(PROMPT), { stdio: ["pipe", "pipe", "inherit"] });
    let stdout = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve(stdout) : reject(new Error(`claude が終了コード ${code} で終わった: ${stdout.slice(0, 500)}`))));
    child.stdin.end(input);
  });
}
