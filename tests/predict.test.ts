// 入力の続きの予測を確かめる
import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { predictNext, type PredictionSources } from "../extension/predict.ts";

const titled = (...titles: string[]) => titles.map((title) => ({ title }));
const fromBookmarks = (query: string, ...titles: string[]) => predictNext(query, { bookmarks: titled(...titles) });

describe("続きの切り出し方", () => {
  it("語を打ち終えていれば次の語を、途中なら残りを返す", () => {
    assert.equal(fromBookmarks("command", "Command Palette Guide"), " palette");
    assert.equal(fromBookmarks("command ", "Command Palette Guide"), "palette");
    assert.equal(fromBookmarks("comm", "Command Palette Guide"), "and");
    assert.equal(fromBookmarks("  command   pal", "Command Palette Guide"), "ette");
  });

  it("名前の途中の語からでも続ける", () => {
    assert.equal(fromBookmarks("palette", "Command Palette Guide"), " guide");
  });

  it("名前の最後まで打ったら予測しない", () => {
    assert.equal(fromBookmarks("guide", "Command Palette Guide"), "");
    assert.equal(fromBookmarks("guide ", "Command Palette Guide"), "");
  });

  it("語の途中に当たるものは飛ばし、後ろにある語の先頭を使う", () => {
    assert.equal(fromBookmarks("hub", "GitHub Actions"), "");
    assert.equal(fromBookmarks("hub", "GitHub Hub Actions"), " actions");
  });

  it("記号で区切られた先は続きとみなさず、ほかの場所を探す", () => {
    assert.equal(fromBookmarks("inbox", "Inbox (3)"), "");
    assert.equal(fromBookmarks("gmail", "Gmail - Inbox"), "");
    assert.equal(fromBookmarks("gmail", "Gmail: Gmail Help"), " help");
  });

  it("ハイフンや下線でつないだ名前は、空白で分けた語として続ける", () => {
    assert.equal(fromBookmarks("command", "takasa5/chrome-command-palette"), " palette");
    assert.equal(fromBookmarks("command-p", "command_palette"), "alette");
  });

  it("空白が続くタイトルや、全角の文字でも続ける", () => {
    assert.equal(fromBookmarks("command", "Command \n Palette"), " palette");
    assert.equal(fromBookmarks("command palette", "Command  Palette  Guide"), " guide");
    assert.equal(fromBookmarks("command", "　Ｃｏｍｍａｎｄ　Ｐａｌｅｔｔｅ"), " palette");
  });

  it("日本語は語の切れ目まで続け、カタカナとひらがなを区別しない", () => {
    assert.equal(fromBookmarks("京都", "京都旅行ガイド"), "旅行");
    assert.equal(fromBookmarks("こまんど", "コマンド パレット"), " パレット");
  });

  it("続きがひらがなだけなら、次の語まで含める", () => {
    assert.equal(fromBookmarks("京都", "京都の旅行"), "の旅行");
    assert.equal(fromBookmarks("京都", "京都から東京"), "から東京");
    assert.equal(fromBookmarks("京都", "京都巡り旅行"), "巡り");
    assert.equal(fromBookmarks("京都", "京都お寺巡り"), "お寺");
    assert.equal(fromBookmarks("京都", "京都の (仮)"), "の");
    assert.equal(fromBookmarks("京都", "京都の"), "の");
  });

  it("大文字を打っているときだけ、元の大文字を残す", () => {
    assert.equal(fromBookmarks("Command", "Command Palette"), " Palette");
    assert.equal(fromBookmarks("git", "GitHub"), "hub");
    assert.equal(fromBookmarks("Git", "GitHub"), "Hub");
  });
});

describe("予測しない入力と名前", () => {
  it("1 文字では予測せず、2 文字から予測する", () => {
    assert.equal(fromBookmarks("", "Command"), "");
    assert.equal(fromBookmarks("c ", "C Language"), "");
    assert.equal(fromBookmarks("co", "Command"), "mmand");
  });

  it("URL がそのままタイトルになったページは使わない", () => {
    assert.equal(fromBookmarks("example", "https://a.test/example page"), "");
  });

  it("小文字にすると長さが変わる文字を含む名前は使わない", () => {
    assert.equal(fromBookmarks("a b", "İ a b c"), "");
  });

  it("長いタイトルは先頭の 300 文字だけを見る", () => {
    const pad = (length: number) => `${"x".repeat(length - 1)} `;
    assert.equal(fromBookmarks("command", `${pad(285)}Command Palette`), " palette");
    assert.equal(fromBookmarks("command", `${pad(300)}Command Palette`), "");
  });

  it("名前のないもの、元になる一覧がないときは予測しない", () => {
    assert.equal(predictNext("command", { tabs: [{}] }), "");
    assert.equal(predictNext("command", { tabs: undefined }), "");
    assert.equal(predictNext("command", {}), "");
  });
});

