// 送り仮名の有無が違っても候補が当たることを確かめる
import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { translator } from "./support/i18n.ts";
import { fakeBookmark, fakeTab } from "./support/fakes.ts";
import { COMMANDS } from "../extension/commands.ts";
import { flattenBookmarks, matchHistory, normalizeWithStem, rankFolderContents, rankResults, scoreFields, withHistorySearchText, withSearchText, type Sources } from "../extension/search.ts";

const t = translator("ja");
const tab = (id: number, title: string) => fakeTab({ id, title, url: `https://site${id}.test/` });
const keys = (query: string, sources: Sources) =>
  rankResults(query, { t, ...sources })
    .map((item) => item.key)
    .filter((key) => key !== "search");
const matches = (query: string, title: string) => keys(query, { tabs: [tab(1, title)] }).length > 0;

describe("normalizeWithStem", () => {
  it("漢字のすぐ後のひらがなを落とす", () => {
    assert.equal(normalizeWithStem("打ち合わせ議事録").stem, "打合議事録");
    assert.equal(normalizeWithStem("お問い合わせ").stem, "お問合");
  });

  it("3 文字までを送り仮名とみなし、4 文字以上のひらがなは残す", () => {
    assert.equal(normalizeWithStem("問い合わせる").stem, "問合");
    assert.equal(normalizeWithStem("東京のおすすめ").stem, "東京のおすすめ");
  });

  it("助詞は残す", () => {
    for (const text of ["女の子", "東京から大阪まで", "会議の", "東京では雨", "一か月"]) assert.equal(normalizeWithStem(text).stem, text);
  });

  it("助詞で始まる送り仮名は落とす", () => {
    assert.equal(normalizeWithStem("売り上がり").stem, "売上");
    assert.equal(normalizeWithStem("申し込みは").stem, "申込");
  });

  it("カタカナは残してひらがなにし、全角半角と大文字小文字もそろえる", () => {
    assert.equal(normalizeWithStem(" 会議メモ ＡＢＣ ").stem, "会議めも abc");
  });

  it("文字がなければ空文字", () => {
    assert.equal(normalizeWithStem(undefined).stem, "");
  });
});

