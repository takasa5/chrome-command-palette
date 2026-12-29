// 打ち間違いや略し打ちで当たるページを探し、候補の下に足すことを確かめる
import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { addFuzzyPages, findFuzzyPages, fuzzyCandidates, type FuzzySources } from "../extension/fuzzy.ts";
import { flattenBookmarks, isAdded, normalize, withHistorySearchText, withSearchText, type Item } from "../extension/search.ts";
import { similarCandidates } from "../extension/similar-tabs.ts";
import { fakeBookmark, fakeItem, fakeTab } from "./support/fakes.ts";

const tab = (id: number, title: string, url = `https://site${id}.test/`) => fakeTab({ id, title, url });
const row = (kind: Item["kind"], url?: string) => fakeItem({ kind, key: `${kind}:${url}`, url } as Partial<Item>);

function sources({ tabs = [], bookmarks = [], history = [] }: { tabs?: ReturnType<typeof tab>[]; bookmarks?: { id: string; title: string; url?: string }[]; history?: chrome.history.HistoryItem[] }): FuzzySources {
  return { tabs: withSearchText(tabs), bookmarks: flattenBookmarks(bookmarks.map(fakeBookmark), 2), history: withHistorySearchText(history) };
}
const find = (query: string, from: FuzzySources) => findFuzzyPages(normalize(query), fuzzyCandidates([], from), () => true, async () => {});
async function findTitles(query: string, ...titles: string[]) {
  const keys = await find(query, sources({ tabs: titles.map((title, i) => tab(i, title)) }));
  return keys?.map((key) => titles[Number(key.replace("tab:", ""))]);
}

describe("打ち間違い", () => {
  it("文字の入れ替わり、抜け、余り、違いがあっても当たる", async () => {
    for (const query of ["gihtub", "githb", "githhub", "guthub"]) assert.deepEqual(await findTitles(query, "GitHub", "料理のレシピ"), ["GitHub"], query);
    assert.deepEqual(await findTitles("gmial", "受信トレイ - Gmail"), ["受信トレイ - Gmail"], "5 文字の入れ替わり");
  });

  it("日本語の長音の抜けや 1 字違いでも当たる", async () => {
    assert.deepEqual(await findTitles("サーバ手順", "社内サーバー手順"), ["社内サーバー手順"]);
    assert.deepEqual(await findTitles("カランダー", "カレンダー"), ["カレンダー"]);
  });

  it("4 文字から探し、3 文字では探さない", async () => {
    assert.deepEqual(await findTitles("jsom", "x json"), ["x json"]);
    assert.deepEqual(await findTitles("jsn", "x json"), []);
  });

  it("長いタイトルの後ろのほうでも当たる", async () => {
    const title = `${"長い前置き ".repeat(30)}GitHub`;
    assert.deepEqual(await findTitles("gihtub", title), [title]);
  });

  it("違いの少ないものから並べる", async () => {
    assert.deepEqual(await findTitles("gihtub", "Gihtuc", "GitHub"), ["Gihtuc", "GitHub"]);
    assert.deepEqual(await findTitles("gihtub", "GitHub", "Gihtuc"), ["Gihtuc", "GitHub"]);
  });
});

describe("件数や入力が長いとき", () => {
  const many = sources({ tabs: Array.from({ length: 2000 }, (_, i) => tab(i, i === 0 ? "GitHub" : i === 1000 ? "Gihtuc" : i === 1999 ? "Gihtub Gihtuc" : "料理")) });
  const pages = fuzzyCandidates([], many);

  it("1000 件ごとに間を空け、全体で違いの少ない順に並べる", async () => {
    // 読んだページを数え、間を空けるたびに何件まで調べたかを残す。
    const read = new Set<string>();
    const watched = pages.map((page) => ({ ...page, get title() { read.add(page.row.key); return page.title; } }));
    const progress: number[] = [];
    const found = await findFuzzyPages("gihtub", watched, () => true, async () => void progress.push(read.size));
    assert.deepEqual(found, ["tab:1999", "tab:1000", "tab:0"]);
    assert.deepEqual(progress, [1000, 2000]);
  });

  it("間に入力が変わったら、残りを調べずに null を返す", async () => {
    let pauses = 0;
    const pause = async () => {
      await new Promise((resolve) => setTimeout(resolve));
      pauses++;
    };
    assert.equal(await findFuzzyPages("gihtub", pages, () => pauses < 1, pause), null);
    assert.equal(pauses, 1);
  });

  it("20 文字までの入力だけ打ち間違いを探す", async () => {
    const title = "x abcdefghijklmnopqrst";
    assert.deepEqual(await findTitles("abcdefghijklmnopqrsz", title), [title]);
    assert.deepEqual(await findTitles("abcdefghijklmnopqrstz", title), []);
  });
});

