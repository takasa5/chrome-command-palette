// コマンドの run が、Chrome の API をどの順にどの値で呼び、いつパレットを閉じるかを確かめる。
// 判定は純粋関数のテスト（duplicate-tabs.test.ts など）で確かめているので、ここでは run が判定の結果をどう使うかを見る。
import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { COMMANDS, runCommand } from "../extension/commands.ts";
import { present } from "../extension/present.ts";
import { NO_GROUP } from "../extension/tab-groups.ts";
import { fakeContext, fakeTab, fakeWindow, recordChrome, recordLeave } from "./support/fakes.ts";

const PALETTE = "chrome-extension://abc/palette.html";
const isPalette = (tab: chrome.tabs.Tab) => Boolean(tab.url?.startsWith(PALETTE));
const tab = (id: number, extra: Partial<chrome.tabs.Tab> = {}) =>
  fakeTab({ id, index: id, windowId: 1, url: `https://${id}.test/`, title: `T${id}`, pinned: false, active: false, groupId: NO_GROUP, ...extra });

// パレットのタブ 100（ウィンドウ 1）から、対象のタブ 10 に向けて id のコマンドを動かす。
async function run(id: string, responses: Parameters<typeof recordChrome>[0] = {}, init: Parameters<typeof fakeContext>[0] = {}) {
  const calls = recordChrome(responses);
  const { left, leave } = recordLeave(calls);
  const ctx = fakeContext({ self: { id: 100, windowId: 1 }, windowTabs: [], target: tab(10), nextTarget: tab(11), isPalette, leave, ...init });
  await runCommand(present(COMMANDS.find((command) => command.id === id), id), ctx);
  return { calls, left };
}

describe("閉じたタブを開き直す", () => {
  it("パレット自身の記録を飛ばして一番新しいものを開き、どのタブにも戻らずに閉じる", async () => {
    const closed = [{ tab: fakeTab({ sessionId: "p", url: `${PALETTE}?focus` }) }, { tab: fakeTab({ sessionId: "a", url: "https://a.test/" }) }];
    const { calls, left } = await run("reopen-tab", { "sessions.getRecentlyClosed": () => closed });
    assert.deepEqual(calls, [["sessions.getRecentlyClosed"], ["sessions.restore", "a"]]);
    assert.deepEqual(left, [null]);
  });

  it("開き直す ID のない記録なら、開かずに知らせる", async () => {
    const closed = [{ tab: fakeTab({ url: "https://a.test/" }) }];
    const calls = recordChrome({ "sessions.getRecentlyClosed": () => closed });
    const ctx = fakeContext({ self: { id: 100, windowId: 1 }, windowTabs: [], target: tab(10), nextTarget: null, isPalette });
    await assert.rejects(async () => {
      await runCommand(present(COMMANDS.find((c) => c.id === "reopen-tab"), "reopen-tab"), ctx);
    }, /noClosedTabs/);
    assert.deepEqual(calls, [["sessions.getRecentlyClosed"]]);
  });

  it("ウィンドウごと閉じたものも開き直す", async () => {
    const { calls } = await run("reopen-tab", { "sessions.getRecentlyClosed": () => [{ window: { sessionId: "w" } }] });
    assert.deepEqual(calls.at(-1), ["sessions.restore", "w"]);
  });

  it("開き直すものがなければ知らせる", async () => {
    await assert.rejects(run("reopen-tab", { "sessions.getRecentlyClosed": () => [{ tab: fakeTab({ sessionId: "p", url: PALETTE }) }] }), /noClosedTabs/);
  });
});

