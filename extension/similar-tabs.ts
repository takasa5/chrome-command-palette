// 入力に当たる候補が少ないとき、タイトルの意味が近いタブを候補の下に足す。
// 意味の近さの計算（semantic.ts）は Web Worker（semantic-worker.ts）で行い、ここには設定、足し方、Worker とのやり取りを置く。

import type { TabWithId } from "./ids.ts";
import { stripUrl, type Item, type ItemKind } from "./search.ts";
import type { TitledTab } from "./semantic.ts";
import { withDefaults } from "./settings.ts";

// chrome.storage.sync のキーと既定値。
const SIMILAR_SETTINGS = { similarTabs: false };

export function getSimilarTabsEnabled(): Promise<boolean> {
  return chrome.storage.sync.get(SIMILAR_SETTINGS).then((stored) => withDefaults(stored, SIMILAR_SETTINGS).similarTabs);
}

// 入力に当たったページがこれより少ないときだけ足す。
const FEW_PAGES = 5;
// 入力に当たったページとして数えない種類。コマンドは離れた文字でも当たるので、多くても探しているページとは限らない。
const NOT_PAGES: ItemKind[] = ["command", "url", "search"];

function isSimilar(item: Item) {
  return item.kind === "tab" && item.similar === true;
}

type TabWithTitle = TabWithId & { title: string };

// 意味の近さを調べるタブ。もう候補に出ているタブと、同じページのタブは除く。足さなくてよいときは空。
export function similarCandidates(results: Item[], tabs: TabWithId[]): TabWithTitle[] {
  const matched = results.filter((item) => !isSimilar(item));
  if (matched.filter((item) => !NOT_PAGES.includes(item.kind)).length >= FEW_PAGES) return [];
  const seen = new Set(matched.map((item) => item.url));
  return tabs.filter((tab): tab is TabWithTitle => {
    if (!tab.title || seen.has(tab.url)) return false;
    seen.add(tab.url);
    return true;
  });
}

// 意味の近いタブ（tabIds）を、ほかの候補の下に足す。もとの候補の並びは変えない。
export function addSimilarTabs(results: Item[], tabs: TabWithId[], tabIds: number[]): Item[] {
  const candidates = new Map(similarCandidates(results, tabs).map((tab) => [tab.id, tab]));
  const similar = tabIds.flatMap((id): Item[] => {
    const tab = candidates.get(id);
    return tab ? [{ kind: "tab", key: `tab:${id}`, title: tab.title, subtitle: stripUrl(tab.url), url: tab.url, tab, similar: true }] : [];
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
  tabIds: number[];
}
type SimilarWorker = Pick<Worker, "postMessage" | "addEventListener">;

// 意味の近いタブの ID を Worker に聞く関数を作る。
// Worker はモデルを読むので、最初に聞くときに起動する。動かなかったときは、意味の近いタブを出さずにほかの候補だけで続ける。
export function similarTabSearch(startWorker: () => SimilarWorker) {
  const waiting = new Map<number, (tabIds: number[]) => void>();
  let worker: SimilarWorker | null = null;
  let failed = false;
  let request = 0;

  function start() {
    const started = startWorker();
    started.addEventListener("message", ({ data }: MessageEvent<SimilarAnswer>) => {
      waiting.get(data.request)?.(data.tabIds);
      waiting.delete(data.request);
    });
    started.addEventListener("error", () => {
      failed = true;
      for (const resolve of waiting.values()) resolve([]);
      waiting.clear();
    });
    return started;
  }

  return (query: string, tabs: TitledTab[]): Promise<number[]> => {
    if (failed || tabs.length === 0) return Promise.resolve([]);
    worker ??= start();
    const message: SimilarRequest = { request: ++request, query, tabs: tabs.map(({ id, title }) => ({ id, title })) };
    worker.postMessage(message);
    return new Promise((resolve) => waiting.set(message.request, resolve));
  };
}
