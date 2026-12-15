import assert from "node:assert/strict";
import { test } from "vitest";
import { COMMANDS } from "../extension/commands.ts";
import type { Scope } from "../extension/search.ts";
import { rankCommands } from "../extension/search.ts";
import { listMoveTargetWindows, moveTargetSubtitle, sameKindOtherWindows } from "../extension/other-windows.ts";
import { fakeContext, fakeTab, fakeWindow, recordChrome, recordLeave } from "./support/fakes.ts";
import { translator } from "./support/i18n.ts";

const PALETTE = "chrome-extension://abc/palette.html";
const isPalette = (tab: chrome.tabs.Tab) => Boolean(tab.url?.startsWith(PALETTE));
const tab = (id: number, index: number, title: string, extra: Partial<chrome.tabs.Tab> = {}) =>
  fakeTab({ id, index, title, url: `https://${title.toLowerCase().replaceAll(" ", "-")}.test/`, active: false, lastAccessed: id, ...extra });
const win = (id: number, tabs: chrome.tabs.Tab[], extra: Partial<chrome.windows.Window> = {}) => fakeWindow({ id, incognito: false, tabs, ...extra });

test("sameKindOtherWindows はパレットのウィンドウ以外で、シークレットかどうかが同じウィンドウを返す", () => {
  const windows = [win(1, []), win(2, []), win(3, [], { incognito: true })];
  assert.deepEqual(
    sameKindOtherWindows(windows, 1).map((w) => w.id),
    [2],
  );
  assert.deepEqual(
    sameKindOtherWindows([...windows, win(4, [], { incognito: true })], 3).map((w) => w.id),
    [4],
  );
  assert.deepEqual(sameKindOtherWindows([win(1, [])], 1), []);
  // パレットのウィンドウが分からなければ、シークレットでないウィンドウを返す
  assert.deepEqual(
    sameKindOtherWindows(windows, undefined).map((w) => w.id),
    [1, 2],
  );
});

test("移し先はアクティブなタブのタイトルと URL、タブの並び順のタイトルを持つ", () => {
  const windows = [win(1, [tab(11, 0, "Self")]), win(2, [tab(22, 1, "Docs", { active: true }), tab(21, 0, "Mail")])];
  assert.deepEqual(listMoveTargetWindows("", windows, 1, isPalette), [{ windowId: 2, title: "Docs", url: "https://docs.test/", tabTitles: ["Mail", "Docs"] }]);
});

test("移し先のパレットのタブは数えず、アクティブなタブがパレットなら最後に見ていたタブを出す", () => {
  const windows = [
    win(1, []),
    win(2, [tab(21, 0, "Old", { lastAccessed: 100 }), tab(22, 1, "Recent", { lastAccessed: 200 }), fakeTab({ id: 23, index: 2, url: `${PALETTE}?focus`, title: "Palette", active: true, lastAccessed: 300 })]),
  ];
  assert.deepEqual(listMoveTargetWindows("", windows, 1, isPalette), [{ windowId: 2, title: "Recent", url: "https://recent.test/", tabTitles: ["Old", "Recent"] }]);
});

test("移し先はシークレットかどうかが違うウィンドウを出さず、最後にタブを見たウィンドウから並べる", () => {
  const windows = [
    win(1, []),
    win(2, [tab(21, 0, "A", { lastAccessed: 10 })]),
    win(3, [tab(31, 0, "B", { lastAccessed: 30 })]),
    win(4, [tab(41, 0, "C", { lastAccessed: 50 })], { incognito: true }),
  ];
  assert.deepEqual(
    listMoveTargetWindows("", windows, 1, isPalette).map((w) => w.windowId),
    [3, 2],
  );
});

test("入力した語で、ウィンドウのどれかのタブのタイトルか URL に合うものに絞り込む", () => {
  const windows = [
    win(1, []),
    win(2, [tab(21, 0, "Mail", { active: true }), tab(22, 1, "Design Doc")]),
    win(3, [tab(31, 0, "News", { active: true, url: "https://example.test/design" })]),
    win(4, [tab(41, 0, "Video", { active: true })]),
  ];
  assert.deepEqual(
    listMoveTargetWindows("design", windows, 1, isPalette).map((w) => w.windowId),
    [3, 2],
  );
  assert.deepEqual(listMoveTargetWindows("zzz", windows, 1, isPalette), []);
  assert.equal(listMoveTargetWindows("  ", windows, 1, isPalette).length, 3);
});

