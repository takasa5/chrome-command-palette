import assert from "node:assert/strict";
import { describe, it } from "vitest";
import type { SpaceWindow } from "../extension/spaces.ts";
import { planMoves, planSync, reusableGroups, syncSpace, type WindowState } from "../extension/sync-space.ts";
import { NO_GROUP } from "../extension/tab-groups.ts";
import { fakeContext, fakeGroup, fakeTab, recordChrome, recordLeave } from "./support/fakes.ts";

const urlOf = (name: string) => `https://${name}.test/`;
const nameOf = (url: string) => new URL(url).hostname.replace(".test", "");
const tab = (id: number, name: string, extra: Partial<chrome.tabs.Tab> = {}) => fakeTab({ id, url: urlOf(name), title: name, pinned: false, groupId: NO_GROUP, ...extra });
// 前に揃えたときのタブを "1:a 2:b"、今のタブを "1:a 3:c" のように書く。
const parse = (text: string) =>
  text
    .split(" ")
    .filter(Boolean)
    .map((part) => part.split(":"))
    .map(([id, name]) => ({ id: Number(id), name }));
const win = (windowId: number, links: string, tabs: string, groupIds: Record<number, number> = {}): WindowState => ({
  windowId,
  links: parse(links).map(({ id, name }) => ({ id, url: urlOf(name) })),
  tabs: parse(tabs).map(({ id, name }) => tab(id, name, { windowId, groupId: groupIds[id] ?? NO_GROUP })),
});
// 揃えたあとのタブ。新しく開くタブは "+c"、移すタブは "1>c"、そのままのタブは "1:a"。
const summary = ({ windows, space }: ReturnType<typeof planSync>) => ({
  space: space.tabs.map(({ url }) => nameOf(url)).join(" "),
  windows: windows.map(({ tabs, close }) => [tabs.map(({ id, url, navigate }) => (id === undefined ? "+" : `${id}${navigate ? ">" : ":"}`) + nameOf(url)).join(" "), close.join(" ")]),
});
const plan = (...windows: WindowState[]) => summary(planSync("s", windows, []));

describe("planSync のタブ", () => {
  it("どちらかで開いたタブは両方に開き、どちらかで閉じたタブは両方で閉じる", () => {
    assert.deepEqual(plan(win(1, "1:a 2:b 3:c", "1:a 2:b 4:d"), win(2, "11:a 12:b 13:c", "11:a 12:b 13:c 15:e")), {
      space: "a b d e",
      windows: [
        ["1:a 2:b 4:d +e", ""],
        ["11:a 12:b +d 15:e", "13"],
      ],
    });
  });

  it("片方だけ別のページへ移っていたら、もう片方も移す", () => {
    assert.deepEqual(plan(win(1, "1:a 2:b", "1:a 2:b"), win(2, "11:a 12:b", "11:x 12:b")), { space: "x b", windows: [["1>x 2:b", ""], ["11:x 12:b", ""]] });
  });

  it("別々のページへ移っていたら、それぞれのまま残し、スペースには今のウィンドウのものを保存する。次に揃えるときも上書きしない", () => {
    const result = planSync("s", [win(1, "1:a", "1:x"), win(2, "11:a", "11:y"), win(3, "", "")], []);
    assert.deepEqual(summary(result), { space: "x", windows: [["1:x", ""], ["11:y", ""], ["+x", ""]] });
    assert.deepEqual(
      result.windows.map(({ tabs }) => tabs.map(({ agreed }) => nameOf(agreed))),
      [["a"], ["a"], ["a"]],
    );
  });

  it("同じページへ移っていたら、読み込み直さない", () => {
    const result = planSync("s", [win(1, "1:a", "1:x"), win(2, "11:a", "11:x")], []);
    assert.deepEqual(summary(result), { space: "x", windows: [["1:x", ""], ["11:x", ""]] });
    assert.equal(result.windows[0].tabs[0].agreed, urlOf("x"));
  });

  it("片方で閉じても、もう片方で別のページへ移っていたら、そのページを残す", () => {
    assert.deepEqual(plan(win(1, "1:a 2:b", "2:b"), win(2, "11:a 12:b", "11:x 12:b"), win(3, "21:a 22:b", "21:a 22:b")), {
      space: "x b",
      windows: [["+x 2:b", ""], ["11:x 12:b", ""], ["21>x 22:b", ""]],
    });
  });

  it("両方で同じページを開いていたら、1 つのタブとみなす。同じウィンドウの同じページは別のタブのまま", () => {
    assert.deepEqual(plan(win(1, "", "1:a 2:a"), win(2, "", "11:a")), { space: "a a", windows: [["1:a 2:a", ""], ["11:a +a", ""]] });
  });

  it("閉じてから同じページを開き直したタブは、閉じたとみなさない", () => {
    assert.deepEqual(plan(win(1, "1:a 2:b", "1:a 5:b"), win(2, "11:a 12:b", "11:a 12:b")), { space: "a b", windows: [["1:a 5:b", ""], ["11:a 12:b", ""]] });
  });

  it("同じ URL のタブがいくつあっても、閉じた数だけ閉じる", () => {
    assert.deepEqual(plan(win(1, "1:a 2:a", "1:a"), win(2, "11:a 12:a", "11:a 12:a")), { space: "a", windows: [["1:a", ""], ["11:a", "12"]] });
  });

  it("移ったあとに保存し、ほかのウィンドウがそれを開いたときも、同じタブとみなす。前に揃えたページのままのウィンドウは移す", () => {
    assert.deepEqual(plan(win(1, "1:a", "1:x"), win(2, "11:x", "11:x"), win(3, "21:a", "21:a")), { space: "x", windows: [["1:x", ""], ["11:x", ""], ["21>x", ""]] });
  });

  it("まとめたタブは、どちらの記録でも、閉じたウィンドウがあれば閉じる", () => {
    assert.deepEqual(plan(win(1, "", "1:a"), win(2, "11:b 12:a", "11:b 12:a"), win(3, "21:b 22:a", "21:b")), { space: "b", windows: [["+b", "1"], ["11:b", "12"], ["21:b", ""]] });
  });

  it("並びは今のウィンドウに合わせ、ほかのウィンドウだけのタブは、そのウィンドウで 1 つ前にあるタブの後ろに入れる", () => {
    assert.deepEqual(plan(win(1, "1:a 2:b", "2:b 1:a"), win(2, "11:a 12:b", "13:p 11:a 14:q 15:r 12:b")).space, "p b a q r");
  });
});

