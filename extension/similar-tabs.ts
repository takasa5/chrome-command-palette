// 入力に当たる候補が少ないとき、タイトルの意味が近いタブと履歴を候補の下に足す。
// 意味の近さの計算（semantic.ts）は Web Worker（semantic-worker.ts）で行い、ここには設定、足し方、Worker とのやり取りを置く。

import type { TabWithId } from "./ids.ts";
import { hasFewPages, hasUrl, historyRow, tabRow, type Item } from "./search.ts";
import type { SimilarPage, TitledPage } from "./semantic.ts";
import { withDefaults } from "./settings.ts";

// chrome.storage.sync のキーと既定値。
const SIMILAR_SETTINGS = { similarTabs: true };

export function getSimilarTabsEnabled(): Promise<boolean> {
  return chrome.storage.sync.get(SIMILAR_SETTINGS).then((stored) => withDefaults(stored, SIMILAR_SETTINGS).similarTabs);
}

// 意味の近さを調べる種類。この順に候補の下に足す。
// 件数の多い履歴に、目的のタブが押し出されないよう、種類ごとに調べて別々に上限を数える。
export const SIMILAR_KINDS = ["tabs", "history"] as const;
export type SimilarKind = (typeof SIMILAR_KINDS)[number];

// 意味の近さを調べる履歴の件数。増やすほど無関係なページが混ざり、目的のページが埋もれる。
const MAX_HISTORY = 500;

export interface SimilarSources {
  tabs: TabWithId[];
  history: chrome.history.HistoryItem[];
}
type SimilarRows = Record<SimilarKind, Item[]>;

// 意味の近さを調べるページの行。もう候補に出ているページと、同じ URL の 2 つ目は除く。足さなくてよいときは空。
// 履歴には URL だけが違う同じページが多いので、同じタイトルの 2 つ目も除く。残ったものを先頭（新しい順）から MAX_HISTORY 件まで調べる。
export function similarCandidates(results: Item[], { tabs, history }: SimilarSources): SimilarRows {
  if (!hasFewPages(results)) return { tabs: [], history: [] };
  const shown = results.filter((item) => !item.similar);
  const urls = new Set(shown.map((item) => item.url));
  const unseen = (row: Item) => {
    if (urls.has(row.url)) return false;
    urls.add(row.url);
    return true;
  };
  const tabRows = tabs.filter((tab) => tab.title).map(tabRow).filter(unseen);
  const titles = new Set([...shown, ...tabs].map(({ title }) => title));
  const historyRows = history.filter(hasUrl).filter((page) => page.title).map(historyRow).filter((row) => {
    if (titles.has(row.title) || !unseen(row)) return false;
    titles.add(row.title);
    return true;
  }).slice(0, MAX_HISTORY);
  return { tabs: tabRows, history: historyRows };
}

export type SimilarFound = Record<SimilarKind, SimilarPage[]>;

// 意味の近いページ（found）を、ほかの候補の下に足す。もとの候補の並びは変えない。
export function addSimilarPages(results: Item[], sources: SimilarSources, found: SimilarFound): Item[] {
  // 履歴の行を打鍵ごとに作らないよう、足すものがなければ調べない。
  if (SIMILAR_KINDS.every((kind) => found[kind].length === 0)) return results;
  const candidates = similarCandidates(results, sources);
  const similar = SIMILAR_KINDS.flatMap((kind) => {
    const rows = new Map(candidates[kind].map((row) => [row.key, row]));
    return found[kind].flatMap(({ key, words }): Item[] => {
      const row = rows.get(key);
      return row ? [{ ...row, similar: true, similarWords: words }] : [];
    });
  });
  return [...results, ...similar];
}

export interface SimilarRequest {
  request: number;
  kind: SimilarKind;
  query: string;
  pages: TitledPage[];
}
export interface SimilarAnswer {
  request: number;
  pages: SimilarPage[];
}
type SimilarWorker = Pick<Worker, "postMessage" | "addEventListener">;

// 意味の近いページを Worker に聞く関数を作る。
// Worker はモデルを読むので、最初に聞くときに起動する。動かなかったときは、意味の近いページを出さずにほかの候補だけで続ける。
export function similarPageSearch(startWorker: () => SimilarWorker) {
  const waiting = new Map<number, (pages: SimilarPage[]) => void>();
  let worker: SimilarWorker | null = null;
  let failed = false;
  let request = 0;

  function start() {
    const started = startWorker();
    started.addEventListener("message", ({ data }: MessageEvent<SimilarAnswer>) => {
      waiting.get(data.request)?.(data.pages);
      waiting.delete(data.request);
    });
    started.addEventListener("error", () => {
      failed = true;
      for (const resolve of waiting.values()) resolve([]);
      waiting.clear();
    });
    return started;
  }

  return (kind: SimilarKind, query: string, pages: TitledPage[]): Promise<SimilarPage[]> => {
    if (failed || pages.length === 0) return Promise.resolve([]);
    worker ??= start();
    const message: SimilarRequest = { request: ++request, kind, query, pages: pages.map(({ key, title }) => ({ key, title })) };
    worker.postMessage(message);
    return new Promise((resolve) => waiting.set(message.request, resolve));
  };
}
