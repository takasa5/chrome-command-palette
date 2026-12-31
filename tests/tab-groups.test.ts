import assert from "node:assert/strict";
import { test } from "vitest";
import { fakeGroup, fakeTab } from "./support/fakes.ts";
import { NO_GROUP, focusAfterClosing, groupDomain, groupTabIds, groupsToSetCollapsed, listTabGroups, planDomainGroups } from "../extension/tab-groups.ts";

let nextIndex = 0;
const tab = (id: number, url: string, extra: Partial<chrome.tabs.Tab> = {}) => fakeTab({ id, url, index: nextIndex++, pinned: false, groupId: NO_GROUP, ...extra });

test("groupDomain は http と https のホスト名から www. を外して返す", () => {
  assert.equal(groupDomain("https://www.example.com/a?b#c"), "example.com");
  assert.equal(groupDomain("http://docs.example.com:8080/"), "docs.example.com");
  assert.equal(groupDomain("chrome://settings"), null);
  assert.equal(groupDomain("file:///home/user/a.txt"), null);
  assert.equal(groupDomain("not a url"), null);
  assert.equal(groupDomain(undefined), null);
});

test("groupDomain はスキームの名前と www. を前方一致で見る", () => {
  assert.equal(groupDomain("xhttps://a.example/"), null);
  assert.equal(groupDomain("https://awww.example.com/"), "awww.example.com");
});

test("2 つ以上あるドメインのタブを、最初に出てくる順にまとめる", () => {
  const tabs = [
    tab(1, "https://b.example/1"),
    tab(2, "https://a.example/1"),
    tab(3, "https://c.example/"),
    tab(4, "https://www.a.example/2"),
    tab(5, "https://b.example/2"),
  ];
  assert.deepEqual(planDomainGroups(tabs), [
    { title: "b.example", tabIds: [1, 5] },
    { title: "a.example", tabIds: [2, 4] },
  ]);
});

test("タブの並びは index で決め、渡した配列の順には頼らない", () => {
  const tabs = [tab(1, "https://a.example/", { index: 9 }), tab(2, "https://b.example/", { index: 1 }), tab(3, "https://a.example/", { index: 5 }), tab(4, "https://b.example/", { index: 2 })];
  assert.deepEqual(planDomainGroups(tabs), [
    { title: "b.example", tabIds: [2, 4] },
    { title: "a.example", tabIds: [3, 1] },
  ]);
});

test("固定したタブ、グループに入っているタブ、http でないタブは動かさない", () => {
  const tabs = [
    tab(1, "https://a.example/", { pinned: true }),
    tab(2, "https://a.example/", { groupId: 7 }),
    tab(3, "https://a.example/"),
    tab(4, "chrome://settings"),
    tab(5, "chrome://history"),
  ];
  assert.deepEqual(planDomainGroups(tabs), []);
});

test("同じ名前のグループがあれば、1 つだけのタブでもそこへ入れる", () => {
  const tabs = [tab(1, "https://a.example/"), tab(2, "https://b.example/"), tab(3, "https://a.example/x", { groupId: 7 })];
  assert.deepEqual(planDomainGroups(tabs, [group(7, "a.example")]), [{ title: "a.example", tabIds: [1], groupId: 7 }]);
});

test("読み込み中のタブは移り先の URL で振り分ける", () => {
  const tabs = [tab(1, "https://a.example/"), tab(2, "", { pendingUrl: "https://a.example/next" })];
  assert.deepEqual(planDomainGroups(tabs), [{ title: "a.example", tabIds: [1, 2] }]);
});

test("groupId がないタブはグループに入っていないとみなす", () => {
  const tabs = [tab(1, "https://a.example/", { groupId: undefined }), tab(2, "https://a.example/", { groupId: undefined })];
  assert.deepEqual(planDomainGroups(tabs), [{ title: "a.example", tabIds: [1, 2] }]);
});

const group = (id: number, title = "") => fakeGroup({ id, title });

test("listTabGroups はタブの並びで先に出てくるグループから返し、タブのないグループは出さない", () => {
  const tabs = [
    tab(1, "https://a.example/", { index: 0, groupId: 20, title: "A" }),
    tab(2, "https://b.example/", { index: 1, groupId: 10, title: "B" }),
    tab(3, "https://c.example/", { index: 2, title: "C" }),
    tab(4, "https://d.example/", { index: 3, groupId: 20, title: "D" }),
  ];
  const listed = listTabGroups("", [group(10, "work"), group(20, "news"), group(30, "empty")], tabs);
  assert.deepEqual(
    listed.map(({ group, tabIds, tabTitles }) => ({ id: group.id, tabIds, tabTitles })),
    [
      { id: 20, tabIds: [1, 4], tabTitles: ["A", "D"] },
      { id: 10, tabIds: [2], tabTitles: ["B"] },
    ],
  );
});

test("listTabGroups はグループの名前とタブのタイトルで絞り込む", () => {
  const tabs = [
    tab(1, "https://a.example/", { index: 0, groupId: 10, title: "Inbox" }),
    tab(2, "https://b.example/", { index: 1, groupId: 20, title: "Headlines" }),
  ];
  const groups = [group(10, "work"), group(20, "news")];
  assert.deepEqual(listTabGroups("work", groups, tabs).map(({ group }) => group.id), [10]);
  assert.deepEqual(listTabGroups("headlines", groups, tabs).map(({ group }) => group.id), [20]);
  assert.deepEqual(listTabGroups("zzz", groups, tabs), []);
});

