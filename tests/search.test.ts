import assert from "node:assert/strict";
import { test } from "vitest";
import { translator } from "./support/i18n.ts";
import { COMMANDS } from "../extension/commands.ts";
import type { FlatBookmark, Item, Sources } from "../extension/search.ts";
import { fakeBookmark, fakeGroup, fakeItem, fakeTab, fakeWindow } from "./support/fakes.ts";
import { flattenBookmarks, isSameOrigin, matchHistory, normalize, rankCommands, rankFolderContents, rankResults, recentlyClosedTabs, removeResult, sameSessions, scoreFields, withGroupTitles, withHistorySearchText, withSearchText } from "../extension/search.ts";
import { ofKind } from "./support/items.ts";
import { spaceItems } from "../extension/spaces.ts";

const t = translator("ja");

const top = (query: string, sources: Sources = {}) => rankResults(query, { t, commands: COMMANDS, ...sources })[0];

test("normalize は全角・大文字・カタカナをそろえ、値がなければ空文字にする", () => {
  assert.equal(normalize(" ＮＥＷ シークレット "), "new しーくれっと");
  assert.equal(normalize(undefined), "");
  assert.equal(normalize(null), "");
});

test("直感的な単語でコマンドが先頭に来る", () => {
  for (const [query, id] of [
    ["new window", "new-window"],
    ["incognito", "incognito"],
    ["シークレット", "incognito"],
    ["しーくれっと", "incognito"],
    ["reload", "reload"],
    ["履歴", "history"],
    ["nw", "new-window"],
  ]) {
    assert.equal(ofKind(top(query), "command").command.id, id, query);
  }
});

test("タブのタイトルで引ける", () => {
  const tabs = [{ id: 1, title: "Pull requests", url: "https://github.com/pulls" }].map(fakeTab);
  const result = top("pull requ", { tabs });
  assert.equal(result.kind, "tab");
  assert.equal(result.tab?.id, 1);
});

test("名前で当たるスペースは、もっと強く当たるほかの候補よりも上に出る", () => {
  const spaces = [{ name: "旅行の計画", tabs: [{ url: "https://maps.example/", title: "Maps" }], groups: [] }, { name: "仕事", tabs: [], groups: [] }];
  const tabs = [fakeTab({ id: 1, title: "旅行", url: "https://travel.example/" })];
  const results = rankResults("旅行", { t, commands: COMMANDS, tabs, spaces: spaceItems("旅行", spaces, t) });
  assert.deepEqual(
    results.slice(0, 2).map((item) => item.key),
    ["space:旅行の計画", "tab:1"],
  );
  assert.equal(results[0].subtitle, "1 タブ · Maps");
  assert.equal(
    rankResults("zzz", { t, spaces: spaceItems("zzz", spaces, t) }).some((item) => item.kind === "space"),
    false,
  );
});

test("複数語は別々のフィールドにまたがって一致する", () => {
  assert.ok(scoreFields("github pulls", [{ text: "Pull requests" }, { text: "github.com/pulls" }]) > 0);
  assert.equal(scoreFields("github zzz", [{ text: "github.com" }]), 0);
});

test("同じ URL はタブ > ブックマーク > 履歴 の順で 1 つになる", () => {
  const url = "https://example.com/a";
  const results = rankResults("example", { t,
    tabs: [fakeTab({ id: 1, title: "Example", url })],
    bookmarks: [{ id: "b", title: "Example", url } as FlatBookmark],
    history: [{ id: "h", title: "Example", url }],
  });
  assert.deepEqual(results.filter((r) => r.url === url).map((r) => r.kind), ["tab"]);
});

const bookmarkTree = [
  fakeBookmark({
    id: "0",
    title: "",
    children: [
      {
        id: "1",
        title: "ブックマーク バー",
        children: [
          { id: "a", title: "Top Level", url: "https://top.example/" },
          {
            id: "2",
            title: "仕事",
            children: [
              { id: "b", title: "Repo", url: "https://github.com/a/b" },
              { id: "3", title: "Docs", children: [{ id: "c", title: "Manual", url: "https://manual.example/" }] },
            ],
          },
        ],
      },
    ],
  }),
];

test("flattenBookmarks はリンクとフォルダに親フォルダ名を付け、標準フォルダは含めない", () => {
  assert.deepEqual(flattenBookmarks(bookmarkTree).map((b) => [b.id, b.folders]), [
    ["a", []],
    ["2", []],
    ["b", ["仕事"]],
    ["3", ["仕事"]],
    ["c", ["仕事", "Docs"]],
  ]);
});

