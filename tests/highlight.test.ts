// 候補の行のうち、入力に当たった部分の探し方を確かめる
import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { highlightParts as partsOf, highlightRow, highlightTokens } from "../extension/highlight.ts";
import type { Item } from "../extension/search.ts";

// 当たった部分を [ ] で囲んだ文字にする
const mark = (parts: { text: string; hit: boolean }[]) => parts.map(({ text, hit }) => (hit ? `[${text}]` : text)).join("");
const highlightParts = (text: string, query: string) => partsOf(text, highlightTokens(query));
const marked = (text: string, query: string) => mark(highlightParts(text, query));

describe("highlightTokens", () => {
  it("正規化して語に分け、空の語は含めない", () => {
    assert.deepEqual(highlightTokens(" ＧＩＴ  カタカナ "), ["git", "かたかな"]);
    for (const query of ["", "  "]) assert.deepEqual(highlightTokens(query), []);
  });
});

describe("highlightParts", () => {
  it("大文字小文字を区別せず、当たった部分をすべて囲む", () => {
    assert.equal(marked("GitHub - github docs", "github"), "[GitHub] - [github] docs");
  });

  it("空白で分けた語をそれぞれ囲み、間の空白は囲まない", () => {
    assert.equal(marked("Pull requests - GitHub", " git  pull requests "), "[Pull] [requests] - [Git]Hub");
    assert.equal(marked("pull requests", "lre"), "pull requests");
  });

  it("重なったり隣り合ったりする部分は 1 つにまとめる", () => {
    assert.deepEqual(highlightParts("abcde", "abc bcd"), [{ text: "abcd", hit: true }, { text: "e", hit: false }]);
    assert.deepEqual(highlightParts("xaaa", "aa"), [{ text: "x", hit: false }, { text: "aaa", hit: true }]);
  });

  it("入力が空か当たらなければ、分けずに返す", () => {
    for (const query of ["", "  ", "xyz"]) assert.deepEqual(highlightParts("GitHub", query), [{ text: "GitHub", hit: false }]);
    assert.deepEqual(highlightParts("", "git"), []);
  });

  it("全角半角、カタカナとひらがなの違いがあっても、元の文字を囲む", () => {
    assert.equal(marked("ＧｉｔＨｕｂ の使い方", "hub"), "Ｇｉｔ[Ｈｕｂ] の使い方");
    assert.equal(marked("社内シークレット集", "しーくれっと"), "社内[シークレット]集");
  });

  it("正規化で文字数が変わっても、位置がずれない", () => {
    assert.equal(marked("㈱山田の議事録", "山田"), "㈱[山田]の議事録");
    assert.equal(marked("㈱山田", "株"), "[㈱]山田");
    assert.equal(marked("ﾊﾞｯｸｱｯﾌﾟの手順", "ばっくあっぷ"), "[ﾊﾞｯｸｱｯﾌﾟ]の手順");
    assert.equal(marked("カ\u3099イド 入門", "がいど"), "[カ\u3099イド] 入門");
    assert.equal(marked("😀 絵文字", "絵文字"), "😀 [絵文字]");
  });

  it("改行を含む文字でも、元の文字を落とさない", () => {
    assert.equal(marked("a\nb", "b"), "a\n[b]");
  });

  it("送り仮名の揺れや打ち間違いで当たった候補は囲まない", () => {
    assert.equal(marked("打ち合わせ", "打合せ"), "打ち合わせ");
    assert.equal(marked("GitHub", "gihtub"), "GitHub");
  });

  it("300 文字より後ろは探さず、そのまま残す", () => {
    assert.deepEqual(highlightParts(`${"x".repeat(297)}git`, "git"), [{ text: "x".repeat(297), hit: false }, { text: "git", hit: true }]);
    assert.deepEqual(highlightParts(`${"x".repeat(300)}git`, "git"), [{ text: `${"x".repeat(300)}git`, hit: false }]);
  });
});

describe("highlightRow", () => {
  const row = (kind: Item["kind"], key = "key") => {
    const { title, subtitle } = highlightRow({ kind, key, title: "git の行", subtitle: "github.com" } as Item, ["git"]);
    return [mark(title), mark(subtitle)];
  };

  it("当たった候補の行は、タイトルとその下の行の両方を強調する", () => {
    for (const kind of ["tab", "bookmark", "history", "closedTab", "deviceTab", "favorite", "folder", "command", "space", "readingList", "tabGroup", "window"] as const) {
      assert.deepEqual(row(kind), ["[git] の行", "[git]hub.com"], kind);
    }
  });

  it("入力した文字をそのまま入れた行は強調しない", () => {
    for (const kind of ["url", "search", "siteSearch", "spaceSave"] as const) assert.deepEqual(row(kind), ["git の行", "github.com"], kind);
    assert.deepEqual(row("tabGroup", "tabGroup:new"), ["git の行", "github.com"]);
  });
});
