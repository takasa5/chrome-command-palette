// ミューテーションテストの対象を、テストが import している extension/ のファイルから決める。
import { posix } from "node:path";

// 画面や Chrome API とつながる入口のファイル。純粋関数のテストの対象ではないので、import されていても外す
const excluded = new Set(["extension/background.ts", "extension/palette.ts", "extension/options.ts"]);

// テストファイルのソースから、import している extension/ のファイルをリポジトリからのパスで返す。
// testPath はリポジトリからのパス（tests/search.test.ts など）
export function extensionImports(testPath: string, source: string): string[] {
  const files: string[] = [];
  for (const [, specifier] of source.matchAll(/\bfrom\s+["']([^"']+)["']/g)) {
    if (!specifier?.startsWith(".")) continue;
    const file = posix.normalize(posix.join(posix.dirname(testPath), specifier));
    if (file.startsWith("extension/") && file.endsWith(".ts")) files.push(file);
  }
  return files;
}

// テストファイルごとのソースから、変異させるファイルを重複なく並べて返す
export function mutationTargets(tests: { path: string; source: string }[]): string[] {
  const files = new Set(tests.flatMap(({ path, source }) => extensionImports(path, source)));
  return [...files].filter((file) => !excluded.has(file)).sort();
}