const nestedTree = [
  fakeBookmark({
    id: "0",
    title: "",
    children: [
      {
        id: "1",
        title: "ブックマーク バー",
        children: [
          {
            id: "top",
            title: "Top",
            children: [
              {
                id: "first",
                title: "First",
                children: [
                  { id: "c1", title: "content1", url: "https://example.com/1" },
                  { id: "c2", title: "content2", url: "https://example.com/2" },
                  { id: "deep", title: "Deep", children: [{ id: "d1", title: "deep1", url: "https://example.com/d1" }] },
                ],
              },
              { id: "second", title: "Second", children: [{ id: "ca", title: "contentA", url: "https://example.com/a" }] },
            ],
          },
        ],
      },
    ],
  }),
];

test("フォルダ名を入れると直下のサブフォルダが先頭に並び、その下にリンクが出る", () => {
  const results = rankResults("Top", { t, bookmarks: flattenBookmarks(nestedTree) });
  assert.deepEqual(results.slice(0, 2).map((r) => [r.kind, r.title]), [["folder", "First"], ["folder", "Second"]]);
  assert.equal(results[0].subtitle, "Top · 3 件");
  assert.ok(results.some((r) => r.title === "content1"));
  assert.ok(!results.some((r) => r.title === "Top" || r.title === "Deep"));
});

test("サブフォルダの名前を直接入れるとその中身が出る", () => {
  const results = rankResults("First", { t, bookmarks: flattenBookmarks(nestedTree) });
  assert.deepEqual(results.slice(0, 2).map((r) => r.title), ["Deep", "content1"]);
});

test("フォルダの中に入ると直下の項目がフォルダ、リンクの順に並び、検索は付かない", () => {
  const first = flattenBookmarks(nestedTree).find((node) => node.id === "first");
  assert.deepEqual(rankFolderContents("", first!, { t }).map((r) => r.title), ["Deep", "content1", "content2"]);
});

test("フォルダの中での入力はそのフォルダ以下だけを絞り込む", () => {
  const top = flattenBookmarks(nestedTree).find((node) => node.id === "top");
  assert.deepEqual(rankFolderContents("contenta", top!, { t }).map((r) => r.title), ["contentA"]);
  assert.deepEqual(rankFolderContents("sec", top!, { t }).map((r) => r.title), ["Second", "contentA"]);
  assert.deepEqual(rankFolderContents("zzz", top!, { t }), []);
});

test("フォルダ名で中のリンクが引ける", () => {
  const bookmarks = flattenBookmarks(bookmarkTree);
  const hits = rankResults("仕事", { t, bookmarks }).filter((r) => r.kind === "bookmark");
  assert.deepEqual(hits.map((r) => r.title), ["Repo", "Manual"]);
  assert.equal(hits[0].subtitle, "仕事 · github.com/a/b");
  assert.equal(hits[1].subtitle, "仕事 / Docs · manual.example/");
});

test("フォルダ名とリンク名を組み合わせて絞り込める", () => {
  const bookmarks = flattenBookmarks(bookmarkTree);
  const hits = rankResults("仕事 repo", { t, bookmarks }).filter((r) => r.kind === "bookmark");
  assert.deepEqual(hits.map((r) => r.title), ["Repo"]);
});

test("標準フォルダの名前では引けず、リンク自身に当たれば URL だけを表示する", () => {
  const bookmarks = flattenBookmarks(bookmarkTree);
  assert.equal(rankResults("ブックマーク", { t, bookmarks }).filter((r) => r.kind === "bookmark").length, 0);
  assert.equal(rankResults("repo", { t, bookmarks }).find((r) => r.kind === "bookmark")?.subtitle, "github.com/a/b");
});

test("URL を入力すると開く項目が先頭に来る", () => {
  assert.equal(top("example.com").kind, "url");
});

test("一致しない入力は検索にフォールバックする", () => {
  const result = top("zzzqqq");
  assert.equal(result.kind, "search");
  assert.equal(result.text, "zzzqqq");
});

test("isSameOrigin はパスが違っても同じオリジンなら true を返す", () => {
  assert.equal(isSameOrigin("https://mail.google.com/a#inbox", "https://mail.google.com/b"), true);
});

