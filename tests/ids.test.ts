import assert from "node:assert/strict";
import { test } from "vitest";
import { hasId, requireId, windowsWithIds } from "../extension/ids.ts";
import { fakeTab } from "./support/fakes.ts";

test("hasId は id のあるものだけ通す。0 も id として扱う", () => {
  assert.equal(hasId({ id: 0 }), true);
  assert.equal(hasId({}), false);
});

test("requireId は id があればそのまま返し、なければ落とす", () => {
  const tab = { id: 3, title: "A" };
  assert.equal(requireId(tab), tab);
  const noId: { id?: number; title: string } = { title: "A" };
  assert.throws(() => requireId(noId), { message: "ID がない" });
});

test("windowsWithIds は id のないウィンドウとタブを外し、タブのないウィンドウは空の一覧にする", () => {
  const windows: chrome.windows.Window[] = [
    { id: 1, tabs: [fakeTab({ id: 10 }), { index: 1 } as chrome.tabs.Tab] } as chrome.windows.Window,
    { focused: false } as chrome.windows.Window,
    { id: 2, focused: false } as chrome.windows.Window,
  ];
  assert.deepEqual(windowsWithIds(windows), [
    { id: 1, tabs: [{ id: 10 }] },
    { id: 2, focused: false, tabs: [] },
  ]);
});
