// ok と reason を返す判定（merge-gate の dependabotBump など）を確かめる。
// 落ちたことだけを見ると、別の理由で落ちても通ってしまう。rejected は落ちた理由を必ず取り、理由まで確かめる。
// テストで結果の .ok を直接読むのは lint で止めている（eslint.config.ts）。
import assert from "node:assert/strict";

type Judged = { ok: boolean; reason: string } | null | undefined;

// 通ったことを確かめる。通らなければ、落ちた理由を失敗のメッセージに出す。
export function accepted(result: Judged, message = "") {
  assert.ok(result, "判定がない");
  assert.equal(result.ok, true, `${message} ${result.reason}`.trim());
}

// 落ちたことと、その理由を確かめる。reason は理由の全体か、理由に当たる正規表現。
export function rejected(result: Judged, reason: string | RegExp, message?: string) {
  assert.ok(result, "判定がない");
  assert.equal(result.ok, false, `通ってしまった: ${result.reason}`);
  if (typeof reason === "string") assert.equal(result.reason, reason, message);
  else assert.match(result.reason, reason, message);
}
