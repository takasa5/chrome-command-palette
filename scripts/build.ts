// 拡張機能を build/extension/ に作る。extension/ の .ts を tsc で JS にし、それ以外のファイル（HTML、CSS、manifest.json、_locales/、icons/）はそのまま写す。
// Chrome に読み込むのは build/extension/。E2E、ストアの zip、デモの録画もここを使う。
import { execFileSync } from "node:child_process";
import { cpSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const source = join(root, "extension");
const buildDir = join(root, "build", "extension");

rmSync(buildDir, { recursive: true, force: true });
cpSync(source, buildDir, { recursive: true, filter: (path) => !path.endsWith(".ts") });
// 型エラーがあっても JS は出るので、noEmitOnError で止める
execFileSync(process.execPath, [join(root, "node_modules", "typescript", "bin", "tsc"), "-p", join(root, "tsconfig.json"), "--noEmitOnError"], { stdio: "inherit" });
console.log(buildDir);