test("isSameOrigin はサブドメインやスキームが違えば false を返す", () => {
  assert.equal(isSameOrigin("https://docs.google.com/", "https://mail.google.com/"), false);
  assert.equal(isSameOrigin("http://example.com/", "https://example.com/"), false);
});

test("isSameOrigin はオリジンが null の URL を完全一致で比べる", () => {
  assert.equal(isSameOrigin("file:///a.html", "file:///b.html"), false);
  assert.equal(isSameOrigin("file:///a.html", "file:///a.html"), true);
});

test("isSameOrigin は読み込み前の空の URL で失敗しない", () => {
  assert.equal(isSameOrigin("", "https://example.com/"), false);
});

test("rankCommands は入力が空なら全コマンドを返す", () => {
  assert.deepEqual(rankCommands(" ", COMMANDS, { t }).map((item) => ofKind(item, "command").command), COMMANDS);
});

test("rankCommands はコマンドだけを返し、Web 検索や URL の候補を足さない", () => {
  const items = rankCommands("example.com", COMMANDS, { t });
  assert.ok(items.every((item) => item.kind === "command"));
  assert.ok(rankCommands("New Window", COMMANDS, { t }).some((item) => item.title === "New Window"));
});

// 打ち間違いで足したコマンドの名前。
const typoTitles = (items: Item[]) => items.filter((item) => item.kind === "command" && item.fuzzy).map((item) => item.title);

test("コマンドは打ち間違えても、正しく打ったときと同じ順に、検索の行の下に出る", () => {
  const items = rankResults("dupliacte tab", { t, commands: COMMANDS });
  assert.deepEqual(items.map((item) => item.key), ["search", "command:duplicate", "command:close-duplicate-tabs"]);
  assert.deepEqual(typoTitles(items), ["Duplicate Tab", "Close Duplicate Tabs"]);
  assert.deepEqual(typoTitles(rankCommands("tab dupliacte", COMMANDS, { t })), ["Duplicate Tab", "Close Duplicate Tabs"]);
  assert.deepEqual(typoTitles(rankCommands("relaod", COMMANDS, { t })), ["Reload", "Hard Reload"]);
  const correct = rankCommands("グループ", COMMANDS, { t }).map((item) => item.title);
  assert.deepEqual(typoTitles(rankCommands("グリープ", COMMANDS, { t })), correct, "日本語の別名");
  const score = (query: string, title: string) => rankCommands(query, COMMANDS, { t }).find((item) => item.title === title)?.score;
  assert.equal(score("relaod", "Hard Reload"), score("reload", "Hard Reload"), "2 つ目の語の先頭");
  assert.equal(score("ミュードを切り替え", "Mute / Unmute Tab"), score("ミュートを切り替え", "Mute / Unmute Tab"), "語の途中");
});

test("打ち間違いで出たコマンドも、よく選ぶものを上に出す", () => {
  const now = Date.now();
  const usage = { "command:hard-reload": { count: 1000, lastUsed: now } };
  const commands = COMMANDS.filter(({ id }) => ["reload", "hard-reload"].includes(id));
  const boosts = rankCommands("relaod", commands, { t, usage, now }).map((item) => item.boost);
  assert.deepEqual(boosts, [0, 10]);
});

test("そのまま当たるコマンドがあれば、打ち間違いを探さない", () => {
  // 「左側のタブを閉じる」や Close Window の打ち間違いにもなる入力
  assert.deepEqual(typoTitles(rankCommands("右側のタブを閉じる", COMMANDS, { t })), []);
  assert.deepEqual(typoTitles(rankCommands("windows", COMMANDS, { t })), []);
});

test("略し打ちで当たって出ているコマンドは、打ち間違いとして重ねて出さない", () => {
  const items = rankCommands("clsoe", COMMANDS, { t });
  assert.equal(new Set(items.map((item) => item.key)).size, items.length);
  assert.equal(items.find((item) => item.title === "Close Other Tabs")?.fuzzy, undefined);
  assert.ok(typoTitles(items).includes("Close Tab"));
});

test("一部の語しか近くないコマンドは出さない", () => {
  assert.deepEqual(rankCommands("dupliacte zzz", COMMANDS, { t }), []);
});

