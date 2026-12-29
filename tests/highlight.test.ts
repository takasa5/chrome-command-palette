// 候補の行のうち、入力に当たった部分の探し方を確かめる
import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { highlightRow, type TextPart } from "../extension/highlight.ts";
import { prepareQuery, type Item } from "../extension/search.ts";

// 当たった部分を [ ] で囲んだ文字にする
const mark = (parts: { text: string; hit: boolean }[]) => parts.map(({ text, hit }) => (hit ? `[${text}]` : text)).join("");
const highlightParts = (text: string, query: string): TextPart[] => highlightRow({ kind: "bookmark", title: text, subtitle: "" } as Item, prepareQuery(query), true).title;
const marked = (text: string, query: string) => mark(highlightParts(text, query));

describe("入力の語をそのまま含む行", () => {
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

  it("300 文字より後ろは探さず、そのまま残す", () => {
    assert.deepEqual(highlightParts(`${"x".repeat(297)}git`, "git"), [{ text: "x".repeat(297), hit: false }, { text: "git", hit: true }]);
    assert.deepEqual(highlightParts(`${"x".repeat(300)}git`, "git"), [{ text: `${"x".repeat(300)}git`, hit: false }]);
  });
});

describe("送り仮名の揺れで当たった行", () => {
  it("送り仮名を含めて囲み、続く助詞は囲まない", () => {
    assert.equal(marked("打ち合わせ", "打合せ"), "[打ち合わせ]");
    assert.equal(marked("次回の打ち合わせの記録", "打合せ"), "次回の[打ち合わせ]の記録");
    assert.equal(marked("引っ越しから半年", "引越"), "[引っ越し]から半年");
    assert.equal(marked("打合わせでは", "打ち合せ"), "[打合わせ]では", "4 文字以上続くひらがなは送り仮名として落とさないが、囲む");
    assert.equal(marked("取り組みと取組み", "取組"), "取り組みと[取組]み", "そのまま含むなら、揺れは探さない");
  });

  it("漢字で終わる語は、すぐ後ろの漢字の送り仮名まで広げない", () => {
    assert.equal(marked("打ち合わせ室の鍵", "打合せ室"), "[打ち合わせ室]の鍵");
    assert.equal(marked("打ち合わせメモの束", "打合せメモ"), "[打ち合わせメモ]の束");
    assert.equal(marked("打ち合室わせ", "打合"), "[打ち合]室わせ");
  });

  it("何度も出てくれば、すべて囲む", () => {
    assert.equal(marked("打ち合わせ、打ち合せ", "打合わせ"), "[打ち合わせ]、[打ち合せ]");
  });

  it("全角半角が違っても、元の文字の位置を囲む", () => {
    assert.equal(marked("㈱山田 打ち合わせ ﾒﾓ", "打合せ メモ"), "㈱山田 [打ち合わせ] [ﾒﾓ]");
  });

  it("語ごとに、そのまま含むか揺れかを選ぶ", () => {
    assert.equal(marked("打ち合わせの議事録", "議事録 打合せ"), "[打ち合わせ]の[議事録]");
  });
});

