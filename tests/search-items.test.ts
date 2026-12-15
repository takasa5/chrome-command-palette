// search.ts が作る候補の行と、候補に入れるものの選び方を確かめる
import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { translator } from "./support/i18n.ts";
import { fakeBookmark, fakeTab } from "./support/fakes.ts";
import type { Command } from "../extension/commands.ts";
import { commandItem, flattenBookmarks, normalize, rankFolderContents, rankResults, recentlyClosedTabs, toUrl, withGroupTitles } from "../extension/search.ts";

const t = translator("ja");
const rows = (items: { kind: string; key: string; title: string; subtitle?: string }[]) => items.map(({ kind, key, title, subtitle }) => [kind, key, title, subtitle]);
const withoutSearch = <T extends { kind: string }>(items: T[]) => items.filter((item) => item.kind !== "search");
const link = (id: string, title: string, url: string) => fakeBookmark({ id, title, url });
const folder = (id: string, title: string, children: chrome.bookmarks.BookmarkTreeNode[]) => fakeBookmark({ id, title, children });

describe("正規化", () => {
  it("値がなければ空文字にする", () => {
    assert.equal(normalize(undefined), "");
    assert.equal(normalize(null), "");
  });
});

describe("候補の行", () => {
  it("コマンドの行はコマンドの ID をキーにし、ハイフンを _ にしたキーの説明を出す", () => {
    const command = { id: "close-other-tabs", title: "Close Other Tabs" } as Command;
    assert.deepEqual(rows([commandItem(command, (key) => `<${key}>`)]), [["command", "command:close-other-tabs", "Close Other Tabs", "<command_close_other_tabs>"]]);
  });

  it("コマンドは別名でも引ける", () => {
    const command = { id: "x", title: "New Tab", ja: "新しいタブ", keywords: ["blank"] } as unknown as Command;
    assert.deepEqual(
      rankResults("blank", { t, commands: [command] }).map((item) => item.key),
      ["command:x", "search"],
    );
  });

  it("お気に入り、閉じたタブ、ほかの端末のタブは URL をキーにし、当たらなければ出さない", () => {
    const sources = {
      t,
      favorites: [{ title: "Docs", url: "https://docs.test/", keywords: [] }],
      closedTabs: [fakeTab({ sessionId: "s1", title: "", url: "https://closed.test/docs" })],
      deviceTabs: [{ deviceName: "Pixel", title: "Docs on phone", url: "https://phone.test/" }],
    };
    assert.deepEqual(rows(withoutSearch(rankResults("docs", sources))), [
      ["favorite", "favorite:https://docs.test/", "Docs", "docs.test/"],
      ["deviceTab", "deviceTab:https://phone.test/", "Docs on phone", "Pixel · phone.test/"],
      ["closedTab", "closedTab:s1", "https://closed.test/docs", "closed.test/docs"],
    ]);
    assert.deepEqual(withoutSearch(rankResults("zzz", sources)), []);
  });

  it("タイトルのない履歴は URL を、タイトルも URL もないタブは空のタイトルを出し、URL のない履歴は出さない", () => {
    const results = rankResults("work", {
      t,
      tabs: withGroupTitles([fakeTab({ id: 1, groupId: 5 })], [{ id: 5, title: "Work" } as chrome.tabGroups.TabGroup]),
      history: [
        { id: "h1", url: "https://work.test/" },
        { id: "h2", title: "", url: "" },
      ],
    });
    assert.deepEqual(
      withoutSearch(results).map((item) => [item.key, item.title]),
      [
        ["tab:1", ""],
        ["history:h1", "https://work.test/"],
      ],
    );
  });

  it("URL を開く行と検索の行は、前後の空白を除いた入力を使う", () => {
    const results = rankResults(" docs.test ", { t });
    assert.deepEqual(
      results.map((item) => [item.kind, item.key, item.title, item.subtitle, "text" in item ? item.text : undefined]),
      [
        ["url", "url", t("openUrl", "https://docs.test"), "URL", undefined],
        ["search", "search", t("searchFor", "docs.test"), t("defaultSearchEngine"), "docs.test"],
      ],
    );
  });
});