describe("送り仮名の揺れ", () => {
  it("省いても足しても当たる", () => {
    for (const [a, b] of [
      ["打合せ", "打ち合わせ"],
      ["取組", "取り組み"],
      ["申込", "申し込み"],
      ["申込み", "申し込み"],
      ["問合せ", "問い合わせ"],
      ["受付け", "受付"],
      ["見積り", "見積もり"],
      ["引越し", "引っ越し"],
    ]) {
      assert.ok(matches(a, `社内の${b} - Notion`), `${a} → ${b}`);
      assert.ok(matches(b, `社内の${a} - Notion`), `${b} → ${a}`);
    }
  });

  it("漢字が 1 文字の語は、別の語に当たるので探さない", () => {
    assert.equal(matches("生きる", "生まれる"), false);
    assert.equal(matches("お届け", "お届の控え"), false);
  });

  it("助詞の有無だけが違う別の語には当たらない", () => {
    assert.equal(matches("女の子", "女子"), false);
    assert.equal(matches("人気", "人の気持ち"), false);
    assert.equal(matches("会議の", "会議室予約"), false);
  });

  it("漢字が違えば当たらない", () => {
    assert.equal(matches("打合せ", "打ち上げの問い合わせ"), false);
  });

  it("ブックマーク、フォルダ、最近閉じたタブ、履歴、お気に入り、コマンドも当たる", () => {
    const bookmarks = flattenBookmarks([
      { id: "0", title: "", syncing: false, children: [{ id: "1", title: "バー", syncing: false, children: [fakeBookmark({ id: "2", title: "打ち合わせ", children: [fakeBookmark({ id: "3", title: "資料", url: "https://b.test/" })] })] }] },
    ]);
    assert.deepEqual(keys("打合せ", { bookmarks }), ["bookmark:3"]);
    assert.deepEqual(keys("打合せ", { closedTabs: [{ ...tab(4, "打ち合わせ"), url: "https://c.test/", sessionId: "s" }] }), ["closedTab:s"]);
    assert.deepEqual(keys("打合せ", { favorites: [{ title: "打ち合わせ", url: "https://f.test/", keywords: [] }] }), ["favorite:https://f.test/"]);
    const pages = withHistorySearchText([{ id: "5", title: "打ち合わせ", url: "https://h.test/" }, { id: "6", title: "議事録", url: "https://i.test/" }]);
    assert.deepEqual(matchHistory("打合せ", pages, 10).map((page) => page.id), ["5"]);
    // コマンドは離れた文字でも当たるので、入力のほうに送り仮名が多い組で、揺れだけで当たることを見る
    assert.deepEqual(keys("並べ替え", { commands: [{ ...COMMANDS[0], ja: "並替" }] }), [`command:${COMMANDS[0].id}`]);
  });

  it("フォルダの中の絞り込みでも当たる", () => {
    const folder = fakeBookmark({ id: "1", title: "仕事", children: [fakeBookmark({ id: "2", title: "打ち合わせ", url: "https://a.test/" }), fakeBookmark({ id: "3", title: "経費", url: "https://b.test/" })] });
    assert.deepEqual(rankFolderContents("打合せ", folder, { t }).map((item) => item.key), ["bookmark:2"]);
  });

  it("そのまま当たった候補より下に出す", () => {
    const tabs = withSearchText([tab(1, "打ち合わせ"), tab(2, "定例打合せ"), fakeTab({ id: 3, title: "Docs", url: "https://d.test/x打合せ" })]);
    assert.deepEqual(keys("打合せ", { tabs }), ["tab:2", "tab:3", "tab:1"]);
  });

  it("揺れでだけ当たった候補は、どの種類でも Web 検索の行より下に出す", () => {
    const title = "並べ替え";
    const folder = fakeBookmark({ id: "2", title, children: [fakeBookmark({ id: "3", title: "資料", url: "https://b.test/" }), fakeBookmark({ id: "4", title: "控え", children: [] })] });
    const bookmarks = flattenBookmarks([{ id: "0", title: "", syncing: false, children: [{ id: "1", title: "バー", syncing: false, children: [folder] }] }]);
    const sources: Sources[] = [
      { tabs: [tab(1, title)] },
      { tabs: [{ ...tab(1, "資料"), groupTitle: title }] },
      { bookmarks },
      { commands: [{ ...COMMANDS[0], ja: "並替" }] },
      { favorites: [{ title, url: "https://f.test/", keywords: [] }] },
      { closedTabs: [{ ...tab(4, title), url: "https://c.test/", sessionId: "s" }] },
      { deviceTabs: [{ deviceName: "Mac", title, url: "https://d.test/" }] },
      { history: [{ id: "5", title, url: "https://h.test/" }] },
    ];
    for (const source of sources) {
      const query = source.commands ? "並べ替え" : "並替";
      const kinds = rankResults(query, { t, ...source }).map((item) => item.kind);
      assert.equal(kinds[0], "search", JSON.stringify(source));
      assert.ok(kinds.length > 1, JSON.stringify(source));
    }
  });

  it("chrome.history.search だけが見つけた履歴は、今までどおり Web 検索の行より上に出す", () => {
    const history = [{ id: "5", title: "資料", url: "https://h.test/" }];
    assert.deepEqual(rankResults("打合せ", { t, history }).map((item) => item.key), ["history:5", "search"]);
  });

  it("そのまま当たった候補、検索の行、揺れでだけ当たった候補の順に並べ、選んだ回数でも入れ替えない", () => {
    const tabs = [tab(1, "資料 打ち合わせ"), fakeTab({ id: 2, title: "Docs", url: "https://d.test/x資料-打合せ" })];
    const now = Date.now();
    const usage = { "url:https://site1.test/": { count: 100, lastUsed: now } };
    assert.deepEqual(rankResults("資料 打合せ", { t, tabs, usage, now }).map((item) => item.key), ["tab:2", "search", "tab:1"]);
  });

  it("URL として開ける入力でも、揺れでだけ当たった候補は一番下に出す", () => {
    const keysOf = rankResults("https://打合せ", { t, tabs: [tab(1, "https://打ち合わせ")] }).map((item) => item.key);
    assert.deepEqual(keysOf, ["url", "search", "tab:1"]);
  });

  it("同じ URL なら、そのまま当たった行を残す", () => {
    const tabs = [tab(1, "打ち合わせ")];
    const favorites = [{ title: "打ち合わせ", url: "https://f.test/", keywords: [] }];
    const history = [{ id: "5", title: "打合せ", url: "https://site1.test/" }, { id: "6", title: "打合せ", url: "https://f.test/" }];
    assert.deepEqual(keys("打合せ", { tabs, favorites, history }), ["history:5", "history:6"]);
  });

  it("揺れで当たった語は 20 点に欄の重みを掛け、ほかの語と平均する", () => {
    const score = (query: string, title: string, groupTitle?: string) => rankResults(query, { t, tabs: [{ ...tab(1, title), groupTitle }] }).find((item) => item.kind === "tab")?.score;
    assert.equal(score("打合せ", "打ち合わせ"), 20);
    assert.equal(score("打合せ", "資料", "打ち合わせ"), 16);
    assert.equal(score("資料 打合せ", "資料 打ち合わせ"), 50);
    // 空白が続いても、語と送り仮名を落とした形の対応はずれない
    assert.equal(score("資料  打合せ", "資料 打ち合わせ"), 50);
  });

  it("scoreFields は揺れを見ない", () => {
    assert.equal(scoreFields("打合せ", [{ text: "打ち合わせ" }]), 0);
  });
});