test("removeResult は選んでいた行を外し、同じ位置の次の行を選ぶ", () => {
  const results = ["a", "b", "c"].map((key) => fakeItem({ key }));
  assert.deepEqual(removeResult(results, "b", "b"), { results: [{ key: "a" }, { key: "c" }], selectedKey: "c" });
  assert.deepEqual(removeResult(results, "c", "c"), { results: [{ key: "a" }, { key: "b" }], selectedKey: "b" });
  assert.deepEqual(removeResult([fakeItem({ key: "a" })], "a", "a"), { results: [], selectedKey: null });
  assert.deepEqual(results.map((item) => item.key), ["a", "b", "c"]);
});

test("removeResult は選んでいない行を外しても選択を変えず、ない行なら何もしない", () => {
  const results = ["a", "b", "c"].map((key) => fakeItem({ key }));
  assert.deepEqual(removeResult(results, "a", "c"), { results: [{ key: "b" }, { key: "c" }], selectedKey: "c" });
  assert.deepEqual(removeResult(results, "x", "b"), { results, selectedKey: "b" });
});

test("recentlyClosedTabs は閉じたタブを新しい順に取り出し、ウィンドウ、除外するタブ、開き直す ID のない記録、重複した URL を外す", () => {
  const sessions = [
    { lastModified: 5, tab: fakeTab({ sessionId: "5", title: "A", url: "https://a.example/" }) },
    { lastModified: 4, window: fakeWindow({ sessionId: "4", tabs: [fakeTab({ sessionId: "41", url: "https://w.example/" })] }) },
    { lastModified: 3, tab: fakeTab({ sessionId: "3", title: "Palette", url: "chrome-extension://id/palette.html" }) },
    // 開き直す ID のない記録
    { lastModified: 3, tab: fakeTab({ title: "No session", url: "https://no-session.example/" }) },
    { lastModified: 2, tab: fakeTab({ sessionId: "2", title: "A (old)", url: "https://a.example/" }) },
    { lastModified: 1, tab: fakeTab({ sessionId: "1", title: "B", url: "https://b.example/" }) },
  ];
  const tabs = recentlyClosedTabs(sessions, (tab) => Boolean(tab.url?.startsWith("chrome-extension://")));
  assert.deepEqual(tabs.map((tab) => tab.sessionId), ["5", "1"]);
  // 除外するタブを渡さなければ、パレットのタブも残す
  assert.deepEqual(recentlyClosedTabs(sessions).map((tab) => tab.sessionId), ["5", "3", "1"]);
  assert.deepEqual(recentlyClosedTabs(undefined), []);
});

test("最近閉じたタブをタイトルや URL で引ける", () => {
  const closedTabs = [{ sessionId: "7", title: "Release notes", url: "https://closed.example/notes" }].map(fakeTab);
  const byTitle = rankResults("release", { t, closedTabs }).find((r) => r.kind === "closedTab");
  assert.equal(byTitle?.sessionId, "7");
  assert.equal(byTitle?.key, "closedTab:7");
  assert.ok(rankResults("closed.example", { t, closedTabs }).some((r) => r.kind === "closedTab"));
  assert.ok(!rankResults("zzz", { t, closedTabs }).some((r) => r.kind === "closedTab"));
});

test("同じ URL はブックマーク > 最近閉じたタブ > 履歴 の順で 1 つになる", () => {
  const url = "https://example.com/closed";
  const closedTabs = [{ sessionId: "1", title: "Example", url }].map(fakeTab);
  const history = [{ id: "h", title: "Example", url }];
  const kinds = (sources: Sources) => rankResults("example", { t, ...sources }).filter((r) => r.url === url).map((r) => r.kind);
  assert.deepEqual(kinds({ closedTabs, history }), ["closedTab"]);
  assert.deepEqual(kinds({ closedTabs, history, bookmarks: [{ id: "b", title: "Example", url } as FlatBookmark] }), ["bookmark"]);
  assert.deepEqual(kinds({ closedTabs, tabs: [fakeTab({ id: 1, title: "Example", url })] }), ["tab"]);
});

test("最近閉じたタブは、同じように一致する開いているタブより下に出る", () => {
  const results = rankResults("docs", { t,
    closedTabs: [fakeTab({ sessionId: "1", title: "Docs", url: "https://closed.example/" })],
    tabs: [fakeTab({ id: 1, title: "Docs", url: "https://open.example/" })],
  });
  const kinds = results.filter((r) => r.kind === "tab" || r.kind === "closedTab").map((r) => r.kind);
  assert.deepEqual(kinds, ["tab", "closedTab"]);
});

