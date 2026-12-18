import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { NO_GROUP } from "../extension/tab-groups.ts";
import {
  countSavableTabs,
  deleteSpace,
  forgetSpace,
  forgetWindow,
  isOpenElsewhere,
  loadSpaces,
  matchSpaces,
  openSpace,
  removeSpace,
  saveSpace,
  saveSpaceRows,
  saveSpaceScope,
  snapshotSpace,
  spaceItems,
  spaceSubtitle,
  upsertSpace,
  withSpaceWindow,
  type Space,
} from "../extension/spaces.ts";
import { fakeContext, fakeGroup, fakeTab, recordChrome, recordLeave } from "./support/fakes.ts";
import { ofKind, runItem } from "./support/items.ts";
import { translator } from "./support/i18n.ts";

const ja = translator("ja");
const en = translator("en");
const tab = (id: number, extra: Partial<chrome.tabs.Tab> = {}) =>
  fakeTab({ id, index: id, windowId: 1, url: `https://${id}.test/`, title: `T${id}`, pinned: false, groupId: NO_GROUP, ...extra });
const space = (name: string, count = 1): Space => ({ name, tabs: Array.from({ length: count }, (_, i) => ({ url: `https://${name}${i}.test/`, title: `${name}${i}` })), groups: [] });

describe("snapshotSpace", () => {
  it("固定したタブと URL のないタブを除き、タブの並び順で保存する", () => {
    const tabs = [tab(3), tab(1, { pinned: true }), tab(2, { url: "", pendingUrl: "https://pending.test/", title: "" }), tab(4, { url: "", title: "" }), tab(0)];
    assert.deepEqual(snapshotSpace("仕事", tabs, []), {
      name: "仕事",
      tabs: [
        { url: "https://0.test/", title: "T0" },
        { url: "https://pending.test/", title: "https://pending.test/" },
        { url: "https://3.test/", title: "T3" },
      ],
      groups: [],
    });
  });

  it("グループはタブの並びで先に出てくる順に入れ、タブにはグループの番号を持たせる", () => {
    const groups = [fakeGroup({ id: 7, title: "B", color: "red", collapsed: true }), fakeGroup({ id: 8, title: "A", color: "blue", collapsed: false })];
    const tabs = [tab(0, { groupId: 8 }), tab(1, { groupId: 7 }), tab(2, { groupId: 8 }), tab(3)];
    const saved = snapshotSpace("s", tabs, groups);
    assert.deepEqual(saved.groups, [
      { title: "A", color: "blue", collapsed: false },
      { title: "B", color: "red", collapsed: true },
    ]);
    assert.deepEqual(
      saved.tabs.map((t) => t.group),
      [0, 1, 0, undefined],
    );
  });

  it("名前のないグループは空の名前にし、見つからないグループのタブはグループに入れない", () => {
    const groups = [fakeGroup({ id: 7, color: "grey", collapsed: false })];
    const saved = snapshotSpace("s", [tab(0, { groupId: 7 }), tab(1, { groupId: 9 })], groups);
    assert.deepEqual(saved.groups, [{ title: "", color: "grey", collapsed: false }]);
    assert.deepEqual(saved.tabs, [
      { url: "https://0.test/", title: "T0", group: 0 },
      { url: "https://1.test/", title: "T1" },
    ]);
  });
});

it("countSavableTabs は固定したタブと URL のないタブを数えない", () => {
  assert.equal(countSavableTabs([tab(0), tab(1, { pinned: true }), tab(2, { url: "", pendingUrl: "" }), tab(3, { url: "", pendingUrl: "https://p.test/" })]), 2);
});

describe("スペースの一覧の書き換え", () => {
  it("upsertSpace は同じ名前を同じ位置で置き換え、なければ末尾に足す", () => {
    const a = space("a");
    const b = space("b");
    const newA = space("a", 2);
    assert.deepEqual(upsertSpace([a, b], newA), [newA, b]);
    assert.deepEqual(upsertSpace([a], b), [a, b]);
  });

  it("removeSpace は名前の同じスペースだけを外す", () => {
    assert.deepEqual(removeSpace([space("a"), space("b")], "a"), [space("b")]);
  });
});

