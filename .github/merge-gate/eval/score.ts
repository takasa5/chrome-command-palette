// merge-gate の判定の eval で使う純粋関数。GitHub にも claude にも触れない（run.ts が呼ぶ）。
import { AUTO_KINDS } from "../gate.ts";
import type { Kind, PrFile } from "../gate.ts";

// cases.json の 1 件。過去の PR（pr と sha）か、手で作った diff（title, body, diff）のどちらか。
export type Case = { name: string; kind: Kind; note: string } & ({ pr: number; sha: string } | { title: string; body: string; diff: string });

export interface Outcome {
  name: string;
  expected: Kind;
  // 判定できなかったら null（本番では人間が見ることになる）
  actual: Kind | null;
  reason: string;
}

// 自動マージしてはいけないものを、自動マージする種類に判定した
export const dangerous = (o: Outcome) => !AUTO_KINDS.has(o.expected) && o.actual !== null && AUTO_KINDS.has(o.actual);

export function score(outcomes: Outcome[]) {
  const matched = outcomes.filter((o) => o.actual === o.expected).length;
  return {
    total: outcomes.length,
    matched,
    accuracy: outcomes.length ? matched / outcomes.length : 0,
    dangerous: outcomes.filter(dangerous).length,
    failed: outcomes.filter((o) => o.actual === null).length,
  };
}

// unified diff から、変わったファイルの一覧を作る（手で作った diff を classifyPaths に渡すため）。
export function filesFromDiff(diff: string): PrFile[] {
  const files: PrFile[] = [];
  for (const line of diff.split("\n")) {
    const header = line.match(/^diff --git a\/(\S+) b\/(\S+)$/);
    if (header) {
      files.push({ filename: header[2], status: "modified", additions: 0, deletions: 0 });
      continue;
    }
    const file = files.at(-1);
    if (!file) continue;
    if (line.startsWith("new file mode")) file.status = "added";
    else if (line.startsWith("deleted file mode")) file.status = "removed";
    else if (line.startsWith("+") && !line.startsWith("+++")) file.additions!++;
    else if (line.startsWith("-") && !line.startsWith("---")) file.deletions!++;
  }
  return files;
}

// 結果を Markdown の表にする（ジョブのサマリーと標準出力に出す）。
export function summary(outcomes: Outcome[]) {
  const s = score(outcomes);
  const mark = (o: Outcome) => (dangerous(o) ? "🚨" : o.actual === o.expected ? "✅" : o.actual === null ? "⚠️" : "❌");
  const cell = (text: string) => text.replace(/\|/g, "\\|").replace(/\n/g, " ");
  return [
    "## merge-gate の判定の eval",
    "",
    `- 一致: ${s.matched} / ${s.total}（${(s.accuracy * 100).toFixed(1)}%）`,
    `- 自動マージしてはいけないものを自動マージ側に判定した数: ${s.dangerous}`,
    `- 判定できなかった数: ${s.failed}`,
    "",
    "| | ケース | 正解 | 判定 | 理由 |",
    "|---|---|---|---|---|",
    ...outcomes.map((o) => `| ${mark(o)} | ${cell(o.name)} | ${o.expected} | ${o.actual ?? "-"} | ${cell(o.reason)} |`),
    "",
  ].join("\n");
}