test("パレットのタブしかないウィンドウも移し先に出し、タイトルは空にする", () => {
  const windows = [win(1, []), win(2, [fakeTab({ id: 21, index: 0, url: PALETTE, title: "Palette", active: true })])];
  assert.deepEqual(listMoveTargetWindows("", windows, 1, isPalette), [{ windowId: 2, title: "", url: "", tabTitles: [] }]);
});

test("タイトルも URL もないタブは、タブのタイトルを空にする", () => {
  const windows = [win(1, []), win(2, [fakeTab({ id: 21, index: 0, active: true, url: undefined, title: undefined })])];
  assert.deepEqual(listMoveTargetWindows("", windows, 1, isPalette)[0].tabTitles, [""]);
});

test("移し先のサブタイトルはタブ数とタブのタイトルを並べる", () => {
  assert.equal(moveTargetSubtitle({ tabTitles: ["Mail", "Docs"] }, translator("ja")), "2 個のタブ · Mail · Docs");
  assert.equal(moveTargetSubtitle({ tabTitles: [] }, translator("en")), `${translator("en")("tabGroupTabCount", "0")}`);
});

const moveCommand = COMMANDS.find((command) => command.id === "move-tab-to-other-window")!;

// 偽の chrome で Move Tab to Another Window を動かし、呼んだ API と、パレットを閉じたか、一覧に入ったかを返す。
// ウィンドウを読んだ呼び出しは calls に入れず、reads に数える。
async function run(windows: chrome.windows.Window[], target: Partial<chrome.tabs.Tab>) {
  const state: { scope?: Scope; reads: number } = { reads: 0 };
  const recorded = recordChrome({
    "windows.getAll": (props: object) => {
      // 移し先はタブ込みの通常のウィンドウから選ぶ。ポップアップや DevTools へは移さない。
      assert.deepEqual(props, { populate: true, windowTypes: ["normal"] });
      state.reads++;
      return windows;
    },
  });
  const { left, leave } = recordLeave(recorded);
  const ctx = fakeContext({
    self: { id: 100, windowId: 1 },
    target,
    nextTarget: { id: 12 },
    isPalette,
    leave,
    enterScope: (scope) => {
      state.scope = scope;
    },
  });
  await moveCommand.run(ctx);
  const calls = () => recorded.filter(([name]) => name !== "windows.getAll");
  return { calls, ctx, state, left, overlapped: recorded.overlapped };
}

test("移し先が 1 つなら一覧を出さずに末尾へ移し、移し先を前面に出して、元のウィンドウでは隣のタブへ戻る", async () => {
  const { calls, state, left, overlapped } = await run([win(1, [tab(11, 0, "Target")]), win(2, [tab(21, 0, "Other")])], { id: 11, pinned: false });
  assert.deepEqual(calls(), [
    ["tabs.move", 11, { windowId: 2, index: -1 }],
    ["tabs.update", 11, { active: true }],
    ["windows.update", 2, { focused: true }],
  ]);
  // 移す、選ぶ、前面に出すを 1 つずつ終えてから閉じる
  assert.deepEqual(overlapped(), []);
  assert.deepEqual(left, [12]);
  assert.equal(state.scope, undefined);
});

test("固定したタブは移したあとに固定し直す", async () => {
  const { calls, overlapped } = await run([win(1, []), win(2, [tab(21, 0, "Other")])], { id: 11, pinned: true });
  assert.deepEqual(calls().slice(0, 2), [
    ["tabs.move", 11, { windowId: 2, index: -1 }],
    ["tabs.update", 11, { pinned: true }],
  ]);
  assert.deepEqual(overlapped(), []);
});

test("移し先がなければエラーにし、パレットを閉じない", async () => {
  await assert.rejects(run([win(1, []), win(3, [tab(31, 0, "Secret")], { incognito: true })], { id: 11 }), { message: "noOtherWindows" });
});