describe("複数の語", () => {
  it("入力がそのまま出てくる名前を、最後の語だけが当たる名前より優先する", () => {
    const history = [{ title: "Palette Command Runner", visitCount: 1 }];
    assert.equal(predictNext("palette command", { bookmarks: titled("Command Line for Palette"), history }), " runner");
  });

  it("そのまま出てこなければ、ほかの語もすべて含む名前から最後の語の続きを探す", () => {
    assert.equal(fromBookmarks("chrome command", "Command Palette for Chrome"), " palette");
    assert.equal(fromBookmarks("chrome command ", "Command Palette for Chrome"), "palette");
    assert.equal(fromBookmarks("chrome store command", "Command Palette for Chrome"), "");
    assert.equal(fromBookmarks("tab command", "Command Palette Beta"), "");
    assert.equal(fromBookmarks("firefox command", "Command Palette for Chrome"), "");
  });
});

describe("どの続きを選ぶか", () => {
  const next = (sources: PredictionSources) => predictNext("command", sources);

  it("履歴は、訪れた回数の多いページの続きを選ぶ", () => {
    const history = [{ title: "Command Line", visitCount: 2 }, { title: "Command Palette", visitCount: 9 }];
    assert.equal(next({ history }), " palette");
    assert.equal(next({ history: history.toReversed() }), " palette");
  });

  it("訪れた回数が分からないか 0 回の履歴からは予測しない", () => {
    assert.equal(next({ history: [{ title: "Command Line" }, { title: "Command Line", visitCount: 0 }] }), "");
  });

  it("同じ続きを持つ別の名前は、重みを足す", () => {
    const history = [{ title: "Command Line", visitCount: 7 }, { title: "Command Palette A", visitCount: 3 }, { title: "command palette B", visitCount: 3 }];
    assert.equal(next({ history }), " palette");
  });

  it("同じ名前は何度出てきても 1 回だけ、一番重いものを数える", () => {
    const page = { title: "Command Line", visitCount: 3 };
    assert.equal(next({ tabs: titled("Command Line"), history: [page, page, { title: "Command Palette", visitCount: 7 }] }), " palette");
    // 履歴の重み 4 が、後から出てくる 1 回の履歴の重みに置き換わらない。
    assert.equal(next({ bookmarks: titled("Command Palette"), history: [{ title: "Command Line", visitCount: 15 }, { title: "Command Line", visitCount: 1 }] }), " line");
  });

  it("重みが同じなら、先に出てきたものを選ぶ", () => {
    assert.equal(fromBookmarks("command", "Command Line", "Command Palette"), " line");
  });

  // 訪問 2 回（重み 1.6）、4 回（2.3）、6 回（2.8）、8 回（3.2）の履歴と比べる。
  const beats = (sources: PredictionSources, visitCount: number) => next({ ...sources, history: [{ title: "Command History", visitCount }] }) === " palette";
  it.each([
    ["お気に入り", { favorites: titled("Command Palette") }, 6, 8],
    ["スペース", { spaces: [{ name: "Command Palette" }] }, 6, 8],
    ["ブックマーク", { bookmarks: titled("Command Palette") }, 6, 8],
    ["タブ", { tabs: titled("Command Palette") }, 2, 4],
    ["コマンド", { commands: titled("Command Palette") }, 2, 4],
  ])("%s は、数回だけ訪れた履歴に勝ち、それより多く訪れた履歴に負ける", (_name, sources, wins, loses) => {
    assert.equal(beats(sources, wins), true);
    assert.equal(beats(sources, loses), false);
  });

  it("他のデバイスのタブは、2 回訪れた履歴に負ける", () => {
    assert.equal(next({ deviceTabs: titled("Command Palette") }), " palette");
    assert.equal(beats({ deviceTabs: titled("Command Palette") }, 2), false);
  });

  it("コマンドは日本語の名前からも続ける", () => {
    assert.equal(predictNext("重複", { commands: [{ title: "Close Duplicate Tabs", ja: "重複タブを閉じる" }] }), "タブ");
  });
});
