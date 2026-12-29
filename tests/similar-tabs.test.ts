import assert from "node:assert/strict";
import { test } from "vitest";
import type { TabWithId } from "../extension/ids.ts";
import type { Item } from "../extension/search.ts";
import { addSimilarPages, getSimilarTabsEnabled, similarCandidates, similarPageSearch, type SimilarFound, type SimilarRequest, type SimilarSources } from "../extension/similar-tabs.ts";
import type { SimilarPage } from "../extension/semantic.ts";
import { fakeItem, fakeTab, setChrome } from "./support/fakes.ts";

const tab = (id: number, title: string | undefined = `Tab ${id}`, url = `https://tab${id}.example/`): TabWithId => fakeTab({ id, title, url });
const page = (id: string, title: string | undefined = `Page ${id}`, url: string | undefined = `https://page${id}.example/`) => ({ id, title, url }) as chrome.history.HistoryItem;
const row = (kind: Item["kind"], url?: string, title = "") => fakeItem({ kind, url, title } as Partial<Item>);
const sources = (from: Partial<SimilarSources>): SimilarSources => ({ tabs: [], history: [], ...from });
const similar = (...keys: string[]): SimilarPage[] => keys.map((key) => ({ key, words: [`w-${key}`] }));
const found = (from: Partial<SimilarFound>): SimilarFound => ({ tabs: [], history: [], ...from });
const candidateKeys = (results: Item[], from: Partial<SimilarSources>) => {
  const { tabs, history } = similarCandidates(results, sources(from));
  return [...tabs, ...history].map(({ key }) => key);
};

test("設定は既定でオン", async () => {
  let stored = {};
  setChrome({ storage: { sync: { get: async (defaults: object) => ({ ...defaults, ...stored }) } } });
  assert.equal(await getSimilarTabsEnabled(), true);
  stored = { similarTabs: false };
  assert.equal(await getSimilarTabsEnabled(), false);
});

test("入力に当たったページが 5 件以上あれば、意味の近いページを探さない", () => {
  const pages = ["tab", "favorite", "bookmark", "history"].map((kind) => row(kind as Item["kind"]));
  const from = { tabs: [tab(1)], history: [page("1")] };
  assert.deepEqual(candidateKeys(pages, from), ["tab:1", "history:1"]);
  assert.deepEqual(similarCandidates([...pages, row("closedTab")], sources(from)), { tabs: [], history: [] });
});

test("コマンド、URL を開く行、Web 検索の行は、当たったページに数えない", () => {
  const others = ["command", "url", "search"].flatMap((kind) => [1, 2].map(() => row(kind as Item["kind"])));
  assert.deepEqual(candidateKeys(others, { tabs: [tab(1)] }), ["tab:1"]);
});

test("候補に出ているページ、同じページの 2 つ目、タイトルのないページは探さない", () => {
  const tabs = [tab(1), tab(2), tab(3, "Same", "https://tab2.example/"), tab(4, "")];
  const history = [page("1", "Shown", "https://shown.example/"), page("2"), page("3", "Same", "https://page2.example/"), page("4", ""), { id: "5", title: "No URL" } as chrome.history.HistoryItem];
  assert.deepEqual(candidateKeys([row("history", "https://tab1.example/"), row("bookmark", "https://shown.example/")], { tabs, history }), ["tab:2", "history:2"]);
});

test("開いているタブと同じ URL かタイトルの履歴と、同じタイトルの履歴の 2 つ目は探さない。同じタイトルのタブは探す", () => {
  const tabs = [tab(1, "Kyoto"), tab(2, "Kyoto")];
  const history = [page("1", "Old title", "https://tab1.example/"), page("2", "Kyoto"), page("3", "Osaka"), page("4", "Osaka"), page("5", "Nara")];
  assert.deepEqual(candidateKeys([row("bookmark", "https://nara.example/", "Nara")], { tabs, history }), ["tab:1", "tab:2", "history:3"]);
});

test("別の名前のブックマークとして出ている開いたタブとも、同じタイトルの履歴は探さない", () => {
  const from = { tabs: [tab(1, "Kyoto")], history: [page("1", "Kyoto")] };
  assert.deepEqual(candidateKeys([row("bookmark", "https://tab1.example/", "My trip")], from), []);
});

test("履歴は、除いたあとの先頭から 500 件まで探す", () => {
  const history = [page("same", "Tab 1"), ...Array.from({ length: 501 }, (_, i) => page(String(i)))];
  const keys = candidateKeys([], { tabs: [tab(1)], history });
  assert.equal(keys.length, 501);
  assert.deepEqual([keys[1], keys.at(-1)], ["history:0", "history:499"]);
});

