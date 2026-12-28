// 入力に当たる候補が少ないとき、タイトルの意味が近いタブを候補の下に足す。
// 意味の近さの計算（semantic.ts）は Web Worker（semantic-worker.ts）で行い、ここには設定、足し方、Worker とのやり取りを置く。

import type { TabWithId } from "./ids.ts";
import { hasFewPages, stripUrl, type Item } from "./search.ts";
import type { SimilarTab, TitledTab } from "./semantic.ts";
import { withDefaults } from "./settings.ts";

// chrome.storage.sync のキーと既定値。
const SIMILAR_SETTINGS = { similarTabs: true };

export function getSimilarTabsEnabled(): Promise<boolean> {
  return chrome.storage.sync.get(SIMILAR_SETTINGS).then((stored) => withDefaults(stored, SIMILAR_SETTINGS).similarTabs);
}

function isSimilar(item: Item) {
  return item.kind === "tab" && item.similar === true;
}

type TabWithTitle = TabWithId & { title: string };

// 意味の近さを調べるタブ。もう候補に出ているタブと、同じページのタブは除く。足さなくてよいときは空。
export function similarCandidates(results: Item[], tabs: TabWithId[]): TabWithTitle[] {
  if (!hasFewPages(results)) return [];
  const seen = new Set(results.filter((item) => !isSimilar(item)).map((item) => item.url));
  return tabs.filter((tab): tab is TabWithTitle => {
    if (!tab.title || seen.has(tab.url)) return false;
    seen.add(tab.url);
    return true;
  });
}

// 意味の近いタブ（found）を、ほかの候補の下に足す。もとの候補の並びは変えない。
export function addSimilarTabs(results: Item[], tabs: TabWithId[], found: SimilarTab[]): Item[] {
  const candidates = new Map(similarCandidates(results, tabs).map((tab) => [tab.id, tab]));
  const similar = found.flatMap(({ id, words }): Item[] => {
    const tab = candidates.get(id);
    return tab ? [{ kind: "tab", key: `tab:${id}`, title: tab.title, subtitle: stripUrl(tab.url), url: tab.url, tab, similar: true, similarWords: words }] : [];
  });
  return [...results, ...similar];
}

export interface SimilarRequest {
  request: number;
  query: string;
  tabs: TitledTab[];
}
export interface SimilarAnswer {
  request: number;
  tabs: SimilarTab[];
}
type SimilarWorker = Pick<Worker, "postMessage" | "addEventListener">;

// 意味の近いタブを Worker に聞く関数を作る。
// Worker はモデルを読むので、最初に聞くときに起動する。動かなかったときは、意味の近いタブを出さずにほかの候補だけで続ける。
export function similarTabSearch(startWorker: () => SimilarWorker) {
  const waiting = new Map<number, (tabs: SimilarTab[]) => void>();
  let worker: SimilarWorker | null = null;
  let failed = false;
  let request = 0;

  function start() {
    const started = startWorker();
    started.addEventListener("message", ({ data }: MessageEvent<SimilarAnswer>) => {
      waiting.get(data.request)?.(data.tabs);
      waiting.delete(data.request);
    });
    started.addEventListener("error", () => {
      failed = true;
      for (const resolve of waiting.values()) resolve([]);
      waiting.clear();
    });
    return started;
  }

  return (query: string, tabs: TitledTab[]): Promise<SimilarTab[]> => {
    if (failed || tabs.length === 0) return Promise.resolve([]);
    worker ??= start();
    const message: SimilarRequest = { request: ++request, query, tabs: tabs.map(({ id, title }) => ({ id, title })) };
    worker.postMessage(message);
    return new Promise((resolve) => waiting.set(message.request, resolve));
  };
}