// 正規化した欄を先に持たせても、打鍵ごとに正規化していたときと順位や点数が変わらないことを確かめる。
const SEARCH_QUERIES = ["g", "git", "github react", "ドキュメ", "ドキュメント", "ＧＩＴ", "しごと", "docs manual", "repo 仕事", "zzz", "  github  "];
const searchTabs = [
  { id: 1, title: "GitHub React", url: "https://github.com/facebook/react", groupTitle: "仕事" },
  { id: 2, title: "ドキュメント一覧", url: "https://docs.example/ja/" },
  { id: 3, title: "Ｍａｎｕａｌ", url: "https://www.manual.example/" },
].map(fakeTab);
const searchBookmarks = [
  fakeBookmark({
    id: "0",
    title: "",
    children: [
      {
        id: "1",
        title: "ブックマーク バー",
        children: [
          { id: "g", title: "GitHub", url: "https://github.com/" },
          {
            id: "2",
            title: "シゴト",
            children: [
              { id: "r", title: "Repo", url: "https://github.com/a/repo" },
              { id: "3", title: "Docs", children: [{ id: "m", title: "Manual ドキュメント", url: "https://manual.example/react" }] },
            ],
          },
        ],
      },
    ],
  }),
];

function withoutSearchText(items: FlatBookmark[]) {
  return items.map(({ searchText, ...item }) => item as FlatBookmark);
}

function ranked(query: string, sources: Sources) {
  return rankResults(query, { t, commands: COMMANDS, ...sources }).map((item) => [item.key, item.subtitle, item.score]);
}

test("検索に使う欄を先に正規化しておいても、順位と点数は変わらない", () => {
  const tabs = withSearchText(searchTabs);
  const bookmarks = flattenBookmarks(searchBookmarks);
  assert.ok(tabs.every((tab) => tab.searchText));
  assert.ok(bookmarks.every((bookmark) => bookmark.searchText));
  for (const query of SEARCH_QUERIES) {
    assert.deepEqual(
      ranked(query, { tabs, bookmarks }),
      ranked(query, { tabs: searchTabs, bookmarks: withoutSearchText(bookmarks) }),
      query,
    );
  }
});

test("タブとブックマークの点数は、元の欄を scoreFields で数えた点数と同じ", () => {
  const tabs = withSearchText(searchTabs);
  const bookmarks = flattenBookmarks(searchBookmarks);
  const page = (item: { title?: string; url?: string }) => [{ text: item.title }, { text: (item.url ?? "").replace(/^https:\/\/(www\.)?/, ""), weight: 0.7 }];
  for (const query of SEARCH_QUERIES) {
    const results = rankResults(query, { t, tabs, bookmarks });
    for (const tab of searchTabs) {
      const expected = scoreFields(query, [...page(tab), ...(tab.groupTitle ? [{ text: tab.groupTitle, weight: 0.8 }] : [])]);
      assert.equal(results.find((item) => item.key === `tab:${tab.id}`)?.score ?? 0, expected, `${query} tab:${tab.id}`);
    }
    for (const bookmark of bookmarks) {
      const expected = bookmark.url
        ? scoreFields(query, [...page(bookmark), ...bookmark.folders.map((text) => ({ text, weight: 0.8 }))])
        : scoreFields(query, [{ text: bookmark.folders.at(-1), weight: 0.8 }]);
      // 同じ URL のタブがあるブックマークは、タブにまとめられて出ない。
      if (tabs.some((tab) => tab.url === bookmark.url)) continue;
      const key = `${bookmark.url ? "bookmark" : "folder"}:${bookmark.id}`;
      assert.equal(results.find((item) => item.key === key)?.score ?? 0, expected, `${query} ${key}`);
    }
  }
});

test("withGroupTitles は名前のあるグループに入ったタブにだけグループ名を付ける", () => {
  const tabs = [
    { id: 1, groupId: 10 },
    { id: 2, groupId: 11 },
    { id: 3, groupId: -1 },
    { id: 4, groupId: 99 },
  ].map(fakeTab);
  const groups = [
    { id: 10, title: "仕事" },
    { id: 11, title: "" },
  ].map(fakeGroup);
  assert.deepEqual(
    withGroupTitles(tabs, groups).map((tab) => tab.groupTitle),
    ["仕事", undefined, undefined, undefined],
  );
  // グループに入っていないタブは、作り直さずにそのまま返す
  assert.equal(withGroupTitles(tabs, groups)[2], tabs[2]);
});

