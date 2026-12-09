// PR で manifest.json の権限が変わったのに PRIVACY.md と PRIVACY.ja.md を直していなければ落とす。
// 使い方: node scripts/check/permissions-pr.ts <base のコミット>（base のコミットは git fetch で取ってある前提）
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { privacyDifferences } from "./permissions.ts";

const [base] = process.argv.slice(2);
if (!base) {
  console.error("base のコミットを指定する");
  process.exit(2);
}
const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8" });
const baseManifest = JSON.parse(git("show", `${base}:extension/manifest.json`));
const headManifest = JSON.parse(readFileSync("extension/manifest.json", "utf8"));
const changed = git("diff", "--name-only", base, "HEAD").split("\n").filter(Boolean);
const problems = privacyDifferences(baseManifest, headManifest, changed);
for (const problem of problems) console.error(problem);
process.exit(problems.length ? 1 : 0);
