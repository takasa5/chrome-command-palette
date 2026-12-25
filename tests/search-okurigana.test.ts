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

  it("揺れで当たった語は 20 点に欄の重みを掛け、ほかの語と平均する", () => {
    const score = (query: string, title: string, groupTitle?: string) => rankResults(query, { t, tabs: [{ ...tab(1, title), groupTitle }] })[0].score;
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
