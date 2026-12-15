import assert from "node:assert/strict";
import { test } from "vitest";
import { oneAtATime } from "../extension/one-at-a-time.ts";

// resolve を外から呼べる Promise。
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

test("前の問い合わせが終わるまで次を始めない", async () => {
  const run = oneAtATime();
  const first = deferred<string>();
  const started: string[] = [];
  const a = run(() => (started.push("a"), first.promise), () => true);
  const b = run(async () => (started.push("b"), "b"), () => true);
  await flush();
  assert.deepEqual(started, ["a"]);
  first.resolve("a");
  assert.equal(await a, "a");
  assert.equal(await b, "b");
  assert.deepEqual(started, ["a", "b"]);
});

test("待っている間に古くなった問い合わせは呼ばずに null を返す", async () => {
  const run = oneAtATime();
  const first = deferred<string>();
  let latest = 1;
  const started: number[] = [];
  const query = (seq: number) => run(async () => (started.push(seq), String(seq)), () => seq === latest);
  void run(() => first.promise, () => true);
  const results = [2, 3, 4].map((seq) => {
    latest = seq;
    return query(seq);
  });
  first.resolve("1");
  assert.deepEqual(await Promise.all(results), [null, null, "4"]);
  assert.deepEqual(started, [4]);
});

test("失敗した問い合わせのあとも次を流す", async () => {
  const run = oneAtATime();
  const failed = run(() => Promise.reject(new Error("boom")), () => true);
  const next = run(async () => "ok", () => true);
  await assert.rejects(failed, /boom/);
  assert.equal(await next, "ok");
});
