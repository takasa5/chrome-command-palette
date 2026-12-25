// merge-gate が GitHub の API から PR の中身を読む処理。run.ts と eval/run.ts が使う。
// gh を使い、トークンは環境変数（GH_TOKEN）から読む。
import { execFileSync } from "node:child_process";
import { classifyPaths } from "./gate.ts";
import type { LockPackage, PrFile } from "./gate.ts";

export const gh = (args: string[]) => execFileSync("gh", args, { encoding: "utf8", maxBuffer: 256 << 20 });
export const api = (path: string, ...args: string[]) => JSON.parse(gh(["api", path, ...args]));
export const apiAll = (path: string): unknown[] => JSON.parse(gh(["api", "--paginate", "--slurp", path])).flat();
const raw = (path: string) => gh(["api", path, "-H", "Accept: application/vnd.github.raw"]);

// dir: package.json のあるディレクトリ（末尾の / 付き、ルートは ""）
export function packageJson(repo: string, ref: string, dir = "") {
  try {
    return JSON.parse(raw(`repos/${repo}/contents/${dir}package.json?ref=${ref}`));
  } catch {
    return null;
  }
}

// dir: package-lock.json のあるディレクトリ（末尾の / 付き、ルートは ""）
export function packageLock(repo: string, ref: string, dir = "") {
  try {
    return JSON.parse(raw(`repos/${repo}/contents/${dir}package-lock.json?ref=${ref}`));
  } catch {
    return null;
  }
}

// npm のレジストリから、パッケージの版ごとの公開日時を読む。キーは "名前@版"。読めなかったものは入れない。
export function npmPublishedAt(packages: LockPackage[]) {
  const times = new Map<string, string>();
  for (const name of new Set(packages.map((p) => p.name))) {
    try {
      const url = `https://registry.npmjs.org/${name.replace("/", "%2f")}`;
      const doc = JSON.parse(execFileSync("curl", ["-fsSL", "--max-time", "60", url], { encoding: "utf8", maxBuffer: 1 << 30 }));
      for (const { version } of packages.filter((p) => p.name === name)) {
        if (typeof doc.time?.[version] === "string") times.set(`${name}@${version}`, doc.time[version]);
      }
    } catch (error) {
      console.error(`${name} の公開日時を読めなかった: ${(error as Error).message}`);
    }
  }
  return times;
}

// base と head を比べ、merge base、変わったファイル、パスの分類を返す。
export function prChanges(repo: string, baseSha: string, sha: string) {
  const compare = api(`repos/${repo}/compare/${baseSha}...${sha}`);
  const mergeBase: string = compare.merge_base_commit.sha;
  const tree = api(`repos/${repo}/git/trees/${mergeBase}?recursive=1`);
  const entries: { type: string; path: string }[] = tree.tree;
  const baseDirs = new Set(entries.filter((e) => e.type === "tree").map((e) => e.path));
  const files: PrFile[] = compare.files ?? [];
  const paths = classifyPaths({ files, basePackage: packageJson(repo, mergeBase), headPackage: packageJson(repo, sha), baseDirs });
  return { mergeBase, files, paths };
}

export const prDiff = (repo: string, mergeBase: string, sha: string) =>
  gh(["api", `repos/${repo}/compare/${mergeBase}...${sha}`, "-H", "Accept: application/vnd.github.diff"]);
