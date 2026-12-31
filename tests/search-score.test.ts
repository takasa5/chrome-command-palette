// search.ts の点数と URL の判定の境目を確かめる
import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { translator } from "./support/i18n.ts";
import { fakeTab } from "./support/fakes.ts";
import { rankResults, scoreFields, stripUrl, toUrl, type Sources } from "../extension/search.ts";
import type { Usage } from "../extension/usage.ts";

const score = (query: string, ...texts: string[]) => scoreFields(query, texts.map((text) => ({ text })));

describe("scoreFields の点数", () => {
  it("欄全体と一致すれば 100、欄の先頭と一致すれば 90", () => {
    assert.equal(score("abc", "abc"), 100);
    assert.equal(score("abc", "abcdef"), 90);
  });

  it("語の先頭で当たれば 60、語の途中なら 40", () => {
    assert.equal(score("bar", "foo bar"), 60);
    assert.equal(score("bar", "foobar"), 40);
    // 数字や文字のあとは語の途中
    assert.equal(score("bar", "2bar"), 40);
    assert.equal(score("bar", "ébar"), 40);
  });

  it("最初の一致が語の途中でも、あとに語の先頭の一致があれば 60", () => {
    assert.equal(score("bar", "foobar bar"), 60);
  });

  it("あいまい一致は 2 文字以上の語で、fuzzy のときだけ 30", () => {
    assert.equal(scoreFields("ac", [{ text: "abc" }], { fuzzy: true }), 30);
    assert.equal(scoreFields("ac", [{ text: "abc" }]), 0);
    assert.equal(scoreFields("ca", [{ text: "abc" }], { fuzzy: true }), 0);
  });

  it("複数の語は、語ごとの一番よい点数の平均", () => {
    assert.equal(score("foo bar", "foo", "xbar"), 60);
    // 空白が続いても空の語は数えない
    assert.equal(score("foo  bar", "a foo bar"), 60);
  });

  it("重みを掛け、欄ごとの一番よい点数を使う", () => {
    assert.equal(scoreFields("abc", [{ text: "abc", weight: 0.5 }]), 50);
    assert.equal(scoreFields("abc", [{ text: "abc", weight: 0.5 }, { text: "abcdef" }]), 90);
  });

  it("空の入力は 0", () => {
    assert.equal(score("", "abc"), 0);
    assert.equal(score("  ", "abc"), 0);
  });
});

describe("stripUrl", () => {
  it("先頭のスキームと www. を大文字小文字を問わず外す", () => {
    assert.equal(stripUrl("HTTPS://WWW.Example.com/a"), "Example.com/a");
    assert.equal(stripUrl("chrome-extension://abc/x"), "abc/x");
  });

  it("途中の URL は外さない", () => {
    assert.equal(stripUrl("see https://x.com"), "see https://x.com");
  });

  it("URL がなければ空文字", () => {
    assert.equal(stripUrl(undefined), "");
  });
});

describe("toUrl の境目", () => {
  it("URL らしい入力だけを変換する", () => {
    assert.equal(toUrl("example.com/path"), "https://example.com/path");
    assert.equal(toUrl("localhost:3000"), "http://localhost:3000");
    assert.equal(toUrl("chrome://flags"), "chrome://flags");
    assert.equal(toUrl("new window"), null);
    assert.equal(toUrl("javascript:alert(1)"), null);
  });

  it("前後の空白は外し、途中に空白があれば URL にしない", () => {
    assert.equal(toUrl(" example.com "), "https://example.com");
    assert.equal(toUrl("https://a.test/ b"), null);
    assert.equal(toUrl("   "), null);
  });

  it("スキームは大文字でもよいが、先頭になければ URL にしない", () => {
    assert.equal(toUrl("HTTP://X"), "HTTP://X");
    assert.equal(toUrl("1http://x"), null);
  });

  it("localhost と IP アドレスは http にする", () => {
    assert.equal(toUrl("localhost"), "http://localhost");
    assert.equal(toUrl("LOCALHOST"), "http://LOCALHOST");
    assert.equal(toUrl("localhost/abc"), "http://localhost/abc");
    assert.equal(toUrl("192.168.10.1:8080"), "http://192.168.10.1:8080");
    assert.equal(toUrl("1234.1.1.1"), null);
    assert.equal(toUrl("localhost:abc"), null);
  });

  it("ドメインらしい入力は https にする", () => {
    assert.equal(toUrl("Example.COM"), "https://Example.COM");
    assert.equal(toUrl("example.com:80"), "https://example.com:80");
    assert.equal(toUrl("example.com:8080/abc"), "https://example.com:8080/abc");
    assert.equal(toUrl("example.com:abc"), null);
    assert.equal(toUrl("a/b.com"), null);
  });
});

