import assert from "node:assert/strict";
import { test } from "vitest";
import { planMergeWindows } from "../extension/merge-windows.ts";
import { fakeTab, fakeWindow } from "./support/fakes.ts";
import type { TabWithId, WindowWithId } from "../extension/ids.ts";

const PALETTE = "chrome-extension://abc/palette.html";
const isPalette = (tab: chrome.tabs.Tab) => Boolean(tab.url?.startsWith(PALETTE));
const tab = (id: number, index: number, url: string, extra: Partial<chrome.tabs.Tab> = {}) => fakeTab({ id, index, url, pinned: false, groupId: -1, ...extra });
const win = (id: number, tabs: TabWithId[], extra: Partial<WindowWithId> = {}) => fakeWindow({ id, incognito: false, tabs, ...extra });

test("他のウィンドウのタブを、ウィンドウの順、タブの並び順に移す", () => {
  const windows = [
    win(1, [tab(11, 0, "https://a.test/")]),
    win(2, [tab(22, 1, "https://c.test/"), tab(21, 0, "https://b.test/")]),
    win(3, [tab(31, 0, "https://d.test/")]),
  ];
  assert.deepEqual(planMergeWindows(windows, 1, isPalette), {
    windowCount: 2,
    moves: [
      { tabId: 21, pinned: false },
      { tabId: 22, pinned: false },
      { tabId: 31, pinned: false },
    ],
    close: [],
  });
});

test("ほかにウィンドウがなければ何も動かさない", () => {
  assert.deepEqual(planMergeWindows([win(1, [tab(11, 0, "https://a.test/")])], 1, isPalette), { windowCount: 0, moves: [], close: [] });
});

test("今のウィンドウのピンと同じ URL のピンは閉じ、違うピンはピンのまま移す", () => {
  const windows = [
    win(1, [tab(11, 0, "https://mail.test/", { pinned: true }), tab(12, 1, "https://a.test/")]),
    win(2, [tab(21, 0, "https://mail.test/", { pinned: true }), tab(22, 1, "https://mail.test/inbox", { pinned: true }), tab(23, 2, "https://mail.test/")]),
  ];
  assert.deepEqual(planMergeWindows(windows, 1, isPalette), {
    windowCount: 1,
    moves: [
      { tabId: 22, pinned: true },
      { tabId: 23, pinned: false },
    ],
    close: [21],
  });
});

test("他のウィンドウどうしで同じ URL のピンは、先に移す 1 つだけを残す", () => {
  const windows = [
    win(1, [tab(11, 0, "https://a.test/")]),
    win(2, [tab(21, 0, "https://chat.test/", { pinned: true })]),
    win(3, [tab(31, 0, "https://chat.test/", { pinned: true })]),
  ];
  const plan = planMergeWindows(windows, 1, isPalette);
  assert.deepEqual(plan.moves, [{ tabId: 21, pinned: true }]);
  assert.deepEqual(plan.close, [31]);
});

test("グループのタブは、グループごと 1 回で移す", () => {
  const windows = [
    win(1, []),
    win(2, [tab(21, 0, "https://a.test/", { groupId: 5 }), tab(22, 1, "https://b.test/", { groupId: 5 }), tab(23, 2, "https://c.test/"), tab(24, 3, "https://d.test/", { groupId: 6 })]),
  ];
  assert.deepEqual(planMergeWindows(windows, 1, isPalette).moves, [{ groupId: 5 }, { tabId: 23, pinned: false }, { groupId: 6 }]);
});

test("他のウィンドウにあるパレットのタブは移さずに閉じる", () => {
  const windows = [win(1, []), win(2, [tab(21, 0, `${PALETTE}?focus`), tab(22, 1, "https://a.test/")])];
  const plan = planMergeWindows(windows, 1, isPalette);
  assert.deepEqual(plan.moves, [{ tabId: 22, pinned: false }]);
  assert.deepEqual(plan.close, [21]);
});

test("シークレットかどうかが今のウィンドウと違うウィンドウはまとめない", () => {
  const windows = [win(1, []), win(2, [tab(21, 0, "https://a.test/")], { incognito: true }), win(3, [tab(31, 0, "https://b.test/")])];
  assert.deepEqual(planMergeWindows(windows, 1, isPalette), { windowCount: 1, moves: [{ tabId: 31, pinned: false }], close: [] });
  const fromIncognito = planMergeWindows([win(1, [], { incognito: true }), ...windows.slice(1)], 1, isPalette);
  assert.deepEqual(fromIncognito.moves, [{ tabId: 21, pinned: false }]);
});

test("読み込み前で url が空のピンは pendingUrl で比べ、どちらもなければ閉じない", () => {
  const windows = [
    win(1, [tab(11, 0, "", { pinned: true, pendingUrl: "https://mail.test/" })]),
    win(2, [
      tab(21, 0, "", { pinned: true, pendingUrl: "https://mail.test/" }),
      tab(22, 1, "", { pinned: true }),
      tab(23, 2, "", { pinned: true }),
    ]),
  ];
  const plan = planMergeWindows(windows, 1, (t) => Boolean(t.url?.startsWith(PALETTE)));
  assert.deepEqual(plan.close, [21]);
  assert.deepEqual(plan.moves, [
    { tabId: 22, pinned: true },
    { tabId: 23, pinned: true },
  ]);
});

test("今のウィンドウが一覧の先頭になくても、今のウィンドウのピンとだけ比べる", () => {
  const windows = [win(2, [tab(21, 0, "https://mail.test/", { pinned: true })]), win(1, [tab(11, 0, "https://a.test/")])];
  const plan = planMergeWindows(windows, 1, isPalette);
  assert.deepEqual(plan.moves, [{ tabId: 21, pinned: true }]);
  assert.deepEqual(plan.close, []);
});

test("今のウィンドウの固定していないタブと同じ URL のピンは、閉じずに移す", () => {
  const windows = [win(1, [tab(11, 0, "https://mail.test/")]), win(2, [tab(21, 0, "https://mail.test/", { pinned: true })])];
  const plan = planMergeWindows(windows, 1, isPalette);
  assert.deepEqual(plan.moves, [{ tabId: 21, pinned: true }]);
  assert.deepEqual(plan.close, []);
});