describe("対象のタブを閉じる、移す、複製する", () => {
  it("Close Tab は閉じてから次に見ていたタブへ戻る", async () => {
    const { calls, left } = await run("close-tab");
    assert.deepEqual(calls, [["tabs.remove", 10]]);
    assert.deepEqual(left, [11]);
  });

  it("Move Tab to New Window は新しいウィンドウへ移してから次に見ていたタブへ戻る", async () => {
    const { calls, left } = await run("move-to-window");
    assert.deepEqual(calls, [["windows.create", { tabId: 10 }]]);
    assert.deepEqual(left, [11]);
  });

  it("Duplicate Tab は複製したタブへ移る", async () => {
    const { calls, left } = await run("duplicate", { "tabs.duplicate": () => tab(12) });
    assert.deepEqual(calls, [["tabs.duplicate", 10]]);
    assert.deepEqual(left, [12]);
  });

  it("Duplicate Tab は複製したタブが返らなければ落とす", async () => {
    await assert.rejects(run("duplicate", { "tabs.duplicate": () => undefined }), { message: "複製したタブ がない" });
  });

  it("New Window は作ったウィンドウが返らなければ、ピンを開かずに落とす", async () => {
    await assert.rejects(run("new-window", { "storage.sync.get": () => ({}), "windows.create": () => undefined }), { message: "新しいウィンドウ がない" });
  });
});

describe("まとめてタブを閉じる、破棄する", () => {
  it("Archive Stale Tabs は設定の時間より長く見ていないタブを閉じ、対象のタブは残す", async () => {
    const old = Date.now() - 5 * 3600_000;
    const tabs = [tab(10, { lastAccessed: old }), tab(20, { lastAccessed: old }), tab(21, { lastAccessed: Date.now() })];
    const { calls, left } = await run("archive-stale-tabs", {
      "tabs.query": () => tabs,
      "storage.sync.get": (defaults: object) => ({ ...defaults, staleHours: 4 }),
      "storage.session.get": () => ({}),
    });
    assert.deepEqual(calls.at(-1), ["tabs.remove", [20]]);
    assert.deepEqual(left, [undefined]);
  });

  it("Archive Stale Tabs は id のないタブを閉じる対象にしない", async () => {
    const old = Date.now() - 5 * 3600_000;
    const noId = fakeTab({ index: 5, windowId: 1, url: "https://x.test/", lastAccessed: old, active: false, pinned: false, groupId: NO_GROUP });
    const { calls } = await run("archive-stale-tabs", {
      "tabs.query": () => [noId, tab(20, { lastAccessed: old })],
      "storage.sync.get": (defaults: object) => ({ ...defaults, staleHours: 4 }),
      "storage.session.get": () => ({}),
    });
    assert.deepEqual(calls.at(-1), ["tabs.remove", [20]]);
  });

  it("Archive Stale Tabs は閉じるタブがなければ設定の時間を添えて知らせる", async () => {
    await assert.rejects(
      run("archive-stale-tabs", { "tabs.query": () => [tab(20, { lastAccessed: Date.now() })], "storage.sync.get": (defaults: object) => ({ ...defaults, staleHours: 4 }), "storage.session.get": () => ({}) }),
      /noStaleTabs\(4\)/,
    );
  });

  it("Close Duplicate Tabs はパレットと対象のタブを残し、重複を閉じる", async () => {
    const tabs = [tab(10, { url: "https://a.test/" }), tab(20, { url: "https://a.test/" }), tab(100, { url: PALETTE }), tab(30, { url: PALETTE })];
    const { calls, left } = await run("close-duplicate-tabs", { "tabs.query": () => tabs });
    assert.deepEqual(calls, [
      ["tabs.query", {}],
      ["tabs.remove", [20]],
    ]);
    assert.deepEqual(left, [undefined]);
  });

  it("Close Duplicate Tabs は、後ろにあってもパレットのタブ（ページに重ねたときはそのページ）と対象のタブを残す", async () => {
    const tabs = [tab(20, { url: "https://a.test/" }), tab(10, { url: "https://a.test/" }), tab(21, { url: "https://b.test/" }), tab(100, { url: "https://b.test/" })];
    const { calls } = await run("close-duplicate-tabs", { "tabs.query": () => tabs });
    assert.deepEqual(calls.at(-1), ["tabs.remove", [20, 21]]);
  });

  it("Close Duplicate Tabs は重複がなければ知らせる", async () => {
    await assert.rejects(run("close-duplicate-tabs", { "tabs.query": () => [tab(10), tab(20)] }), /noDuplicateTabs/);
  });

  it("Discard Background Tabs はパレットと対象のタブ以外を破棄し、1 つでも破棄できればよい", async () => {
    const tabs = [tab(10), tab(20), tab(21), tab(30, { url: PALETTE })];
    const { calls, left } = await run("discard-background-tabs", { "tabs.query": () => tabs, "tabs.discard": (id: number) => (id === 20 ? tab(20) : undefined) });
    assert.deepEqual(calls, [["tabs.query", {}], ["tabs.discard", 20], ["tabs.discard", 21]]);
    assert.deepEqual(left, [undefined]);
  });

  it("Discard Background Tabs は id のないタブを破棄しようとしない", async () => {
    const noId = fakeTab({ index: 5, windowId: 1, url: "https://x.test/", active: false, pinned: false, groupId: NO_GROUP });
    const { calls } = await run("discard-background-tabs", { "tabs.query": () => [noId, tab(20)], "tabs.discard": () => tab(20) });
    assert.deepEqual(calls, [["tabs.query", {}], ["tabs.discard", 20]]);
  });

  it("Discard Background Tabs は 1 つも破棄できなければ知らせる", async () => {
    await assert.rejects(
      run("discard-background-tabs", {
        "tabs.query": () => [tab(20)],
        "tabs.discard": () => {
          throw new Error("cannot discard");
        },
      }),
      /noDiscardableTabs/,
    );
  });
});