describe("planSync のグループ", () => {
  const group = (id: number, windowId: number, title: string, color: "blue" | "red" = "blue") => fakeGroup({ id, windowId, title, color, collapsed: false });

  it("名前と色が同じグループはまとめ、間に入ったタブはグループの後ろへ送る", () => {
    const result = planSync(
      "s",
      [win(1, "1:a 2:b", "1:a 2:b", { 1: 7, 2: 7 }), win(2, "11:a 12:b", "11:a 13:c 12:b 14:d 15:e", { 11: 8, 12: 8, 14: 8, 15: 9 })],
      [group(7, 1, "G"), group(8, 2, "G"), group(9, 2, "G", "red")],
    );
    assert.deepEqual(result.space.groups, [
      { title: "G", color: "blue", collapsed: false },
      { title: "G", color: "red", collapsed: false },
    ]);
    assert.deepEqual(
      result.windows.map(({ tabs }) => tabs.map(({ url, group }) => [nameOf(url), group])),
      Array(2).fill([
        ["a", 0],
        ["b", 0],
        ["d", 0],
        ["c", undefined],
        ["e", 1],
      ]),
    );
  });

  it("今のウィンドウにある、名前と色が同じ 2 つのグループはまとめない", () => {
    const result = planSync("s", [win(1, "5:z", "5:z 1:a 2:b", { 1: 7, 2: 6 }), win(2, "15:z", "13:c 15:z 14:e", { 13: 8, 14: 9 })], [group(8, 2, "G"), group(9, 2, "H"), group(7, 1, "G"), group(6, 1, "G")]);
    assert.deepEqual(
      result.space.tabs.map(({ url, group }) => [nameOf(url), group]),
      [
        ["c", 0],
        ["a", 0],
        ["z", undefined],
        ["b", 1],
        ["e", 2],
      ],
    );
  });
});

describe("planMoves", () => {
  it("すでに並んでいれば動かさない。並べるもの以外は数えるが動かさない", () => {
    assert.deepEqual(planMoves([9, 1, 8, 2], [1, 2]), []);
    assert.deepEqual(planMoves([9, 1, 8, 2, 3], [3, 1, 2]), [{ id: 3, index: 1 }]);
    assert.deepEqual(planMoves([3, 2, 1], [1, 2, 3]), [
      { id: 1, index: 0 },
      { id: 2, index: 1 },
    ]);
    assert.deepEqual(planMoves([2, 1, 4, 3], [1, 2, 3, 4]), [
      { id: 1, index: 0 },
      { id: 3, index: 2 },
    ]);
  });
});

