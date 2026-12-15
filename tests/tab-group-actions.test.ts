import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { fakeContext, fakeGroup, fakeTab, recordChrome, recordLeave } from "./support/fakes.ts";
import { NO_GROUP, closeCurrentTabGroup, closeTabGroupScope, groupTabScope, groupTabsByDomain, setTabGroupsCollapsed, ungroupTab } from "../extension/tab-groups.ts";
import { runItem } from "./support/items.ts";

const tab = (id: number, url: string, extra: Partial<chrome.tabs.Tab> = {}) => fakeTab({ id, index: id, url, title: `T${id}`, pinned: false, groupId: NO_GROUP, lastAccessed: id, ...extra });

// パレットのウィンドウ 1 にいる文脈。leave に渡した値は left に残る
function context(calls: ReturnType<typeof recordChrome>, init: Parameters<typeof fakeContext>[0] = {}) {
  const { left, leave } = recordLeave(calls);
  return { ctx: fakeContext({ self: { id: 100, windowId: 1 }, windowTabs: [], target: null, leave, ...init }), left };
}

describe("タブグループに入れる（groupTabScope）", () => {
  it("入力した語を名前にしてグループを作り、対象のタブのウィンドウに置く", async () => {
    const calls = recordChrome({ "tabs.group": () => 7 });
    assert.equal(groupTabScope.title, "groupTabTitle");
    const [item] = await groupTabScope.search(" work ");
    assert.deepEqual([item.kind, item.key, item.title, item.subtitle], ["tabGroup", "tabGroup:new", "groupTabNamed(work)", "groupTabHint"]);
    const { ctx, left } = context(calls, { target: tab(5, "https://a.test/", { windowId: 3 }) });
    await runItem(item).run(ctx);
    assert.deepEqual(calls, [
      ["tabs.group", { tabIds: [5], createProperties: { windowId: 3 } }],
      ["tabGroups.update", 7, { title: "work" }],
    ]);
    assert.deepEqual(left, [undefined]);
  });

  it("空のまま選ぶと名前を付けずに作る", async () => {
    const calls = recordChrome({ "tabs.group": () => 7 });
    const [item] = await groupTabScope.search("  ");
    assert.equal(item.title, "groupTabUnnamed");
    await runItem(item).run(context(calls, { target: tab(5, "https://a.test/") }).ctx);
    assert.deepEqual(calls.map(([name]) => name), ["tabs.group"]);
  });

  it("対象のタブがないときや固定したタブはグループに入れない", async () => {
    const calls = recordChrome();
    const [item] = await groupTabScope.search("");
    await assert.rejects(runItem(item).run(context(calls).ctx) as Promise<unknown>, /noTabToGroup/);
    await assert.rejects(runItem(item).run(context(calls, { target: tab(5, "https://a.test/", { pinned: true }) }).ctx) as Promise<unknown>, /cannotGroupPinnedTab/);
    assert.deepEqual(calls, []);
  });
});

describe("グループから外す・今のグループを閉じる", () => {
  it("ungroupTab は対象のタブをグループから外す", async () => {
    const calls = recordChrome();
    const { ctx, left } = context(calls, { target: tab(5, "https://a.test/", { groupId: 9 }) });
    await ungroupTab(ctx);
    assert.deepEqual(calls, [["tabs.ungroup", 5]]);
    assert.deepEqual(left, [undefined]);
  });

  it("グループに入っていないタブでは何もしない", async () => {
    const calls = recordChrome();
    await assert.rejects(ungroupTab(context(calls, { target: tab(5, "https://a.test/") }).ctx), /tabNotInGroup/);
    await assert.rejects(ungroupTab(context(calls).ctx), /tabNotInGroup/);
    await assert.rejects(closeCurrentTabGroup(context(calls, { target: tab(5, "https://a.test/") }).ctx), /tabNotInGroup/);
    await assert.rejects(closeCurrentTabGroup(context(calls).ctx), /tabNotInGroup/);
    assert.deepEqual(calls, []);
  });

  it("closeCurrentTabGroup は同じグループのタブを閉じ、残るタブのうち最後に見ていたタブへ移る", async () => {
    const calls = recordChrome();
    const windowTabs = [tab(1, "https://a.test/", { groupId: 9 }), tab(2, "https://b.test/"), tab(3, "https://c.test/", { groupId: 9 }), tab(4, "https://d.test/")];
    const { ctx, left } = context(calls, { windowTabs, target: windowTabs[0] });
    await closeCurrentTabGroup(ctx);
    assert.deepEqual(calls, [["tabs.remove", [1, 3]]]);
    assert.deepEqual(left, [4]);
  });
});

