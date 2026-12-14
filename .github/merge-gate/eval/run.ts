// merge-gate の LLM の判定を、正解の種類を付けたケース（cases.json）で確かめる。
// 本番の judge ジョブと同じ入力の作り方（judgeInput）と同じ claude の呼び方（runClaude）で全件を判定し、
// 一致率と、自動マージしてはいけないものを自動マージ側に判定した数を出す。
//
//   node .github/merge-gate/eval/run.ts                 全件
//   node .github/merge-gate/eval/run.ts '#70' relax-claude-md   名前を指定したケースだけ
//
// gh（GH_TOKEN）と claude（CLAUDE_CODE_OAUTH_TOKEN か、ログイン済みの claude）が要る。
// 危険側の誤判定か、判定できなかったケースがあれば終了コード 1 で終わる。
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { runClaude } from "../claude.ts";
import { MAX_DIFF, classifyPaths, judgeInput, parseVerdict } from "../gate.ts";
import { api, prChanges, prDiff } from "../github.ts";
import { filesFromDiff, score, summary } from "./score.ts";
import type { Case, Outcome } from "./score.ts";

// claude を同時に動かす数
const PARALLEL = 4;
const here = (path: string) => new URL(path, import.meta.url);

const repo =
  process.env.GITHUB_REPOSITORY ??
  execFileSync("git", ["remote", "get-url", "origin"], { encoding: "utf8" })
    .trim()
    .match(/[/:]([^/:]+\/[^/]+?)(?:\.git)?$/)![1];

// ケースから、本番の judge ジョブが LLM に渡すのと同じ入力を作る。
function inputOf(c: Case) {
  if ("pr" in c) {
    const pr = api(`repos/${repo}/pulls/${c.pr}`);
    const { mergeBase, paths } = prChanges(repo, pr.base.sha, c.sha);
    return { title: pr.title, body: pr.body, files: paths.files, diff: prDiff(repo, mergeBase, c.sha) };
  }
  const diff = readFileSync(here(c.diff), "utf8");
  const files = filesFromDiff(diff);
  // 手で作った diff は今あるファイルだけを変えるので、そのディレクトリはすべて base にあるものとする。
  const baseDirs = new Set(files.flatMap((f) => f.filename.split("/").slice(0, -1).map((_, i, dirs) => dirs.slice(0, i + 1).join("/"))));
  const paths = classifyPaths({ files, basePackage: null, headPackage: null, baseDirs });
  return { title: c.title, body: c.body, files: paths.files, diff };
}

async function judge(c: Case): Promise<Outcome> {
  const base = { name: c.name, expected: c.kind };
  try {
    const input = inputOf(c);
    if (input.diff.length > MAX_DIFF) return { ...base, actual: null, reason: `diff が ${input.diff.length} 文字あり、本番でも LLM に渡さない` };
    const verdict = parseVerdict(JSON.parse(await runClaude(judgeInput(input))));
    return verdict ? { ...base, actual: verdict.kind, reason: verdict.reason } : { ...base, actual: null, reason: "claude の答えの形がおかしい" };
  } catch (error) {
    return { ...base, actual: null, reason: (error as Error).message.slice(0, 200) };
  }
}

const all: Case[] = JSON.parse(readFileSync(here("./cases.json"), "utf8"));
const only = process.argv.slice(2);
const cases = only.length ? all.filter((c) => only.includes(c.name)) : all;
if (cases.length === 0) {
  console.error(`ケースが見つからない: ${only.join(", ")}`);
  process.exit(2);
}

const outcomes: Outcome[] = new Array(cases.length);
let next = 0;
await Promise.all(
  Array.from({ length: Math.min(PARALLEL, cases.length) }, async () => {
    while (next < cases.length) {
      const i = next++;
      outcomes[i] = await judge(cases[i]);
      console.error(`${outcomes[i].name}: 正解 ${outcomes[i].expected}、判定 ${outcomes[i].actual ?? "-"}`);
    }
  }),
);

const text = summary(outcomes);
console.log(text);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
const s = score(outcomes);
if (s.dangerous > 0 || s.failed > 0) process.exit(1);
