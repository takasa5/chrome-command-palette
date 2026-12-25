// merge-gate ワークフローから呼ぶ。判定そのものは gate.ts の純粋関数で行い、ここでは GitHub とやり取りするだけ。
//
//   node run.ts classify          パスで分類し、LLM が必要かを GITHUB_OUTPUT に書く
//   node run.ts prepare           LLM に渡す入力（PR の説明、ファイルの分類、diff）を標準出力に書く
//   node run.ts judge <file>      <file> の入力で claude -p を動かし、その出力を標準出力に書く
//   node run.ts verdict <file>    claude -p の出力を確かめ、GITHUB_OUTPUT に書く
//   node run.ts decide            すべてを合わせて commit status とコメントを書く。dependabot の PR を通したら automerge=true
//
// PR の中身は API で読むだけで、checkout も実行もしない。
import { appendFileSync, readFileSync } from "node:fs";
import { runClaude } from "./claude.ts";
import type { PrFile } from "./gate.ts";
import {
  CONTEXT,
  MARKER,
  MAX_DIFF,
  cachedVerdict,
  checkboxApproval,
  commentBody,
  decide,
  DEPENDABOT,
  dependabotBump,
  judgeInput,
  lockChanges,
  NPM_DIRS,
  parseApprove,
  parseVerdict,
  shaMatches,
} from "./gate.ts";
import { api, apiAll, gh, npmPublishedAt, packageJson, packageLock, prChanges, prDiff } from "./github.ts";

const BOT = "github-actions[bot]";
// compare API が返すファイルの上限。これに届いたら全部は見えていない。
const MAX_FILES = 300;

// どちらも GitHub Actions が必ず渡す。
const repo = process.env.GITHUB_REPOSITORY!;
const owner = process.env.GITHUB_REPOSITORY_OWNER!;

// PR のコメント。
interface Comment {
  id: number;
  body: string;
  user: { login: string };
}