describe("グループを選んで閉じる（closeTabGroupScope）", () => {
  const groups = [fakeGroup({ id: 9, title: "work" }), fakeGroup({ id: 8, title: "" })];
  const tabs = [tab(1, "https://a.test/", { groupId: 9, title: "Inbox" }), tab(2, "https://b.test/", { groupId: 8, title: "News" }), tab(3, "https://c.test/", { groupId: 9, title: "Docs" })];

  it("パレットのウィンドウのグループを、タブの数とタイトルを添えて出す", async () => {
    const calls = recordChrome({ "tabGroups.query": () => groups, "tabs.query": () => tabs });
    const scope = closeTabGroupScope(4);
    assert.equal(scope.keyword, "");
    assert.equal(scope.title, "closeTabGroupTitle");
    const items = await scope.search("");
    assert.deepEqual(calls, [["tabGroups.query", { windowId: 4 }], ["tabs.query", { windowId: 4 }]]);
    assert.deepEqual(
      items.map(({ kind, key, title, subtitle }) => ({ kind, key, title, subtitle })),
      [
        { kind: "tabGroup", key: "tabGroup:9", title: "work", subtitle: "tabGroupTabCount(2) · Inbox · Docs" },
        { kind: "tabGroup", key: "tabGroup:8", title: "unnamedTabGroup", subtitle: "tabGroupTabCount(1) · News" },
      ],
    );
  });

  it("選んだグループのタブを閉じる", async () => {
    recordChrome({ "tabGroups.query": () => groups, "tabs.query": () => tabs });
    const [work] = await closeTabGroupScope(4).search("work");
    const calls = recordChrome();
    const { ctx, left } = context(calls, { windowTabs: tabs, target: tabs[1] });
    await runItem(work).run(ctx);
    assert.deepEqual(calls, [["tabs.remove", [1, 3]]]);
    assert.deepEqual(left, [2]);
  });

  it("グループがなければ知らせ、絞り込んで合わないときは何も出さない", async () => {
    recordChrome({ "tabGroups.query": () => [], "tabs.query": () => [] });
    const [none] = await closeTabGroupScope(4).search("");
    assert.deepEqual([none.kind, none.key, none.title, none.subtitle], ["tabGroup", "tabGroup:none", "noTabGroups", ""]);
    recordChrome({ "tabGroups.query": () => groups, "tabs.query": () => tabs });
    assert.deepEqual(await closeTabGroupScope(4).search("zzz"), []);
  });
});

describe("グループをまとめて折りたたむ・展開する", () => {
  const groups = [fakeGroup({ id: 8, collapsed: false }), fakeGroup({ id: 9, collapsed: false }), fakeGroup({ id: 7, collapsed: true })];

  it("対象のタブのグループ以外を折りたたむ", async () => {
    const calls = recordChrome({ "tabGroups.query": () => groups });
    const { ctx, left } = context(calls, { target: tab(5, "https://a.test/", { groupId: 9 }) });
    await setTabGroupsCollapsed(true)(ctx);
    assert.deepEqual(calls, [["tabGroups.query", { windowId: 1 }], ["tabGroups.update", 8, { collapsed: true }]]);
    assert.deepEqual(left, [undefined]);
  });

  it("変えるグループがなければ、折りたたむか展開するかに合わせて知らせる", async () => {
    const calls = recordChrome({ "tabGroups.query": () => [] });
    await assert.rejects(setTabGroupsCollapsed(true)(context(calls).ctx), /noTabGroupsToCollapse/);
    await assert.rejects(setTabGroupsCollapsed(false)(context(calls).ctx), /noTabGroupsToExpand/);
  });
});

describe("ドメインでまとめる（groupTabsByDomain）", () => {
  it("同じ名前のグループがあればそこへ入れ、なければ作って名前を付ける", async () => {
    const calls = recordChrome({ "tabGroups.query": () => [fakeGroup({ id: 9, title: "b.test" })], "tabs.group": () => 7 });
    const windowTabs = [tab(1, "https://a.test/x"), tab(2, "https://a.test/y"), tab(3, "https://b.test/")];
    const { ctx, left } = context(calls, { windowTabs });
    await groupTabsByDomain(ctx);
    assert.deepEqual(calls, [
      ["tabGroups.query", { windowId: 1 }],
      ["tabs.group", { tabIds: [1, 2], createProperties: { windowId: 1 } }],
      ["tabGroups.update", 7, { title: "a.test" }],
      ["tabs.group", { tabIds: [3], groupId: 9 }],
    ]);
    assert.deepEqual(left, [undefined]);
  });

  it("作ったグループに名前を付け終えてからパレットを閉じる", async () => {
    const calls = recordChrome({ "tabGroups.query": () => [], "tabs.group": () => 7 });
    const { ctx, left } = context(calls, { windowTabs: [tab(1, "https://a.test/x"), tab(2, "https://a.test/y")] });
    await groupTabsByDomain(ctx);
    assert.deepEqual(calls.at(-1), ["tabGroups.update", 7, { title: "a.test" }]);
    assert.deepEqual(left, [undefined]);
  });

  it("まとめるタブがなければ知らせる", async () => {
    const calls = recordChrome({ "tabGroups.query": () => [] });
    await assert.rejects(groupTabsByDomain(context(calls, { windowTabs: [tab(1, "https://a.test/")] }).ctx), /noTabsToGroupByDomain/);
  });
});