describe("スペースを開いているウィンドウの記録", () => {
  it("withSpaceWindow は、ほかのウィンドウで同じスペースを開いていた記録と、このウィンドウの前の記録を置き換える", () => {
    assert.deepEqual(withSpaceWindow({ 1: "a", 2: "b", 3: "c" }, 2, "a"), { 2: "a", 3: "c" });
    assert.deepEqual(withSpaceWindow({}, 5, "a"), { 5: "a" });
  });

  it("forgetSpace と forgetWindow は、そのスペースとウィンドウの記録だけを外す", () => {
    assert.deepEqual(forgetSpace({ 1: "a", 2: "b" }, "a"), { 2: "b" });
    assert.deepEqual(forgetWindow({ 1: "a", 2: "b" }, 2), { 1: "a" });
  });

  it("isOpenElsewhere は、今のウィンドウ以外の開いているウィンドウだけを数える", () => {
    const windows = { 1: "a", 2: "b", 9: "c" };
    assert.equal(isOpenElsewhere(windows, "b", 1, [1, 2]), true);
    assert.equal(isOpenElsewhere(windows, "a", 1, [1, 2]), false);
    assert.equal(isOpenElsewhere(windows, "c", 1, [1, 2]), false);
    assert.equal(isOpenElsewhere(windows, "z", 1, [1, 2]), false);
  });
});

describe("スペースの候補", () => {
  it("副題はタブの数と、先頭の 3 つのタブのタイトル。4 つ以上あれば続きがあることを示す", () => {
    assert.equal(spaceSubtitle(space("x", 3), ja), "3 タブ · x0, x1, x2");
    assert.equal(spaceSubtitle(space("x", 4), en), "4 tabs · x0, x1, x2 …");
    assert.equal(spaceSubtitle(space("x", 0), ja), "0 タブ");
  });

  it("matchSpaces は入力が空なら保存した順にすべて返し、入力があれば当たるものを当たり方の強い順に返す", () => {
    const spaces = [space("旅行の計画"), space("仕事"), space("仕事メモ"), space("趣味")];
    assert.deepEqual(matchSpaces(" ", spaces), spaces);
    assert.deepEqual(
      matchSpaces("仕事", spaces).map((s) => s.name),
      ["仕事", "仕事メモ"],
    );
    assert.deepEqual(
      matchSpaces("仕事", [space("仕事メモ"), space("趣味"), space("仕事")]).map((s) => s.name),
      ["仕事", "仕事メモ"],
    );
    // 文字が順に含まれていれば、続いていなくても当たる
    assert.deepEqual(
      matchSpaces("rsch", [space("Research"), space("Reading")]).map((s) => s.name),
      ["Research"],
    );
    assert.deepEqual(
      matchSpaces("しごと", [space("work"), space("Work log")]).map((s) => s.name),
      [],
    );
    // 同じくらい当たるものは保存した順のまま
    assert.deepEqual(
      matchSpaces("wo", [space("work c"), space("work b"), space("work a"), space("work d")]).map((s) => s.name),
      ["work c", "work b", "work a", "work d"],
    );
  });

  it("spaceItems はスペースの行にする", () => {
    const [item] = spaceItems("", [space("仕事", 2)], ja);
    const row = ofKind(item, "space");
    assert.equal(row.key, "space:仕事");
    assert.equal(row.title, "仕事");
    assert.equal(row.subtitle, "2 タブ · 仕事0, 仕事1");
    assert.equal(row.space.name, "仕事");
  });
});

describe("saveSpaceRows", () => {
  const spaces = [space("仕事", 2), space("趣味")];

  it("新しい名前なら、その名前で保存する行を先に出し、当たる既存のスペースに上書きする行を続ける", () => {
    assert.deepEqual(saveSpaceRows(" 仕 ", spaces, 5, ja), [
      { key: "spaceSave:new", title: "「仕」として保存", subtitle: "5 タブ", name: "仕" },
      { key: "spaceSave:仕事", title: "「仕事」に上書き保存", subtitle: "2 タブ · 仕事0, 仕事1", name: "仕事" },
    ]);
  });

  it("同じ名前のスペースがあれば、新しく保存する行は出さない", () => {
    assert.deepEqual(
      saveSpaceRows("仕事", spaces, 5, ja).map((row) => row.key),
      ["spaceSave:仕事"],
    );
  });

  it("名前が空なら、すべての既存のスペースを上書きする行だけを出す", () => {
    assert.deepEqual(
      saveSpaceRows("", spaces, 5, ja).map((row) => row.key),
      ["spaceSave:仕事", "spaceSave:趣味"],
    );
    assert.deepEqual(saveSpaceRows("", [], 5, ja), []);
  });
});