describe("略し打ち", () => {
  it("文字が早く出そろうページを先に出す", async () => {
    assert.deepEqual(await findTitles("ghpr", "GitHub pulls requests", "GitHub pull requests"), ["GitHub pull requests", "GitHub pulls requests"]);
  });

  it("先頭の文字が同じで、順に拾えるタイトルに当たる", async () => {
    assert.deepEqual(await findTitles("ghpr", "GitHub - Pull requests", "Pull requests - GitHub"), ["GitHub - Pull requests"]);
    assert.deepEqual(await findTitles("gml", "Gmail", "Gm", "My Gmail"), ["Gmail"]);
  });

  it("同じ文字の繰り返しは、その数だけ拾う", async () => {
    assert.deepEqual(await findTitles("goo", "Gaol", "Gaolo"), ["Gaolo"]);
  });

  it("3 文字から探し、2 文字では探さない", async () => {
    assert.deepEqual(await findTitles("gm", "Gxm"), []);
  });

  it("入力の 4 倍の長さまでに出そろわなければ当たらない", async () => {
    assert.deepEqual(await findTitles("abc", `ab${"-".repeat(9)}c`, `ab${"-".repeat(10)}c`), [`ab${"-".repeat(9)}c`]);
  });

  it("短い範囲で出そろうものから並べ、打ち間違いより上に出す", async () => {
    assert.deepEqual(await findTitles("gthb", "x gthc", "G-i-t-h-u-b", "GitHub"), ["GitHub", "G-i-t-h-u-b", "x gthc"]);
  });
});

describe("探すページ", () => {
  it("URL はホスト名だけを調べる", async () => {
    const tabs = [tab(1, "a", "https://www.github.com/x"), tab(2, "b", "https://x.test/github")];
    assert.deepEqual(await find("gihtub", sources({ tabs })), ["tab:1"]);
    assert.deepEqual(await find("ghb", sources({ tabs })), ["tab:1"]);
  });

  it("タブ、ブックマーク、履歴の順に探し、同じ URL は 1 つにまとめ、URL のないフォルダや履歴は除く", async () => {
    const from = sources({
      tabs: [tab(1, "GitHub", "https://a.test/"), tab(2, "GitHub", "https://a.test/")],
      bookmarks: [{ id: "3", title: "GitHub", url: "https://a.test/" }, { id: "4", title: "GitHub", url: "https://b.test/" }, { id: "5", title: "GitHub" }],
      history: [{ id: "6", title: "GitHub", url: "https://b.test/" }, { id: "7", title: "GitHub", url: "https://c.test/" }, { id: "8", title: "GitHub" }],
    });
    assert.deepEqual(await find("gihtub", from), ["tab:1", "bookmark:4", "history:7"]);
  });

  it("5 件まで返し、略し打ちと打ち間違いの両方で当たっても 1 回だけ返す", async () => {
    assert.equal((await findTitles("gthb", ...Array.from({ length: 7 }, (_, i) => `GitHub ${i}`)))?.length, 5);
    assert.deepEqual(await findTitles("gthub", "GitHub"), ["GitHub"]);
  });

  it("直接当たったページが 5 件以上あれば探さない。コマンド、URL を開く行、検索の行、足した行は数えない", () => {
    const from = sources({ tabs: [tab(1, "GitHub")] });
    const pages = ["a", "b", "c", "d"].map((url) => row("history", url));
    const others = [row("command"), row("url", "u"), row("search"), { ...row("tab", "s"), similar: true } as Item, { ...row("tab", "f"), fuzzy: true }];
    assert.equal(fuzzyCandidates([...pages, ...others], from).length, 1);
    assert.equal(fuzzyCandidates([...pages, row("bookmark", "e")], from).length, 0);
  });

  it("直接当たって出ているページは除き、前に足した行のページは除かない", () => {
    const from = sources({ tabs: [tab(1, "GitHub"), tab(2, "GitHub"), tab(3, "GitHub")] });
    const results = [row("history", "https://site1.test/"), { ...row("tab", "https://site2.test/"), fuzzy: true }, { ...row("tab", "https://site3.test/"), similar: true } as Item];
    assert.deepEqual(fuzzyCandidates(results, from).map((page) => page.row.key), ["tab:2", "tab:3"]);
  });
});

describe("候補に足す", () => {
  const from = sources({
    tabs: [tab(1, "GitHub", "https://github.com/")],
    history: [{ id: "2", title: "", url: "https://www.gitlab.com/x", visitCount: 3 }],
  });

  it("もとの候補の下に、渡した順で足す", () => {
    const results = [row("search")];
    assert.deepEqual(addFuzzyPages(results, from, ["history:2", "tab:1"]), [
      results[0],
      { kind: "history", key: "history:2", title: "https://www.gitlab.com/x", subtitle: "gitlab.com/x", url: "https://www.gitlab.com/x", visitCount: 3, fuzzy: true },
      { kind: "tab", key: "tab:1", title: "GitHub", subtitle: "github.com/", url: "https://github.com/", tab: from.tabs[0], fuzzy: true },
    ]);
  });

  it("なくなったページと、直接当たって出ているページは足さない", () => {
    const results = [row("history", "https://github.com/")];
    assert.deepEqual(addFuzzyPages(results, from, ["tab:1", "tab:9"]), results);
    assert.equal(addFuzzyPages(results, from, []), results);
  });

  it("足した行は、意味の近いタブを探すときに当たったページと数えないが、同じページは重ねて出さない", () => {
    const added = Array.from({ length: 5 }, (_, i) => ({ ...row("tab", `https://site${i}.test/`), fuzzy: true }));
    assert.ok(added.every(isAdded));
    assert.deepEqual(similarCandidates(added, { tabs: [tab(1, "a"), tab(9, "b")], history: [] }).tabs.map(({ key }) => key), ["tab:9"]);
  });
});