describe("ウィンドウをまとめる、閉じる", () => {
  it("Close Other Windows はパレットのウィンドウ以外の通常のウィンドウを閉じる", async () => {
    const { calls, left } = await run("close-other-windows", { "windows.getAll": () => [fakeWindow({ id: 1 }), fakeWindow({ id: 2 }), fakeWindow({ id: 3 })] });
    assert.deepEqual(calls, [["windows.getAll", { windowTypes: ["normal"] }], ["windows.remove", 2], ["windows.remove", 3]]);
    assert.deepEqual(left, [undefined]);
  });

  it("Close Other Windows はほかのウィンドウがなければ知らせる", async () => {
    await assert.rejects(run("close-other-windows", { "windows.getAll": () => [fakeWindow({ id: 1 })] }), /noOtherWindows/);
  });

  it("Merge All Windows はグループごと、タブごとに末尾へ移し、固定し直し、移し終えてからパレットを閉じる", async () => {
    const windows = [
      fakeWindow({ id: 1, incognito: false, tabs: [tab(100, { url: PALETTE })] }),
      fakeWindow({ id: 2, incognito: false, tabs: [tab(20, { windowId: 2, index: 0, pinned: true }), tab(21, { windowId: 2, index: 1, groupId: 5 }), tab(22, { windowId: 2, index: 2, groupId: 5 })] }),
      fakeWindow({ id: 3, incognito: false, tabs: [tab(30, { windowId: 3, index: 0 }), tab(31, { windowId: 3, index: 1, url: PALETTE })] }),
    ];
    const { calls, left } = await run("merge-all-windows", { "windows.getAll": () => windows });
    assert.deepEqual(calls, [
      ["windows.getAll", { populate: true, windowTypes: ["normal"] }],
      ["tabs.move", 20, { windowId: 1, index: -1 }],
      ["tabs.update", 20, { pinned: true }],
      ["tabGroups.move", 5, { windowId: 1, index: -1 }],
      ["tabs.move", 30, { windowId: 1, index: -1 }],
      ["tabs.remove", [31]],
    ]);
    // 並び順を保つため、前の移動が終わってから次を移す
    assert.deepEqual(calls.overlapped(), []);
    assert.deepEqual(left, [undefined]);
  });

  it("Merge All Windows は閉じるパレットがなければ何も閉じない", async () => {
    const windows = [fakeWindow({ id: 1, incognito: false, tabs: [] }), fakeWindow({ id: 2, incognito: false, tabs: [tab(20, { windowId: 2 })] })];
    const { calls } = await run("merge-all-windows", { "windows.getAll": () => windows });
    assert.deepEqual(calls.at(-1), ["tabs.move", 20, { windowId: 1, index: -1 }]);
  });

  it("Merge All Windows はほかのウィンドウがなければ知らせる", async () => {
    await assert.rejects(run("merge-all-windows", { "windows.getAll": () => [fakeWindow({ id: 1, incognito: false, tabs: [] })] }), /noOtherWindows/);
  });
});