it("reusableGroups は、揃えたあとのグループごとに、最初のタブがいる今のグループを使う", () => {
  const tabs = [
    { groupId: NO_GROUP, group: 0 },
    { groupId: 5, group: undefined },
    { groupId: 5, group: 0 },
    { groupId: 6, group: 0 },
    { groupId: 5, group: 1 },
    { groupId: 7, group: 1 },
  ];
  assert.deepEqual([...reusableGroups(tabs)], [
    [0, 5],
    [1, 7],
  ]);
});

// タブとグループを持つ、小さなブラウザ。呼ばれた API のとおりにタブを動かす。
function fakeBrowser(tabs: ReturnType<typeof tab>[], groups: chrome.tabGroups.TabGroup[], spaceWindows?: Record<string, SpaceWindow>, responses: Record<string, (...args: never[]) => unknown> = {}) {
  let nextId = 100;
  const find = (id: number) => tabs.find((other) => other.id === id)!;
  const inWindow = (windowId?: number) => tabs.filter((other) => windowId === undefined || other.windowId === windowId).map((other) => ({ ...other, index: tabs.filter(({ windowId }) => windowId === other.windowId).indexOf(other) }));
  const calls = recordChrome({
    "storage.session.get": () => ({ spaceWindows }),
    // 並び順は index で決まり、返ってくる順には頼らない。
    "tabs.query": ({ windowId }: { windowId?: number }) => inWindow(windowId).reverse(),
    "tabGroups.query": () => groups,
    "tabs.create": ({ windowId, url }: { windowId: number; url: string }) => {
      const created = tab(nextId++, nameOf(url), { windowId });
      tabs.push(created);
      return created;
    },
    "tabs.remove": (ids: number | number[]) => {
      for (const id of [ids].flat()) tabs.splice(tabs.indexOf(find(id)), 1);
    },
    "tabs.move": (id: number, { index }: { index: number }) => {
      const moved = find(id);
      tabs.splice(tabs.indexOf(moved), 1);
      const others = tabs.filter(({ windowId }) => windowId === moved.windowId);
      tabs.splice(index < others.length ? tabs.indexOf(others[index]) : tabs.length, 0, moved);
    },
    "tabs.group": ({ tabIds, groupId = nextId++ }: { tabIds: number[]; groupId?: number }) => {
      for (const id of tabIds) find(id).groupId = groupId;
      return groupId;
    },
    "tabs.ungroup": (ids: number[]) => {
      for (const id of ids) find(id).groupId = NO_GROUP;
    },
    ...responses,
  });
  return calls;
}
const record = (text: string): SpaceWindow => ({ name: "s", tabs: parse(text).map(({ id, name }) => ({ id, url: urlOf(name) })) });
const changes = (calls: [string, ...unknown[]][]) => calls.filter(([name]) => !name.endsWith("query") && name !== "storage.session.get");