describe("候補の選び方と並び", () => {
  it("あいまいな一致はコマンドだけに使い、タブには使わない", () => {
    assert.deepEqual(withoutSearch(rankResults("dcs", { t, tabs: [fakeTab({ id: 1, title: "Docs", url: "https://a.test/" })] })), []);
  });

  it("履歴は当たり方の強さで並べ、訪問回数が多くても弱い当たり方なら下に置く", () => {
    const history = [
      { id: "often", title: "Old docs notes", url: "https://other.test/", visitCount: 100 },
      { id: "hit", title: "Docs", url: "https://docs.test/", visitCount: 1 },
    ];
    assert.deepEqual(
      withoutSearch(rankResults("docs", { t, history })).map((item) => item.key),
      ["history:hit", "history:often"],
    );
  });

  it("候補は 30 件までにし、最後に検索の行を足す", () => {
    const history = Array.from({ length: 40 }, (_, i) => ({ id: String(i), title: `Docs ${i}`, url: `https://docs.test/${i}` }));
    const results = rankResults("docs", { t, history });
    assert.equal(results.length, 31);
    assert.equal(results.at(-1)!.kind, "search");
  });
});

describe("URL として開ける入力", () => {
  it("空白を含むものは URL にしない", () => {
    assert.equal(toUrl("https://a.test/ b"), null);
    assert.equal(toUrl("   "), null);
  });
});

describe("最近閉じたタブ", () => {
  it("ウィンドウごと閉じたもの、記録のないもの、同じ URL の古いものを外す", () => {
    const sessions = [
      { lastModified: 3, tab: fakeTab({ sessionId: "a", url: "https://a.test/" }) },
      { lastModified: 2, window: { sessionId: "w" } },
      { lastModified: 2, tab: fakeTab({ url: "https://no-session.test/" }) },
      { lastModified: 1, tab: fakeTab({ sessionId: "b", url: "https://a.test/" }) },
      { lastModified: 1, tab: fakeTab({ sessionId: "c", url: "https://c.test/" }) },
    ] as chrome.sessions.Session[];
    assert.deepEqual(
      recentlyClosedTabs(sessions).map((tab) => tab.sessionId),
      ["a", "c"],
    );
  });
});

describe("タブグループの名前", () => {
  it("グループに入っていないタブはそのまま返す", () => {
    const tab = fakeTab({ id: 1, groupId: -1 });
    assert.equal(withGroupTitles([tab], [{ id: 5, title: "Work" } as chrome.tabGroups.TabGroup])[0], tab);
  });
});

describe("ブックマーク", () => {
  const tree = [
    folder("0", "", [
      link("top", "Top link", "https://top.test/"),
      folder("1", "Bookmarks bar", [
        folder("2", "Work", [folder("3", "Projects", [link("4", "Spec", "https://spec.test/"), folder("5", "Old", [link("6", "A", "https://a.test/"), link("7", "B", "https://b.test/")])])]),
      ]),
    ]),
  ];

  it("標準フォルダの外にあるリンクも候補にする", () => {
    assert.ok(flattenBookmarks(tree).some((node) => node.id === "top"));
  });

  it("フォルダの行は、すぐ上のフォルダ名と、中のフォルダも含めたリンクの数を出す", () => {
    const projects = withoutSearch(rankResults("work", { t, bookmarks: flattenBookmarks(tree) })).find((item) => item.key === "folder:3")!;
    assert.equal(projects.subtitle, `Work · ${t("folderLinkCount", 3)}`);
    const old = withoutSearch(rankResults("projects", { t, bookmarks: flattenBookmarks(tree) })).find((item) => item.key === "folder:5")!;
    assert.equal(old.subtitle, `Projects · ${t("folderLinkCount", 2)}`);
  });

  it("フォルダの中で絞り込むと、フォルダはフォルダの行に、中のリンクはリンクの行にする", () => {
    const work = tree[0].children![1].children![0];
    assert.deepEqual(
      rankFolderContents("old", work, { t }).map((item) => [item.kind, item.key]),
      [
        ["folder", "folder:5"],
        ["bookmark", "bookmark:6"],
        ["bookmark", "bookmark:7"],
      ],
    );
  });
});
