import assert from "node:assert/strict";
import { test } from "node:test";
import { COMMANDS } from "../extension/commands.js";

async function run(id, state) {
  const updates = [];
  let left = false;
  globalThis.chrome = {
    windows: {
      get: async (windowId) => ({ id: windowId, state }),
      update: async (windowId, props) => updates.push([windowId, props]),
    },
  };
  await COMMANDS.find((command) => command.id === id).run({ self: { windowId: 7 }, leave: async () => (left = true) });
  return { updates, left };
}

for (const [id, state] of [
  ["fullscreen", "fullscreen"],
  ["maximize", "maximized"],
]) {
  test(`${id} は通常のウィンドウを ${state} にしてからパレットを閉じる`, async () => {
    assert.deepEqual(await run(id, "normal"), { updates: [[7, { state }]], left: true });
  });

  test(`${id} は ${state} のウィンドウを通常に戻す`, async () => {
    assert.deepEqual(await run(id, state), { updates: [[7, { state: "normal" }]], left: true });
  });
}

test("fullscreen は最大化したウィンドウをフルスクリーンにする", async () => {
  assert.deepEqual((await run("fullscreen", "maximized")).updates, [[7, { state: "fullscreen" }]]);
});
