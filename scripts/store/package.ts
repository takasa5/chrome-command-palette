// ストアに上げる zip を dist/ に作る。npm run build で作った build/extension/ の中身を入れる（npm run package は先にビルドする）。
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { findMissingFiles, isPackageName, manifestReferences, selectPackageFiles, sourceReferences } from "./package-files.ts";

const root = resolve(import.meta.dirname, "..", "..");
const extension = join(root, "build", "extension");
const built = readdirSync(extension, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile())
  .map((entry) => relative(extension, join(entry.parentPath, entry.name)).split(sep).join("/"));
const files = selectPackageFiles(built);

const manifest = JSON.parse(readFileSync(join(extension, "manifest.json"), "utf8"));
const references = [
  ...manifestReferences(manifest),
  ...files.filter((file) => /\.(js|html)$/.test(file)).flatMap((file) => sourceReferences(readFileSync(join(extension, file), "utf8"))),
];
const missing = findMissingFiles(references, files);
const packages = missing.filter(isPackageName);
const missingFiles = missing.filter((reference) => !isPackageName(reference));
if (packages.length > 0) console.error(`拡張機能では npm のパッケージを名前で読み込めません: ${packages.join(", ")}`);
if (missingFiles.length > 0) console.error(`zip に入らないファイルを参照しています: ${missingFiles.join(", ")}`);
if (missing.length > 0) process.exit(1);

const dist = join(root, "dist");
const zip = join(dist, `command-palette-${manifest.version}.zip`);
mkdirSync(dist, { recursive: true });
rmSync(zip, { force: true });
execFileSync("zip", ["-X", "-q", zip, ...files], { cwd: extension });
console.log(`${zip} (${files.length} ファイル)`);
for (const file of files) console.log(`  ${file}`);