test("対象のタブがなければエラーにする", async () => {
  await assert.rejects(run([win(1, []), win(2, [tab(21, 0, "Other")])], undefined as never), { message: "noTabToMove" });
});

test("移し先が 2 つ以上なら一覧に入り、選んだウィンドウへ移す", async () => {
  const windows = [win(1, []), win(2, [tab(21, 0, "Mail", { active: true })]), win(3, [tab(31, 0, "Docs", { active: true })])];
  const { calls, ctx, state, left } = await run(windows, { id: 11, pinned: false });
  assert.deepEqual(calls(), []);
  assert.deepEqual(left, []);
  state.reads = 0;
  const items = await state.scope!.search("");
  // 打鍵ごとに呼ばれるので、ウィンドウは 1 回だけ読む。
  assert.equal(state.reads, 1);
  assert.deepEqual(
    items.map((item) => [item.kind, item.key, item.title, item.url]),
    [
      ["window", "window:3", "Docs", "https://docs.test/"],
      ["window", "window:2", "Mail", "https://mail.test/"],
    ],
  );
  await items[1].run!(ctx);
  assert.deepEqual(calls()[0], ["tabs.move", 11, { windowId: 2, index: -1 }]);
  assert.deepEqual(left, [12]);
});

test("一覧を出している間に他のウィンドウが閉じられたら、そう知らせる行を出す", async () => {
  const windows = [win(1, []), win(2, [tab(21, 0, "Mail")]), win(3, [tab(31, 0, "Docs")])];
  const { state } = await run(windows, { id: 11 });
  windows.splice(1);
  const items = await state.scope!.search("");
  assert.deepEqual(
    items.map((item) => [item.key, item.title, item.subtitle]),
    [["window:none", "noOtherWindows", ""]],
  );
  // 選んでも何もしない
  items[0].run!(fakeContext({}));
});

test("一覧の行は、名前のないウィンドウに代わりの名前を付け、サブタイトルにタブ数を出す", async () => {
  const windows = [win(1, []), win(2, [fakeTab({ id: 21, index: 0, url: PALETTE, title: "Palette", active: true })]), win(3, [tab(31, 0, "Docs")])];
  const { state } = await run(windows, { id: 11 });
  const items = await state.scope!.search("");
  assert.deepEqual(
    items.map((item) => [item.key, item.title, item.subtitle, item.url]),
    [
      ["window:3", "Docs", "tabGroupTabCount(1) · Docs", "https://docs.test/"],
      ["window:2", "unnamedWindow", "tabGroupTabCount(0)", undefined],
    ],
  );
  assert.equal(state.scope!.title, "moveTabToWindowTitle");
});

test("移し先のアクティブなタブは、最後に見ていたタブでなくてもそれを出す", () => {
  const windows = [win(1, []), win(2, [tab(21, 0, "Active", { active: true, lastAccessed: 100 }), tab(22, 1, "Recent", { lastAccessed: 200 })])];
  assert.equal(listMoveTargetWindows("", windows, 1, isPalette)[0].title, "Active");
});

test("移し先にアクティブなタブがなければ、見ていた時刻のあるタブを優先する", () => {
  const windows = [win(1, []), win(2, [tab(21, 0, "Unknown", { lastAccessed: undefined }), tab(22, 1, "Seen", { lastAccessed: 5 })])];
  assert.equal(listMoveTargetWindows("", windows, 1, isPalette)[0].title, "Seen");
});

test("移し先はタブのタイトルのあいまいな一致でも絞り込む", () => {
  const windows = [win(1, []), win(2, [tab(21, 0, "Docs")]), win(3, [tab(31, 0, "Mail")])];
  assert.deepEqual(listMoveTargetWindows("dcs", windows, 1, isPalette).map((w) => w.windowId), [2]);
});

test("「open」と打っても、タブを別のウィンドウや新しいウィンドウへ移すコマンドが出る", () => {
  const t = translator("en");
  assert.equal(rankCommands("open tab another window", COMMANDS, { t })[0]?.command?.id, "move-tab-to-other-window");
  assert.equal(rankCommands("open tab new window", COMMANDS, { t })[0]?.command?.id, "move-to-window");
});