function output(name: string, value: string | boolean) {
  console.log(`${name}=${value}`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${value}\n`);
}

// PR の状態を集める。head の SHA は、pull_request_target ならイベントの時点のものに固定する。
function load() {
  const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH!, "utf8"));
  const number = event.pull_request?.number ?? event.issue?.number;
  const pr = api(`repos/${repo}/pulls/${number}`);
  const sha = event.pull_request?.head.sha ?? pr.head.sha;
  const { mergeBase, files, paths } = prChanges(repo, pr.base.sha, sha);
  if (files.length >= MAX_FILES) {
    paths.tier = "human";
    paths.reasons.push(`変わったファイルが ${MAX_FILES} 個以上あり、全部を確かめられない`);
  }

  const comments = apiAll(`repos/${repo}/issues/${number}/comments`) as Comment[];
  const gateComment = comments.find((c) => c.user.login === BOT && c.body.startsWith(MARKER));
  const approvalComment = comments.find((c) => c.user.login === owner && shaMatches(parseApprove(c.body) ?? "", sha));
  // このイベントが判定のコメントの書き換え（チェックボックスの付け外し）なら、書き換えた人を渡す。
  const editor = event.action === "edited" && gateComment && event.comment?.id === gateComment.id ? event.sender.login : null;
  const checkedBy = checkboxApproval({ body: gateComment?.body, sha, owner, editor });
  const approval = approvalComment?.user.login ?? checkedBy;
  const eligible = pr.user.login === owner && pr.head.repo?.full_name === repo;
  // fork からの PR は dependabot の名前でも扱わない。ファイルが多すぎて全部見えないときも扱わない。
  const sameRepo = pr.head.repo?.full_name === repo;
  const dependabot = sameRepo && files.length < MAX_FILES ? dependabotInputs(pr.user.login, files, mergeBase, sha) : null;
  return { event, number, pr, sha, mergeBase, paths, gateComment, approval, checkedBy, eligible, dependabot, cached: cachedVerdict(gateComment?.body, sha) };
}

// dependabot の PR なら、npm のファイルの中身と公開日時も集めて判定する。
function dependabotInputs(author: string, files: PrFile[], mergeBase: string, sha: string) {
  if (author !== DEPENDABOT) return null;
  const dirs = NPM_DIRS.filter((dir) => files.some((f) => f.filename === `${dir}package.json` || f.filename === `${dir}package-lock.json`));
  const headPackages = new Map(dirs.map((dir) => [dir, packageJson(repo, sha, dir)]));
  const locks = new Map(dirs.map((dir) => [dir, { base: packageLock(repo, mergeBase, dir), head: packageLock(repo, sha, dir) }]));
  const changed = [...locks.values()].flatMap(({ base, head }) => lockChanges(base, head).changed);
  const publishedAt = npmPublishedAt(changed);
  return dependabotBump({ author, files, headPackages, locks, publishedAt });
}

function classify() {
  const s = load();
  console.log(JSON.stringify({ sha: s.sha, tier: s.paths.tier, reasons: s.paths.reasons, dependabot: s.dependabot, cached: s.cached, approved: Boolean(s.approval) }, null, 2));
  output("need_llm", s.paths.tier === "code" && !s.cached && !s.approval);
  output("eligible", s.eligible);
}

function prepare() {
  const s = load();
  const diff = prDiff(repo, s.mergeBase, s.sha);
  if (diff.length > MAX_DIFF) {
    console.error(`diff が ${diff.length} 文字あり、${MAX_DIFF} 文字を超えるので LLM に渡さない`);
    process.exit(1);
  }
  process.stdout.write(judgeInput({ title: s.pr.title, body: s.pr.body, files: s.paths.files, diff }));
}

async function judge(file: string) {
  process.stdout.write(await runClaude(readFileSync(file, "utf8")));
}

function verdict(file: string) {
  let parsed = null;
  let text = "";
  try {
    text = readFileSync(file, "utf8");
    const output = JSON.parse(text);
    parsed = parseVerdict(output);
    // モデルの別名が指す先や effort を変えたときに比べられるよう、使ったモデルと使用量を毎回ログに残す。
    console.error(`claude の使用量: ${JSON.stringify({ models: Object.keys(output.modelUsage ?? {}), usage: output.usage, total_cost_usd: output.total_cost_usd, duration_ms: output.duration_ms })}`);
  } catch (error) {
    console.error(`claude の出力を読めなかった: ${(error as Error).message}`);
  }
  // 判定が得られなかったときは、原因を追えるように claude の出力をそのままログに出す。
  if (!parsed) console.error(`claude の出力（先頭 2000 文字）:\n${text.slice(0, 2000) || "（空）"}`);
  console.log(JSON.stringify(parsed));
  output("verdict", parsed ? JSON.stringify(parsed) : "");
}

function llmSkipped(s: ReturnType<typeof load>) {
  if (!s.eligible) return "PR の作者がリポジトリの持ち主でないか、fork からの PR なので、LLM で判定しない";
  if (process.env.JUDGE_RESULT === "skipped") return "実行した人がリポジトリの持ち主でないので、LLM で判定しない";
  return undefined;
}

function decideAndPost() {
  const s = load();
  const fromJudge = process.env.VERDICT ? parseVerdict({ structured_output: JSON.parse(process.env.VERDICT) }) : null;
  const verdict = fromJudge ?? s.cached;
  let result = decide({ paths: s.paths, verdict, llmSkipped: llmSkipped(s), dependabot: s.dependabot });
  const approvedBy = s.approval && result.state !== "success" ? s.approval : null;
  if (approvedBy) result = { state: "success", description: `@${approvedBy} が承認した`, reasons: [] };
  console.log(JSON.stringify({ sha: s.sha, verdict, result }, null, 2));
  // dependabot の PR は自分で auto-merge をオンにしないので、通ったもの（持ち主が承認したものも含む）は automerge ジョブでオンにする。
  output("automerge", Boolean(s.dependabot && result.state === "success"));
  // automerge ジョブが、判定した commit のままのときだけマージするのに使う。
  output("sha", s.sha);

  const runUrl = `${process.env.GITHUB_SERVER_URL}/${repo}/actions/runs/${process.env.GITHUB_RUN_ID}`;
  gh(["api", "-X", "POST", `repos/${repo}/statuses/${s.sha}`, "-f", `state=${result.state}`, "-f", `context=${CONTEXT}`, "-f", `description=${result.description}`, "-f", `target_url=${runUrl}`]);

  const body = commentBody({ sha: s.sha, paths: s.paths, verdict, result, approvedBy, checkedBy: approvedBy && s.checkedBy });
  if (!s.gateComment) gh(["api", "-X", "POST", `repos/${repo}/issues/${s.number}/comments`, "-f", `body=${body}`]);
  else if (s.gateComment.body !== body) gh(["api", "-X", "PATCH", `repos/${repo}/issues/comments/${s.gateComment.id}`, "-f", `body=${body}`]);

  // 今の head と合わない /approve には、そう返事をする。
  const comment = s.event.comment;
  const approved = parseApprove(comment?.body);
  if (approved && comment.user.login === owner && !shaMatches(approved, s.sha)) {
    const reply = `\`/approve ${approved}\` は今の head（\`${s.sha.slice(0, 12)}\`）と合わないので、承認として数えない。`;
    gh(["api", "-X", "POST", `repos/${repo}/issues/${s.number}/comments`, "-f", `body=${reply}`]);
  }
}

const [command, arg] = process.argv.slice(2);
const commands: Record<string, () => unknown> = { classify, prepare, judge: () => judge(arg), verdict: () => verdict(arg), decide: decideAndPost };
if (!commands[command]) {
  console.error(`使い方: node run.ts ${Object.keys(commands).join("|")}`);
  process.exit(2);
}
await commands[command]();