describe("syncSpace", () => {
  const palette = (id: number, windowId: number) => tab(id, "palette", { windowId });
  const context = (self: Partial<chrome.tabs.Tab>, leave: (id?: number | null) => Promise<void>, target: Partial<chrome.tabs.Tab> | null = null) =>
    fakeContext({ self, target, leave, isPalette: (other) => other.url === urlOf("palette") });

  it("ほかのウィンドウを揃え、保存を頼んでから、パレットを閉じる。パレットと固定したタブ、別のスペースのウィンドウ、閉じたウィンドウには触らない", async () => {
    const calls = fakeBrowser(
      [tab(1, "a", { windowId: 1, groupId: 7 }), tab(2, "b", { windowId: 1, groupId: 7 }), palette(50, 1), tab(10, "pin", { windowId: 2, pinned: true }), palette(51, 2), tab(12, "x", { windowId: 2 }), tab(11, "a", { windowId: 2, groupId: 8 }), tab(13, "c", { windowId: 2 }), tab(30, "z", { windowId: 3 })],
      [fakeGroup({ id: 7, windowId: 1, title: "G", color: "blue", collapsed: true }), fakeGroup({ id: 8, windowId: 2, title: "Old", color: "red", collapsed: false })],
      { 1: record("1:a 2:b"), 2: record("11:a 12:b 13:c"), 3: { name: "other", tabs: [] }, 9: record("90:a") },
    );
    calls.length = 0;
    const { left, leave } = recordLeave(calls);
    await syncSpace(context(palette(50, 1), leave));
    const saved = {
      name: "s",
      tabs: [
        { url: urlOf("a"), title: "a", group: 0 },
        { url: urlOf("x"), title: "x", group: 0 },
        { url: urlOf("c"), title: "c" },
      ],
      groups: [{ title: "G", color: "blue", collapsed: true }],
    };
    assert.deepEqual(changes(calls), [
      ["tabs.update", 2, { url: urlOf("x") }],
      ["tabs.create", { windowId: 1, url: urlOf("c"), active: false }],
      ["tabGroups.update", 7, { title: "G", color: "blue" }],
      ["tabs.move", 11, { index: 2 }],
      ["tabs.group", { tabIds: [12], groupId: 8 }],
      ["tabGroups.update", 8, { title: "G", color: "blue" }],
      [
        "runtime.sendMessage",
        {
          type: "sync-space",
          space: saved,
          windows: {
            1: { name: "s", tabs: [{ id: 1, url: urlOf("a") }, { id: 2, url: urlOf("x") }, { id: 100, url: urlOf("c") }] },
            2: { name: "s", tabs: [{ id: 11, url: urlOf("a") }, { id: 12, url: urlOf("x") }, { id: 13, url: urlOf("c") }] },
          },
        },
      ],
    ]);
    assert.deepEqual(left, [undefined]);
    // 最初に読む 3 つのほかは、1 つずつ終わるのを待って呼ぶ
    assert.deepEqual(calls.overlapped(), ["tabs.query", "tabGroups.query"]);
  });

  it("ほかのウィンドウで違うグループにいるタブは外し、ないグループは作る", async () => {
    const calls = fakeBrowser(
      [tab(1, "a", { windowId: 1 }), tab(2, "b", { windowId: 1, groupId: 7 }), tab(3, "c", { windowId: 1, groupId: 7 }), palette(50, 1), tab(11, "a", { windowId: 2, groupId: 8 }), tab(12, "b", { windowId: 2 }), tab(13, "c", { windowId: 2 })],
      [fakeGroup({ id: 7, windowId: 1, title: "G", color: "blue", collapsed: true }), fakeGroup({ id: 8, windowId: 2, title: "Old", color: "red", collapsed: false })],
      { 1: record("1:a 2:b 3:c"), 2: record("11:a 12:b 13:c") },
    );
    const { leave } = recordLeave(calls);
    await syncSpace(context(palette(50, 1), leave));
    assert.deepEqual(calls.overlapped(), ["tabs.query", "tabGroups.query"]);
    assert.deepEqual(changes(calls).slice(0, -1), [
      ["tabGroups.update", 7, { title: "G", color: "blue" }],
      ["tabs.ungroup", [11]],
      ["tabs.group", { tabIds: [12, 13], createProperties: { windowId: 2 } }],
      ["tabGroups.update", 100, { title: "G", color: "blue", collapsed: true }],
    ]);
  });

  it("ほかのウィンドウで 2 つに分かれているグループは、先にあるほうへまとめる", async () => {
    const calls = fakeBrowser(
      [tab(1, "a", { windowId: 1, groupId: 7 }), tab(2, "b", { windowId: 1, groupId: 7 }), palette(50, 1), tab(11, "a", { windowId: 2, groupId: 8 }), tab(12, "b", { windowId: 2, groupId: 9 })],
      [fakeGroup({ id: 7, windowId: 1, title: "G", color: "blue", collapsed: false }), fakeGroup({ id: 8, windowId: 2, title: "H", color: "red", collapsed: false }), fakeGroup({ id: 9, windowId: 2, title: "I", color: "red", collapsed: false })],
      { 1: record("1:a 2:b"), 2: record("11:a 12:b") },
    );
    const { leave } = recordLeave(calls);
    await syncSpace(context(palette(50, 1), leave));
    assert.deepEqual(changes(calls).slice(1, -1), [
      ["tabs.ungroup", [12]],
      ["tabs.group", { tabIds: [12], groupId: 8 }],
      ["tabGroups.update", 8, { title: "G", color: "blue" }],
    ]);
  });

  it("作ったタブの ID がなければ、そのタブを除いて続ける", async () => {
    const calls = fakeBrowser(
      [tab(1, "a", { windowId: 1, groupId: 7 }), palette(50, 1), palette(51, 2)],
      [fakeGroup({ id: 7, windowId: 1, title: "G", color: "blue", collapsed: false })],
      { 1: record(""), 2: record("") },
      { "tabs.create": () => ({}) },
    );
    const { leave } = recordLeave(calls);
    await syncSpace(context(palette(50, 1), leave));
    assert.deepEqual(changes(calls).map(([name]) => name), ["tabGroups.update", "tabs.create", "runtime.sendMessage"]);
  });

  it("戻る先のタブを閉じたら、戻る先を渡さずに閉じる。開いたままなら、そのタブへ戻る", async () => {
    const tabs = () => [tab(1, "a", { windowId: 1 }), tab(2, "b", { windowId: 1 }), palette(50, 1), tab(11, "a", { windowId: 2 })];
    const windows = { 1: record("1:a 2:b"), 2: record("11:a 12:b") };
    for (const [target, expected] of [[2, null], [1, undefined]] as const) {
      const calls = fakeBrowser(tabs(), [], windows);
      const { left, leave } = recordLeave(calls);
      await syncSpace(context(palette(50, 1), leave, { id: target }));
      assert.deepEqual(changes(calls)[0], ["tabs.remove", [2]]);
      assert.deepEqual(left, [expected]);
      assert.deepEqual(calls.overlapped(), ["tabs.query", "tabGroups.query"]);
    }
  });

  it("重ねたページのタブを閉じるときは、保存を頼んだあとに閉じる", async () => {
    const calls = fakeBrowser([tab(1, "a", { windowId: 1 }), tab(2, "b", { windowId: 1 }), tab(11, "a", { windowId: 2 })], [], { 1: record("1:a 2:b"), 2: record("11:a 12:b") });
    const { left, leave } = recordLeave(calls);
    await syncSpace(context({ id: 2, windowId: 1 }, leave));
    assert.deepEqual(changes(calls).map(([name]) => name), ["runtime.sendMessage", "tabs.remove"]);
    assert.deepEqual(calls.at(-1), ["tabs.remove", 2]);
    assert.deepEqual(left, []);
    assert.equal(calls.pending(), 0);
  });

  it("重ねたページのタブを別のページへ移すときは、保存を頼んだあとに移す", async () => {
    const calls = fakeBrowser([tab(1, "a", { windowId: 1 }), tab(11, "x", { windowId: 2 })], [], { 1: record("1:a"), 2: record("11:a") });
    const { left, leave } = recordLeave(calls);
    await syncSpace(context({ id: 1, windowId: 1 }, leave));
    assert.deepEqual(changes(calls).map(([name]) => name), ["runtime.sendMessage", "tabs.update"]);
    assert.deepEqual(calls.at(-1), ["tabs.update", 1, { url: urlOf("x") }]);
    assert.deepEqual(left, []);
    assert.equal(calls.pending(), 0);
  });

  it("重ねたページのタブがそのまま残るなら、ページは残してパレットだけを閉じる", async () => {
    const calls = fakeBrowser([tab(2, "b", { windowId: 1 }), tab(1, "a", { windowId: 1 }), tab(12, "x", { windowId: 2 }), tab(11, "a", { windowId: 2 })], [], { 1: record("2:b 1:a"), 2: record("12:b 11:a") });
    const { left, leave } = recordLeave(calls);
    await syncSpace(context({ id: 1, windowId: 1 }, leave));
    assert.deepEqual(changes(calls).map(([name]) => name), ["tabs.update", "runtime.sendMessage"]);
    assert.deepEqual(left, [undefined]);
  });

  it("このウィンドウでスペースを開いていなければ、何もせずにエラーにする", async () => {
    for (const windows of [undefined, { 2: record("11:a") }]) {
      const calls = fakeBrowser([tab(1, "a", { windowId: 1 }), tab(11, "a", { windowId: 2 })], [], windows);
      const { left, leave } = recordLeave(calls);
      await assert.rejects(syncSpace(context(palette(50, 1), leave)), { message: "spaceNotOpen" });
      assert.deepEqual(changes(calls), []);
      assert.deepEqual(left, []);
    }
  });

  it("揃えるとタブがなくなるなら、何も閉じずにエラーにする", async () => {
    const calls = fakeBrowser([palette(50, 1), tab(11, "a", { windowId: 2 })], [], { 1: record("1:a"), 2: record("11:a") });
    const { leave } = recordLeave(calls);
    await assert.rejects(syncSpace(context(palette(50, 1), leave)), { message: "spaceNoTabs" });
    assert.deepEqual(changes(calls), []);
  });
});
