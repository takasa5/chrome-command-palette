import assert from "node:assert/strict";
import { test } from "node:test";
import { thenLeave } from "../extension/commands.ts";
import { fakeContext } from "./support/fakes.ts";

test("thenLeave は操作が終わってからパレットを閉じる", async () => {
  const calls: string[] = [];
  const ctx = fakeContext({
    leave: async () => {
      calls.push("leave");
    },
  });
  const run = thenLeave(async (received) => {
    assert.equal(received, ctx);
    await Promise.resolve();
    calls.push("action");
  });
  await run(ctx);
  assert.deepEqual(calls, ["action", "leave"]);
});

test("thenLeave は操作が失敗したらパレットを閉じずにエラーを返す", async () => {
  let left = false;
  const run = thenLeave(async () => {
    throw new Error("failed");
  });
  await assert.rejects(run(fakeContext({ leave: async () => { left = true; } })), /failed/);
  assert.equal(left, false);
});

test("thenLeave は同期で投げたエラーも、閉じずに返す", async () => {
  let left = false;
  const run = thenLeave(() => {
    throw new Error("sync");
  });
  await assert.rejects(run(fakeContext({ leave: async () => { left = true; } })), /sync/);
  assert.equal(left, false);
});