describe("Chrome とのやり取り", () => {
  it("loadSpaces は保存したスペースを読み、なければ空にする", async () => {
    recordChrome({ "storage.local.get": () => ({ spaces: [space("a")] }) });
    assert.deepEqual(await loadSpaces(), [space("a")]);
    const calls = recordChrome({ "storage.local.get": () => ({}) });
    assert.deepEqual(await loadSpaces(), []);
    assert.deepEqual(calls, [["storage.local.get", "spaces"]]);
  });

  it("deleteSpace は background.ts に消すよう頼み、失敗を返されたらエラーにする", async () => {
    const calls = recordChrome({ "runtime.sendMessage": () => ({ ok: true }) });
    await deleteSpace("a");
    assert.deepEqual(calls, [["runtime.sendMessage", { type: "delete-space", name: "a" }]]);
    recordChrome({ "runtime.sendMessage": () => ({ error: "Error: quota" }) });
    await assert.rejects(deleteSpace("a"), { message: "Error: quota" });
    recordChrome({ "runtime.sendMessage": () => undefined });
    await deleteSpace("a");
  });

  it("saveSpace は今のウィンドウのグループを読んで保存を頼み、パレットを閉じる", async () => {
    const group = fakeGroup({ id: 5, title: "G", color: "blue", collapsed: false });
    const calls = recordChrome({ "tabGroups.query": () => [group] });
    const { left, leave } = recordLeave(calls);
    const ctx = fakeContext({ self: { id: 100, windowId: 1 }, windowTabs: [tab(1, { groupId: 5 }), tab(2, { pinned: true })], leave });
    await saveSpace(ctx, "仕事");
    assert.deepEqual(calls, [
      ["tabGroups.query", { windowId: 1 }],
      [
        "runtime.sendMessage",
        {
          type: "save-space",
          space: { name: "仕事", tabs: [{ url: "https://1.test/", title: "T1", group: 0 }], groups: [{ title: "G", color: "blue", collapsed: false }] },
          windowId: 1,
        },
      ],
    ]);
    assert.deepEqual(left, [undefined]);
  });

  it("saveSpace は保存するタブがなければ、頼まずにエラーにする", async () => {
    const calls = recordChrome({ "tabGroups.query": () => [] });
    const { left, leave } = recordLeave(calls);
    const ctx = fakeContext({ self: { id: 100, windowId: 1 }, windowTabs: [tab(2, { pinned: true })], leave });
    await assert.rejects(saveSpace(ctx, "仕事"), { message: "spaceNoTabs" });
    assert.deepEqual(calls, [["tabGroups.query", { windowId: 1 }]]);
    assert.deepEqual(left, []);
  });

  const saved: Space = {
    name: "仕事",
    tabs: [
      { url: "https://a.test/", title: "A", group: 0 },
      { url: "https://b.test/", title: "B" },
      { url: "https://c.test/", title: "C", group: 0 },
    ],
    groups: [
      { title: "G", color: "green", collapsed: true },
      { title: "Empty", color: "red", collapsed: false },
    ],
  };
  let nextId = 200;
  const responses = (spaceWindows: Record<string, string> = {}) => ({
    "storage.session.get": () => ({ spaceWindows }),
    "windows.getAll": () => [{ id: 1 }, { id: 2 }, {}],
    "tabs.create": () => ({ id: nextId++ }),
    "tabs.group": () => 77,
  });

  it("openSpace はタブを順に開いてグループを戻し、固定していないタブを閉じてから、最初のタブへ移ってパレットを閉じる", async () => {
    nextId = 200;
    const calls = recordChrome(responses({ 1: "仕事", 2: "趣味" }));
    const { left, leave } = recordLeave(calls);
    const ctx = fakeContext({ self: { id: 100, windowId: 1 }, windowTabs: [tab(1, { pinned: true }), tab(2), tab(3)], leave });
    await openSpace(ctx, saved);
    assert.deepEqual(calls, [
      ["storage.session.get", "spaceWindows"],
      ["windows.getAll"],
      ["tabs.create", { windowId: 1, url: "https://a.test/", active: false }],
      ["tabs.create", { windowId: 1, url: "https://b.test/", active: false }],
      ["tabs.create", { windowId: 1, url: "https://c.test/", active: false }],
      ["tabs.group", { tabIds: [200, 202], createProperties: { windowId: 1 } }],
      ["tabGroups.update", 77, { title: "G", color: "green", collapsed: true }],
      ["runtime.sendMessage", { type: "open-space", name: "仕事", windowId: 1 }],
      ["tabs.remove", [2, 3]],
    ]);
    assert.deepEqual(left, [200]);
    // 最初に読む 2 つのほかは、1 つずつ終わるのを待って呼ぶ
    assert.deepEqual(calls.overlapped(), ["windows.getAll"]);
  });

  it("openSpace は重ねたページのタブ（パレットのタブ）も入れ替えるときは、ほかのタブを閉じたあとに閉じる", async () => {
    nextId = 200;
    const calls = recordChrome(responses());
    const { left, leave } = recordLeave(calls);
    const ctx = fakeContext({ self: { id: 3, windowId: 1 }, windowTabs: [tab(3), tab(2)], leave });
    await openSpace(ctx, { name: "x", tabs: [{ url: "https://a.test/", title: "A" }], groups: [] });
    assert.deepEqual(calls.slice(-2), [
      ["tabs.remove", [2]],
      ["tabs.remove", 3],
    ]);
    assert.deepEqual(left, []);
    assert.equal(calls.pending(), 0);
  });

  it("openSpace は閉じるタブがなければ閉じず、作ったタブの ID がなければ戻る先を渡さない", async () => {
    const calls = recordChrome({ ...responses(), "tabs.create": () => ({}) });
    const { left, leave } = recordLeave(calls);
    const ctx = fakeContext({ self: { id: 100, windowId: 1 }, windowTabs: [tab(1, { pinned: true })], leave });
    await openSpace(ctx, saved);
    assert.equal(
      calls.some(([name]) => name === "tabs.remove" || name === "tabs.group"),
      false,
    );
    assert.deepEqual(left, [undefined]);
  });

  it("openSpace は同じスペースをほかのウィンドウで開いていれば、何もせずにエラーにする", async () => {
    const calls = recordChrome(responses({ 2: "仕事" }));
    const { left, leave } = recordLeave(calls);
    const ctx = fakeContext({ self: { id: 100, windowId: 1 }, windowTabs: [tab(2)], leave });
    await assert.rejects(openSpace(ctx, saved), { message: "spaceOpenElsewhere(仕事)" });
    assert.deepEqual(calls, [["storage.session.get", "spaceWindows"], ["windows.getAll"]]);
    assert.deepEqual(left, []);
  });

  it("openSpace は記録がなければ、どこでも開いていないとみなす", async () => {
    const calls = recordChrome({ ...responses(), "storage.session.get": () => ({}) });
    const { leave } = recordLeave(calls);
    await openSpace(fakeContext({ self: { id: 100, windowId: 1 }, windowTabs: [], leave }), saved);
    assert.equal(calls.filter(([name]) => name === "tabs.create").length, 3);
  });
});