test("listTabGroups はタブの並びを index で決め、渡した配列は並べ替えない", () => {
  const tabs = [
    tab(1, "https://a.example/", { index: 1, groupId: 10, title: "A" }),
    tab(2, "https://b.example/", { index: 0, groupId: 20, title: "B" }),
  ];
  const listed = listTabGroups("", [group(10, "work"), group(20, "news")], tabs);
  assert.deepEqual(listed.map(({ group }) => group.id), [20, 10]);
  assert.deepEqual(tabs.map((tab) => tab.id), [1, 2]);
});

test("listTabGroups はタイトルのないタブを空のタイトルとして返す", () => {
  const listed = listTabGroups("", [group(10, "work")], [tab(1, "https://a.example/", { index: 0, groupId: 10, title: undefined })]);
  assert.deepEqual(listed[0].tabTitles, [""]);
});

test("listTabGroups はあいまいな一致でも絞り込む", () => {
  const tabs = [tab(1, "https://a.example/", { index: 0, groupId: 20, title: "Headlines" })];
  assert.deepEqual(listTabGroups("hdln", [group(20, "news")], tabs).map(({ group }) => group.id), [20]);
});

test("focusAfterClosing は残る対象のタブを選び、閉じるなら最後に見ていたタブを選ぶ", () => {
  const tabs = [
    { id: 1, lastAccessed: 30 },
    { id: 2, lastAccessed: 10 },
    { id: 3, lastAccessed: 20 },
  ].map(fakeTab);
  assert.equal(focusAfterClosing(tabs, [2], 1), 1);
  assert.equal(focusAfterClosing(tabs, [1], 1), 3);
  assert.equal(focusAfterClosing(tabs, [1], null), 3);
  assert.equal(focusAfterClosing(tabs, [1, 2, 3], 1), null);
});

test("groupTabIds はそのグループに入っているタブの ID を並びのまま返す", () => {
  const tabs = [tab(1, "https://a.example/", { groupId: 7 }), tab(2, "https://b.example/"), tab(3, "https://c.example/", { groupId: 8 }), tab(4, "https://d.example/", { groupId: 7 })];
  assert.deepEqual(groupTabIds(tabs, 7), [1, 4]);
  assert.deepEqual(groupTabIds(tabs, 9), []);
});

test("折りたたむときは、開いているグループのうち対象のタブのグループ以外を返す", () => {
  const groups = [fakeGroup({ id: 1, collapsed: false }), fakeGroup({ id: 2, collapsed: true }), fakeGroup({ id: 3, collapsed: false })];
  assert.deepEqual(groupsToSetCollapsed(groups, tab(10, "https://a.example/", { groupId: 3 }), true), [1]);
  assert.deepEqual(groupsToSetCollapsed(groups, tab(11, "https://a.example/"), true), [1, 3]);
  assert.deepEqual(groupsToSetCollapsed(groups, null, true), [1, 3]);
});

test("展開するときは、折りたたんだグループを対象のタブのグループも含めて返す", () => {
  const groups = [fakeGroup({ id: 1, collapsed: false }), fakeGroup({ id: 2, collapsed: true }), fakeGroup({ id: 3, collapsed: true })];
  assert.deepEqual(groupsToSetCollapsed(groups, tab(10, "https://a.example/", { groupId: 3 }), false), [2, 3]);
  assert.deepEqual(groupsToSetCollapsed(groups, null, false), [2, 3]);
});

test("groupId がない対象のタブは、どのグループにも入っていないとみなす", () => {
  assert.deepEqual(groupsToSetCollapsed([fakeGroup({ id: 1, collapsed: false })], tab(10, "https://a.example/", { groupId: undefined }), true), [1]);
});

test("変えるグループがなければ空の配列を返す", () => {
  assert.deepEqual(groupsToSetCollapsed([], null, true), []);
  assert.deepEqual(groupsToSetCollapsed([fakeGroup({ id: 1, collapsed: true })], null, true), []);
  assert.deepEqual(groupsToSetCollapsed([fakeGroup({ id: 1, collapsed: false })], tab(10, "https://a.example/", { groupId: 1 }), true), []);
  assert.deepEqual(groupsToSetCollapsed([fakeGroup({ id: 1, collapsed: false })], null, false), []);
});

test("focusAfterClosing は移る先の指定がなければ最後に見ていたタブを選び、見ていた時刻のないタブは後に回す", () => {
  const tabs = [{ id: 1 }, { id: 2, lastAccessed: 5 }].map(fakeTab);
  assert.equal(focusAfterClosing(tabs, [9], undefined), 2);
  // 指定したタブが残るなら、最後に見ていたタブでなくてもそこへ移る
  assert.equal(focusAfterClosing(tabs, [9], 1), 1);
});

test("listTabGroups は名前のないグループを、タブのタイトルに当たる語でだけ出す", () => {
  const tabs = [tab(1, "https://a.example/", { index: 0, groupId: 10, title: "Inbox" })];
  const groups = [fakeGroup({ id: 10 })];
  assert.deepEqual(listTabGroups("inbox", groups, tabs).map(({ group }) => group.id), [10]);
  assert.deepEqual(listTabGroups("here", groups, tabs), []);
});