describe("打ち間違いや略し打ちで当たった行", () => {
  const row = (query: string, title: string, subtitle = "") => {
    const parts = highlightRow({ kind: "bookmark", title, subtitle, fuzzy: true } as Item, prepareQuery(query), true);
    return [mark(parts.title), mark(parts.subtitle)];
  };

  it("打ち間違いは、入力に一番近い部分を囲む", () => {
    for (const query of ["gihtub", "githb", "gthub", "githhub", "githubb", "guthub", "hithub"]) assert.equal(row(query, "My GitHub - issues")[0], "My [GitHub] - issues", query);
    assert.equal(row("サーバ手順", "社内サーバー手順の一覧")[0], "社内[サーバー手順]の一覧");
    assert.equal(row("gihtub pull", "GitHub pull requests")[0], "[GitHub pull] requests");
  });

  it("違う文字の数が同じか少ない部分のうち、入力と揃うところまでを囲む", () => {
    assert.equal(row("githubs", "My GitHub docs")[0], "My [GitHub] docs", "後ろに同じ文字があっても、違いが増えるなら広げない");
    assert.equal(row("abxy", "zaxy")[0], "z[axy]", "入れ替わりは、2 文字とも揃うときだけ");
  });

  it("ホスト名も囲み、URL の残りは囲まない", () => {
    assert.deepEqual(row("gihtub", "GitHub", "github.com/github"), ["[GitHub]", "[github].com/github"]);
  });

  it("ホスト名だけが近ければ、似ていないタイトルは囲まない", () => {
    assert.deepEqual(row("gihtub", "料理のレシピ", "github.com/a"), ["料理のレシピ", "[github].com/a"]);
    assert.deepEqual(row("gihtub", "gitlub", "github.com"), ["gitlub", "[github].com"], "より近いほうだけ");
  });

  it("違いが多すぎれば囲まない", () => {
    assert.deepEqual(row("abcde", "abxyz", "abxyz"), ["abxyz", "abxyz"]);
    assert.deepEqual(row("abcde", "abcxy", ""), ["[abc]xy", ""], "5 文字なら 2 文字の違いまで");
    assert.deepEqual(row("abcd", "", ""), ["", ""]);
  });

  it("略し打ちは、拾った文字を囲む", () => {
    assert.deepEqual(row("ghpr", "GitHub Pull Requests", "example.com"), ["[G]it[H]ub [P]ull [R]equests", "example.com"]);
    assert.deepEqual(row("gco", "料理のレシピ", "github.com/gco"), ["料理のレシピ", "[g]ithub.[co]m/gco"]);
  });
});

describe("打ち間違いで当たったコマンドの行", () => {
  const row = (query: string, title: string, subtitle = "") => {
    const parts = highlightRow({ kind: "command", title, subtitle, fuzzy: true } as Item, prepareQuery(query), true);
    return [mark(parts.title), mark(parts.subtitle)];
  };

  it("語ごとに、打ち間違いの部分かそのまま含む部分を囲む", () => {
    assert.deepEqual(row("tab dupliacte", "Close Duplicate Tabs", "tab duplicate"), ["Close [Duplicate] [Tab]s", "[tab] [duplicate]"]);
    assert.deepEqual(row("グリープ", "Group Tab", "タブをグループに入れる"), ["Group Tab", "タブを[グループ]に入れる"]);
    assert.deepEqual(row("abcde", "abcde abcxde")[0], "[abcde] abcxde", "そのまま含むなら、打ち間違いは探さない");
  });
});

describe("意味の近さで出したタブの行", () => {
  it("意味の近い語だけを囲み、入力の語や URL は囲まない", () => {
    const item = { kind: "tab", title: "Cheap Flights to Kyoto、ホテル", subtitle: "to.example", similar: true, similarWords: ["Flights", "ホテル"] } as Item;
    const { title, subtitle } = highlightRow(item, prepareQuery("trip to"), true);
    assert.equal(mark(title), "Cheap [Flights] to Kyoto、[ホテル]");
    assert.deepEqual(subtitle, [{ text: "to.example", hit: false }]);
  });
});

describe("highlightRow", () => {
  const row = (kind: Item["kind"], key = "key") => {
    const { title, subtitle } = highlightRow({ kind, key, title: "git の行", subtitle: "github.com" } as Item, prepareQuery("git"), true);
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

  it("設定でオフなら、どの当たり方の行も強調しない", () => {
    const rows = [{ kind: "bookmark" }, { kind: "command", fuzzy: true }, { kind: "bookmark", fuzzy: true }, { kind: "tab", similarWords: ["git"] }];
    for (const extra of rows) {
      const item = { title: "git の行", subtitle: "github.com", ...extra } as Item;
      assert.deepEqual(highlightRow(item, prepareQuery("git"), false), { title: [{ text: "git の行", hit: false }], subtitle: [{ text: "github.com", hit: false }] });
    }
  });
});
