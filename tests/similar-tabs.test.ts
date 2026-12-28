import assert from "node:assert/strict";
import { test } from "vitest";
import type { TabWithId } from "../extension/ids.ts";
import type { Item } from "../extension/search.ts";
import { addSimilarTabs, getSimilarTabsEnabled, similarCandidates, similarTabSearch, type SimilarRequest } from "../extension/similar-tabs.ts";
import type { SimilarTab } from "../extension/semantic.ts";
import { fakeItem, fakeTab, setChrome } from "./support/fakes.ts";

const tab = (id: number, title: string | undefined = `Tab ${id}`, url = `https://tab${id}.example/`): TabWithId => fakeTab({ id, title, url });
const row = (kind: Item["kind"], url?: string) => fakeItem({ kind, url } as Partial<Item>);
const similar = (...ids: number[]): SimilarTab[] => ids.map((id) => ({ id, words: [`w${id}`] }));
const ids = (tabs: TabWithId[]) => tabs.map(({ id }) => id);

test("設定は既定でオン", async () => {
  let stored = {};
  setChrome({ storage: { sync: { get: async (defaults: object) => ({ ...defaults, ...stored }) } } });
  assert.equal(await getSimilarTabsEnabled(), true);
  stored = { similarTabs: false };
  assert.equal(await getSimilarTabsEnabled(), false);
});

test("入力に当たったページが 5 件以上あれば、意味の近いタブを探さない", () => {
  const pages = ["tab", "favorite", "bookmark", "history"].map((kind) => row(kind as Item["kind"]));
  assert.deepEqual(ids(similarCandidates(pages, [tab(1)])), [1]);
  assert.deepEqual(similarCandidates([...pages, row("closedTab" as Item["kind"])], [tab(1)]), []);
});

test("コマンド、URL を開く行、Web 検索の行は、当たったページに数えない", () => {
  const others = ["command", "url", "search"].flatMap((kind) => [1, 2].map(() => row(kind as Item["kind"])));
  assert.deepEqual(ids(similarCandidates(others, [tab(1)])), [1]);
});

test("候補に出ているページ、同じページの 2 つ目、タイトルのないタブは探さない", () => {
  const tabs = [tab(1), tab(2), tab(3, "Same", "https://tab2.example/"), tab(4, "")];
  assert.deepEqual(ids(similarCandidates([row("history", "https://tab1.example/")], tabs)), [2]);
});

test("前に足した意味の近いタブは、候補に出ているページとみなさない", () => {
  const tabs = [1, 2, 3, 4, 5].map((id) => tab(id));
  const added = addSimilarTabs([], tabs, similar(1, 2, 3, 4, 5));
  assert.equal(added.length, 5);
  assert.deepEqual(ids(similarCandidates(added, tabs)), [1, 2, 3, 4, 5]);
});

test("意味の近いタブを、もとの候補の下に近い順で、近い語を持たせて足す", () => {
  const results = [row("history", "https://h.example/"), row("search")];
  const tabs = [tab(1), tab(2, "Tax", "https://www.tax.example/form")];
  assert.deepEqual(addSimilarTabs(results, tabs, similar(2, 1)), [
    ...results,
    { kind: "tab", key: "tab:2", title: "Tax", subtitle: "tax.example/form", url: "https://www.tax.example/form", tab: tabs[1], similar: true, similarWords: ["w2"] },
    { kind: "tab", key: "tab:1", title: "Tab 1", subtitle: "tab1.example/", url: "https://tab1.example/", tab: tabs[0], similar: true, similarWords: ["w1"] },
  ]);
});

test("閉じたタブと、もう候補に出ているタブは足さない", () => {
  const results = [row("tab", "https://tab1.example/")];
  assert.deepEqual(addSimilarTabs(results, [tab(1)], similar(1, 9)), results);
});

const titled = (id: number) => ({ ...tab(id), title: `Tab ${id}` });

// 送ったメッセージを記録し、返事とエラーをテストから起こせる偽の Worker。
function fakeWorker() {
  const listeners: Record<string, (event: { data?: unknown }) => void> = {};
  const sent: SimilarRequest[] = [];
  let started = 0;
  const search = similarTabSearch(() => {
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
    reply: (request: number, tabs: SimilarTab[]) => listeners.message({ data: { request, tabs } }),
    fail: () => listeners.error({}),
  };
}

test("最初に聞くときに Worker を 1 つだけ起動し、ID とタイトルだけを渡す", async () => {
  const worker = fakeWorker();
  assert.equal(worker.started(), 0);
  const first = worker.search("税金", [titled(1), titled(2)]);
  const second = worker.search("旅行", [titled(1)]);
  assert.equal(worker.started(), 1);
  assert.deepEqual(worker.sent, [
    { request: 1, query: "税金", tabs: [{ id: 1, title: "Tab 1" }, { id: 2, title: "Tab 2" }] },
    { request: 2, query: "旅行", tabs: [{ id: 1, title: "Tab 1" }] },
  ]);
  worker.reply(2, similar(1));
  worker.reply(1, similar(2));
  assert.deepEqual(await Promise.all([first, second]), [similar(2), similar(1)]);
});

test("調べるタブがなければ Worker を起動しない", async () => {
  const worker = fakeWorker();
  assert.deepEqual(await worker.search("税金", []), []);
  assert.equal(worker.started(), 0);
});

test("Worker が動かなければ、待っている分もその後も、意味の近いタブはないものとして返す", async () => {
  const worker = fakeWorker();
  const waiting = worker.search("税金", [titled(1)]);
  worker.fail();
  assert.deepEqual(await waiting, []);
  assert.deepEqual(await worker.search("税金", [titled(1)]), []);
  assert.equal(worker.sent.length, 1);
});