test("前に足した意味の近いページは、候補に出ているページとみなさない", () => {
  const from = sources({ tabs: [1, 2, 3].map((id) => tab(id)), history: ["1", "2", "3"].map((id) => page(id)) });
  const keys = found({ tabs: similar("tab:1", "tab:2", "tab:3"), history: similar("history:1", "history:2", "history:3") });
  const added = addSimilarPages([], from, keys);
  assert.equal(added.length, 6);
  assert.deepEqual(candidateKeys(added, from), added.map(({ key }) => key));
});

test("意味の近いページを、もとの候補の下にタブ、履歴の順で、近い語を持たせて足す", () => {
  const results = [row("history", "https://h.example/"), row("search")];
  const from = sources({ tabs: [tab(1), tab(2, "Tax", "https://www.tax.example/form")], history: [page("1", "Refund")] });
  assert.deepEqual(addSimilarPages(results, from, found({ tabs: similar("tab:2", "tab:1"), history: similar("history:1") })), [
    ...results,
    { kind: "tab", key: "tab:2", title: "Tax", subtitle: "tax.example/form", url: "https://www.tax.example/form", tab: from.tabs[1], similar: true, similarWords: ["w-tab:2"] },
    { kind: "tab", key: "tab:1", title: "Tab 1", subtitle: "tab1.example/", url: "https://tab1.example/", tab: from.tabs[0], similar: true, similarWords: ["w-tab:1"] },
    { kind: "history", key: "history:1", title: "Refund", subtitle: "page1.example/", url: "https://page1.example/", visitCount: 0, similar: true, similarWords: ["w-history:1"] },
  ]);
});

test("タブと履歴の片方だけが見つかっても足す", () => {
  const from = sources({ tabs: [tab(1)], history: [page("1")] });
  assert.deepEqual(addSimilarPages([], from, found({ tabs: similar("tab:1") })).map(({ key }) => key), ["tab:1"]);
  assert.deepEqual(addSimilarPages([], from, found({ history: similar("history:1") })).map(({ key }) => key), ["history:1"]);
});

test("なくなったページと、もう候補に出ているページは足さない", () => {
  const results = [row("tab", "https://tab1.example/")];
  assert.deepEqual(addSimilarPages(results, sources({ tabs: [tab(1)] }), found({ tabs: similar("tab:1", "tab:9"), history: similar("history:9") })), results);
});

test("足すページがなければ、もとの候補をそのまま返す", () => {
  const results = [row("search")];
  assert.equal(addSimilarPages(results, sources({ tabs: [tab(1)] }), found({})), results);
});

const titled = (id: number) => ({ ...row("tab", `https://tab${id}.example/`, `Tab ${id}`), key: `tab:${id}` });

// 送ったメッセージを記録し、返事とエラーをテストから起こせる偽の Worker。
function fakeWorker() {
  const listeners: Record<string, (event: { data?: unknown }) => void> = {};
  const sent: SimilarRequest[] = [];
  let started = 0;
  const search = similarPageSearch(() => {
    started++;
    return {
      postMessage: (message: SimilarRequest) => sent.push(message),
      addEventListener: (type: string, listener: (event: { data?: unknown }) => void) => (listeners[type] = listener),
    } as unknown as Worker;
  });
  return {
    search,
    sent,
    started: () => started,
    reply: (request: number, pages: SimilarPage[]) => listeners.message({ data: { request, pages } }),
    fail: () => listeners.error({}),
  };
}

test("最初に聞くときに Worker を 1 つだけ起動し、種類と、key とタイトルだけを渡す", async () => {
  const worker = fakeWorker();
  assert.equal(worker.started(), 0);
  const first = worker.search("tabs", "税金", [titled(1), titled(2)]);
  const second = worker.search("history", "旅行", [titled(1)]);
  assert.equal(worker.started(), 1);
  assert.deepEqual(worker.sent, [
    { request: 1, kind: "tabs", query: "税金", pages: [{ key: "tab:1", title: "Tab 1" }, { key: "tab:2", title: "Tab 2" }] },
    { request: 2, kind: "history", query: "旅行", pages: [{ key: "tab:1", title: "Tab 1" }] },
  ]);
  worker.reply(2, similar("a"));
  worker.reply(1, similar("b"));
  assert.deepEqual(await Promise.all([first, second]), [similar("b"), similar("a")]);
});

test("調べるページがなければ Worker を起動しない", async () => {
  const worker = fakeWorker();
  assert.deepEqual(await worker.search("tabs", "税金", []), []);
  assert.equal(worker.started(), 0);
});

test("Worker が動かなければ、待っている分もその後も、意味の近いページはないものとして返す", async () => {
  const worker = fakeWorker();
  const waiting = worker.search("tabs", "税金", [titled(1)]);
  worker.fail();
  assert.deepEqual(await waiting, []);
  assert.deepEqual(await worker.search("tabs", "税金", [titled(1)]), []);
  assert.equal(worker.sent.length, 1);
});