describe("タブを並べる、ブックマークする", () => {
  it("Sort Tabs by Domain はドメイン順に並べたタブを固定したタブの直後へ移す", async () => {
    const windowTabs = [tab(1, { index: 0, pinned: true }), tab(2, { index: 1, url: "https://b.test/" }), tab(3, { index: 2, url: "https://a.test/" })];
    const { calls, left } = await run("sort-tabs-by-domain", {}, { windowTabs });
    assert.deepEqual(calls, [["tabs.move", [3, 2], { index: 1 }]]);
    assert.deepEqual(left, [undefined]);
  });

  it("Sort Tabs by Domain は並べ替えるタブがなければ知らせる", async () => {
    await assert.rejects(run("sort-tabs-by-domain", {}, { windowTabs: [tab(1)] }), /noTabsToSort/);
  });

  it("Bookmark This Page はまだなければブックマークし、すでにあれば何もしない", async () => {
    let { calls, left } = await run("bookmark", { "bookmarks.search": () => [] });
    assert.deepEqual(calls, [
      ["bookmarks.search", { url: "https://10.test/" }],
      ["bookmarks.create", { title: "T10", url: "https://10.test/" }],
    ]);
    assert.deepEqual(left, [undefined]);
    ({ calls } = await run("bookmark", { "bookmarks.search": () => [{ id: "b" }] }));
    assert.deepEqual(calls, [["bookmarks.search", { url: "https://10.test/" }]]);
  });

  it("リーディングリストのコマンドは対象のタブを渡す", async () => {
    let { calls } = await run("add-to-reading-list", { "readingList.query": () => [] });
    assert.deepEqual(calls[0], ["readingList.query", { url: "https://10.test/" }]);
    ({ calls } = await run("mark-as-read", { "readingList.query": () => [{ url: "https://10.test/", hasBeenRead: false }] }));
    assert.deepEqual(calls.at(-1), ["readingList.updateEntry", { url: "https://10.test/", hasBeenRead: true }]);
  });
});

describe("ウィンドウを開く、大きさを変える", () => {
  const newWindow = (windowTabs: chrome.tabs.Tab[], stored = {}) => run("new-window", { "storage.sync.get": () => stored, "windows.create": () => ({ id: 2 }) }, { windowTabs });

  it("New Window は今のウィンドウのピンだけをオリジンで 1 つずつ順に開き、新しいタブを選択したままパレットを閉じる", async () => {
    const windowTabs = [tab(1, { url: "https://a.test/watch?v=1", pinned: true }), tab(2, { url: "https://b.test/page", pinned: true }), tab(3, { url: "https://c.test/" })];
    const { calls, left } = await newWindow(windowTabs);
    assert.deepEqual(calls, [
      ["storage.sync.get", "newWindowPins"],
      ["windows.create"],
      ["tabs.create", { windowId: 2, url: "https://a.test", pinned: true, active: false }],
      ["tabs.create", { windowId: 2, url: "https://b.test", pinned: true, active: false }],
    ]);
    assert.deepEqual(calls.overlapped(), []);
    assert.deepEqual(left, [undefined]);
  });

  it("New Window はオリジンを持たないピンをそのままの URL で開き、ピンがなければタブを足さない", async () => {
    let { calls } = await newWindow([tab(1, { url: "file:///tmp/a.html", pinned: true })]);
    assert.deepEqual(calls.at(-1), ["tabs.create", { windowId: 2, url: "file:///tmp/a.html", pinned: true, active: false }]);
    ({ calls } = await newWindow([tab(1, { url: "https://c.test/" })]));
    assert.deepEqual(calls.at(-1), ["windows.create"]);
  });

  it("New Window は設定がオフならピンを開かずにウィンドウだけ開く", async () => {
    const { calls, left } = await newWindow([tab(1, { url: "https://a.test/", pinned: true })], { newWindowPins: false });
    assert.deepEqual(calls.at(-1), ["windows.create"]);
    assert.deepEqual(left, [undefined]);
  });

  for (const [id, state] of [
    ["fullscreen", "fullscreen"],
    ["maximize", "maximized"],
  ]) {
    it(`${id} は通常のウィンドウを ${state} にし、切り替え終えてからパレットを閉じる`, async () => {
      const { calls, left } = await run(id, { "windows.get": () => ({ id: 1, state: "normal" }) });
      assert.deepEqual(calls, [["windows.get", 1], ["windows.update", 1, { state }]]);
      assert.deepEqual(left, [undefined]);
    });

    it(`${id} は ${state} のウィンドウを通常に戻す`, async () => {
      const { calls } = await run(id, { "windows.get": () => ({ id: 1, state }) });
      assert.deepEqual(calls.at(-1), ["windows.update", 1, { state: "normal" }]);
    });
  }

  it("fullscreen は最大化したウィンドウをフルスクリーンにする", async () => {
    const { calls } = await run("fullscreen", { "windows.get": () => ({ id: 1, state: "maximized" }) });
    assert.deepEqual(calls.at(-1), ["windows.update", 1, { state: "fullscreen" }]);
  });
});