test("タブグループの名前でタブが引け、グループ名をサブタイトルに併記する", () => {
  const tabs = [
    { id: 1, title: "Pull requests", url: "https://github.com/pulls", groupTitle: "仕事" },
    { id: 2, title: "Weather", url: "https://example.com/weather" },
  ].map(fakeTab);
  const results = rankResults("仕事", { t, tabs }).filter((item) => item.kind === "tab");
  assert.deepEqual(results.map((item) => [item.tab?.id, item.subtitle]), [[1, "仕事 · github.com/pulls"]]);
});

test("タブのタイトルで当たったときは、グループ名を併記しない", () => {
  const tabs = [{ id: 1, title: "Pull requests", url: "https://github.com/pulls", groupTitle: "Pull" }].map(fakeTab);
  const item = rankResults("pull requests", { t, tabs }).find((entry) => entry.kind === "tab");
  assert.equal(item?.subtitle, "github.com/pulls");
});

test("グループ名とタイトルを組み合わせてタブを絞り込める", () => {
  const tabs = [
    { id: 1, title: "Docs", url: "https://a.example/docs", groupTitle: "仕事" },
    { id: 2, title: "Docs", url: "https://b.example/docs", groupTitle: "趣味" },
  ].map(fakeTab);
  const results = rankResults("仕事 docs", { t, tabs }).filter((item) => item.kind === "tab");
  assert.deepEqual(results.map((item) => item.tab?.id), [1]);
});

test("グループ名で当たったタブは、タイトルで当たったタブより下に出る", () => {
  const tabs = [
    { id: 1, title: "Mail", url: "https://mail.example/", groupTitle: "Work" },
    { id: 2, title: "Work log", url: "https://log.example/" },
  ].map(fakeTab);
  const results = rankResults("work", { t, tabs }).filter((item) => item.kind === "tab");
  assert.deepEqual(results.map((item) => item.tab?.id), [2, 1]);
});

test("matchHistory は当たった履歴だけを、当たり方の強い順、同じなら訪問回数の多い順に返す", () => {
  const pages = withHistorySearchText([
    { id: "1", title: "Pull requests", url: "https://github.com/pulls", visitCount: 3 },
    { id: "2", title: "GitHub", url: "https://github.com/", visitCount: 1 },
    { id: "3", title: "Mail", url: "https://mail.example/", visitCount: 50 },
    { id: "4", title: "Explore", url: "https://github.com/explore", visitCount: 9 },
  ]);
  assert.deepEqual(
    matchHistory("github", pages, 10).map((page) => page.id),
    ["2", "4", "1"],
  );
});

test("matchHistory は limit 件までにする", () => {
  const pages = withHistorySearchText(Array.from({ length: 5 }, (_, i) => ({ id: String(i), title: `GitHub ${i}`, url: `https://github.com/${i}`, visitCount: i })));
  assert.deepEqual(
    matchHistory("github", pages, 2).map((page) => page.id),
    ["4", "3"],
  );
});

test("先に出した履歴と検索の結果に同じページがあっても、1 行にまとめる", () => {
  const page = { id: "h", title: "GitHub", url: "https://github.com/" };
  const [recent] = matchHistory("github", withHistorySearchText([page]), 10);
  const items = rankResults("github", { t, history: [recent, page] }).filter((item) => item.kind === "history");
  assert.deepEqual(items.map((item) => item.key), ["history:h"]);
});

test("sameSessions は閉じたタブとウィンドウの並びが同じかを比べる", () => {
  const tab = (sessionId: string) => ({ lastModified: 0, tab: { sessionId } as chrome.tabs.Tab });
  const window = (sessionId: string) => ({ lastModified: 0, window: { sessionId } as chrome.windows.Window });
  assert.equal(sameSessions([tab("1"), window("2")], [tab("1"), window("2")]), true);
  assert.equal(sameSessions([tab("1"), window("2")], [window("2"), tab("1")]), false);
  assert.equal(sameSessions([tab("1"), window("2")], [tab("1"), window("3")]), false);
  assert.equal(sameSessions([tab("1")], [tab("4")]), false);
  assert.equal(sameSessions([tab("1")], [tab("1"), tab("3")]), false);
  assert.equal(sameSessions([], []), true);
});
