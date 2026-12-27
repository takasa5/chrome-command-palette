// 拡張機能を build/extension/ に作る。extension/ の .ts を tsc で JS にし、それ以外のファイル（HTML、CSS、manifest.json、_locales/、icons/）はそのまま写す。
// Chrome に読み込むのは build/extension/。E2E、ストアの zip、デモの録画もここを使う。
import { execFileSync } from "node:child_process";
import { copyFileSync, cpSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const source = join(root, "extension");
const buildDir = join(root, "build", "extension");

rmSync(buildDir, { recursive: true, force: true });
cpSync(source, buildDir, { recursive: true, filter: (path) => !path.endsWith(".ts") });
// 型エラーがあっても JS は出るので、noEmitOnError で止める
execFileSync(process.execPath, [join(root, "node_modules", "typescript", "bin", "tsc"), "-p", join(root, "tsconfig.json"), "--noEmitOnError"], { stdio: "inherit" });

// 拡張機能は npm のパッケージを名前で読み込めないので、Fuse.js のファイルとライセンスを写し、読み込む先をそのファイルに書き換える。
const fuse = join(root, "node_modules", "fuse.js");
copyFileSync(join(fuse, "dist", "fuse.basic.min.mjs"), join(buildDir, "fuse.js"));
copyFileSync(join(fuse, "LICENSE"), join(buildDir, "fuse.LICENSE.txt"));
const fuzzy = join(buildDir, "fuzzy.js");
writeFileSync(fuzzy, readFileSync(fuzzy, "utf8").replace('"fuse.js/min-basic"', '"./fuse.js"'));
console.log(buildDir);