describe("タブを動かす", () => {
  it("Move Tab Left は 1 つ左のタブの位置へ移し、端なら動かさない", async () => {
    const windowTabs = [tab(9, { index: 0 }), tab(10, { index: 2 })];
    let { calls, left } = await run("move-tab-left", {}, { windowTabs });
    assert.deepEqual(calls, [["tabs.move", 10, { index: 0 }]]);
    assert.deepEqual(left, [undefined]);
    ({ calls, left } = await run("move-tab-left", {}, { windowTabs: [tab(10, { index: 0 }), tab(11, { index: 1 })] }));
    assert.deepEqual(calls, []);
    assert.deepEqual(left, [undefined]);
  });

  it("Move Tab to Start はすでに先頭なら動かさない", async () => {
    const { calls } = await run("move-tab-to-start", {}, { windowTabs: [tab(10, { index: 0 }), tab(11, { index: 1 })] });
    assert.deepEqual(calls, []);
  });
});

describe("タブグループとズーム", () => {
  it("Collapse Tab Groups は折りたたみ、Expand Tab Groups は展開する", async () => {
    const groups = () => [{ id: 5, collapsed: false }, { id: 6, collapsed: true }];
    let { calls } = await run("collapse-tab-groups", { "tabGroups.query": groups }, { target: null });
    assert.deepEqual(calls.at(-1), ["tabGroups.update", 5, { collapsed: true }]);
    ({ calls } = await run("expand-tab-groups", { "tabGroups.query": groups }, { target: null }));
    assert.deepEqual(calls.at(-1), ["tabGroups.update", 6, { collapsed: false }]);
  });

  it("Zoom In と Zoom Out は今の倍率に 1.1 を掛けるか割る", async () => {
    let { calls, left } = await run("zoom-in", { "tabs.getZoom": () => 1 });
    assert.deepEqual(calls, [["tabs.getZoom", 10], ["tabs.setZoom", 10, 1.1]]);
    assert.deepEqual(left, [undefined]);
    ({ calls } = await run("zoom-out", { "tabs.getZoom": () => 1.1 }));
    assert.deepEqual(calls.at(-1), ["tabs.setZoom", 10, 1]);
  });
});

describe("runCommand", () => {
  it("対象のタブが要るコマンドは、対象のタブがなければ動かさない", async () => {
    const calls = recordChrome();
    const ctx = fakeContext({ self: { id: 100, windowId: 1 }, windowTabs: [], target: null, nextTarget: null, isPalette });
    const command = present(COMMANDS.find((c) => c.id === "pin"), "pin");
    assert.throws(() => runCommand(command, ctx), { message: "対象のタブ がない" });
    assert.deepEqual(calls, []);
  });

  it("対象のタブが要らないコマンドは、対象のタブがなくても動かす", async () => {
    recordChrome();
    const opened: string[] = [];
    const ctx = fakeContext({ self: { id: 100, windowId: 1 }, windowTabs: [], target: null, nextTarget: null, isPalette, navigate: (url) => (opened.push(url), Promise.resolve()) });
    await runCommand(present(COMMANDS.find((c) => c.id === "new-tab"), "new-tab"), ctx);
    assert.deepEqual(opened, ["chrome://new-tab-page"]);
  });
});