describe("saveSpaceScope", () => {
  const windowTabs = [tab(1), tab(2), tab(3, { pinned: true })];

  it("入力した名前で保存する行と、既存のスペースに上書きする行を出す。選ぶとその名前で保存する", async () => {
    const calls = recordChrome({ "storage.local.get": () => ({ spaces: [space("仕事")] }), "tabGroups.query": () => [] });
    const { left, leave } = recordLeave(calls);
    const ctx = fakeContext({ self: { id: 100, windowId: 1 }, windowTabs, leave });
    const scope = saveSpaceScope(ctx);
    assert.equal(scope.keyword, "");
    assert.equal(scope.title, "spaceSaveTitle");
    const items = await scope.search("仕");
    assert.deepEqual(
      items.map((item) => [item.kind, item.key, item.title, item.subtitle]),
      [
        ["spaceSave", "spaceSave:new", "spaceSaveAs(仕)", "spaceTabCount(2)"],
        ["spaceSave", "spaceSave:仕事", "spaceOverwrite(仕事)", "spaceTabCount(1) · 仕事0"],
      ],
    );
    await runItem(items[1]).run(ctx);
    assert.deepEqual(calls.at(-1), [
      "runtime.sendMessage",
      { type: "save-space", space: { name: "仕事", tabs: [{ url: "https://1.test/", title: "T1" }, { url: "https://2.test/", title: "T2" }], groups: [] }, windowId: 1 },
    ]);
    assert.deepEqual(left, [undefined]);
  });

  it("名前もスペースもなければ、名前を入れるよう案内する行を出す。選んでも何もしない", async () => {
    const calls = recordChrome({ "storage.local.get": () => ({}) });
    const ctx = fakeContext({ self: { id: 100, windowId: 1 }, windowTabs });
    const items = await saveSpaceScope(ctx).search("");
    assert.deepEqual(
      items.map((item) => [item.kind, item.key, item.title, item.subtitle]),
      [["spaceSave", "spaceSave:empty", "spaceNameHint", "spaceTabCount(2)"]],
    );
    await runItem(items[0]).run(ctx);
    assert.deepEqual(calls, [["storage.local.get", "spaces"]]);
  });
});