describe("rankResults の URL の項目", () => {
  const t = translator("ja");
  const kinds = (query: string, titles: string[]) =>
    rankResults(query, { t, tabs: titles.map((title, i) => fakeTab({ id: i + 1, title, url: `https://site${i}.test/` })) }).map((item) => item.title);

  it("URL の項目より点数の高い候補のすぐ後ろに入れる", () => {
    const titles = kinds("example.com", ["my example.com notes", "example.com", "example.com docs"]);
    assert.deepEqual(titles.slice(0, 5), ["example.com", "example.com docs", t("openUrl", "https://example.com"), t("searchFor", "example.com"), "my example.com notes"]);
  });

  it("どの候補も URL の項目より高ければ、検索の項目の前に入れる", () => {
    const titles = kinds("example.com", ["example.com"]);
    assert.deepEqual(titles, ["example.com", t("openUrl", "https://example.com"), t("searchFor", "example.com")]);
  });
});

describe("rankResults の検索の行", () => {
  const t = translator("ja");
  const titles = (query: string, sources: Omit<Sources, "t"> & { usage?: Usage; now?: number }) => rankResults(query, { t, ...sources }).map((item) => item.title);
  const search = t("searchFor", "github");

  it("タイトルが入力で始まる候補の下、途中や URL で当たった候補の上に出す", () => {
    const history = [
      { id: "1", title: "takasa5/repo · GitHub", url: "https://github.com/takasa5/repo", visitCount: 50 },
      { id: "2", title: "GitHub Docs", url: "https://docs.github.com/" },
    ];
    assert.deepEqual(titles("github", { history }), ["GitHub Docs", search, "takasa5/repo · GitHub"]);
  });

  it("点数がちょうど 80 の候補は検索の行より上に出す", () => {
    // 2 語の平均 70 点 + タブ 2 点 + 3 回選んだボーナス 8 点。
    const url = "https://a.test/";
    const usage = { [`url:${url}`]: { count: 3, lastUsed: 0 } };
    const tabs = [fakeTab({ id: 1, title: "foo x bar", url }), fakeTab({ id: 2, title: "bar foo", url: "https://b.test/" }), fakeTab({ id: 3, title: "foo bar", url: "https://c.test/" })];
    assert.deepEqual(titles("foo bar", { tabs, usage, now: 0 }), ["foo bar", "foo x bar", t("searchFor", "foo bar"), "bar foo"]);
  });

  it("どの候補も弱い当たり方なら、一番上の候補の次に出す", () => {
    const tabs = [fakeTab({ id: 1, title: "My GitHub", url: "https://a.test/" }), fakeTab({ id: 2, title: "Old GitHub", url: "https://b.test/" })];
    assert.deepEqual(titles("github", { tabs }), ["My GitHub", search, "Old GitHub"]);
  });
});

describe("rankResults の同点の並び", () => {
  it("点数が同じ履歴は、訪れた回数の多いほうを上に出す", () => {
    const t = translator("ja");
    const history = [
      { id: "1", title: "foo a", url: "https://a.test/", visitCount: 1 },
      { id: "2", title: "foo b", url: "https://b.test/", visitCount: 5 },
    ];
    const urls = rankResults("foo", { t, history }).map((item) => item.url);
    assert.deepEqual(urls.slice(0, 2), ["https://b.test/", "https://a.test/"]);
  });
});
