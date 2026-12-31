// Claude Code のフックの入力から、eslint をかけるファイルを決める（scripts/check/lint-edited.ts が使う）。
import { relative } from "node:path";

// package.json の lint と同じ範囲の TypeScript
const LINTED = /^(extension|tests|e2e|scripts|eslint-rules|\.github\/merge-gate)\/.*\.ts$|^(eslint|vitest|mutator)\.config\.ts$/;

// 編集したファイルの、リポジトリ（root）からのパス。lint の範囲の外か、入力の形が違えば undefined
export function lintTarget(input: unknown, root: string): string | undefined {
  const path = (input as { tool_input?: { file_path?: unknown } } | null)?.tool_input?.file_path;
  if (typeof path !== "string") return undefined;
  const file = relative(root, path).split("\\").join("/");
  return LINTED.test(file) ? file : undefined;
}
