// 入力に当たるページが少ないとき、打ち間違い（gihtub）や略し打ち（ghpr）で当たるタブ、ブックマーク、履歴を候補の下に足す。
// Chrome API に依存しない純粋関数だけを置く。

import Fuse from "fuse.js/min-basic";
import { present } from "./present.ts";
import { bookmarkRow, hasFewPages, hasUrl, historyRow, isAdded, tabRow, type FlatBookmark, type Item, type SearchableHistory, type SearchableTab, type SearchText } from "./search.ts";

export interface FuzzySources {
  tabs: (SearchableTab & { searchText: SearchText })[];
  bookmarks: FlatBookmark[];
  history: SearchableHistory[];
}

// 調べるページ。title と host は正規化済み。URL の残りの部分は、長い ID などに当たりやすいので調べない。
interface FuzzyPage {
  row: Item;
  title: string;
  host: string;
}

// 足す件数。無関係な候補が混ざることもあるので、少なめにする。
const MAX_FUZZY = 5;
// 打ち間違いを探す、入力の最低の文字数。短いほど無関係なページに当たる。
const MIN_TYPO_LENGTH = 4;
// これより長い入力は Web で検索する文のことが多く、時間もかかるので、打ち間違いを探さない。
const MAX_TYPO_LENGTH = 20;
// 1 回に続けて調べる件数。20 文字の入力でも数十 ms で終わる。
const CHUNK_SIZE = 1000;
// 略し打ちを探す、入力の最低の文字数。
const MIN_ABBREVIATION_LENGTH = 3;
// 略し打ちの文字が、入力の何倍の長さまでに出そろえばよいか。長いタイトルに文字がたまたま順に並ぶ場合を除く。
const ABBREVIATION_SPAN = 4;
// Fuse.js が許す違いの割合。隣り合う文字の入れ替わりは 2 文字の違いと数えられるので、5 文字の語（gmial）でも当たる値にする。
const TYPO_THRESHOLD = 0.4;

function toPage(row: Item, { page: [title, url] }: SearchText): FuzzyPage {
  return { row: { ...row, fuzzy: true }, title: title.text, host: url.text.split("/")[0] };
}

// あいまいに探すページ。もう候補に出ているページと、同じ URL の 2 つ目は除く。足さなくてよいときは空。
export function fuzzyCandidates(results: Item[], { tabs, bookmarks, history }: FuzzySources): FuzzyPage[] {
  if (!hasFewPages(results)) return [];
  const seen = new Set(results.filter((item) => !isAdded(item)).map((item) => item.url));
  const pages = [
    ...tabs.map((tab) => toPage(tabRow(tab), tab.searchText)),
    ...bookmarks.filter(hasUrl).map((bookmark) => toPage(bookmarkRow(bookmark), bookmark.searchText)),
    ...history.filter(hasUrl).map((page) => toPage(historyRow(page), page.searchText)),
  ];
  return pages.filter(({ row }) => {
    if (seen.has(row.url)) return false;
    seen.add(row.url);
    return true;
  });
}

// text の先頭から query の文字を順に拾い、出そろうまでの長さを返す。先頭の文字が違うか、出そろわなければ Infinity。
function abbreviationSpan(query: string, text: string) {
  if (text[0] !== query[0]) return Infinity;
  let end = 0;
  for (const char of query) {
    const index = text.indexOf(char, end);
    if (index === -1) return Infinity;
    end = index + char.length;
  }
  return end;
}

function findAbbreviations(query: string, pages: FuzzyPage[]) {
  if (query.length < MIN_ABBREVIATION_LENGTH) return [];
  return pages
    .map((page) => ({ page, span: Math.min(abbreviationSpan(query, page.title), abbreviationSpan(query, page.host)) }))
    .filter(({ span }) => span <= query.length * ABBREVIATION_SPAN)
    .sort((a, b) => a.span - b.span)
    .map(({ page }) => page);
}

// 点数の低い（違いの少ない）順に返す。1 件ずつ全部の文字を比べるので、件数が多いと時間がかかる。
// 小分けにして間に pause を挟み、入力や描画を止めない。間に入力が変わったら（isCurrent が false）、やめて null を返す。
async function findTypos(query: string, pages: FuzzyPage[], isCurrent: () => boolean, pause: () => Promise<unknown>) {
  if (query.length < MIN_TYPO_LENGTH || query.length > MAX_TYPO_LENGTH) return [];
  const found: { page: FuzzyPage; score: number }[] = [];
  for (let start = 0; start < pages.length; start += CHUNK_SIZE) {
    const fuse = new Fuse(pages.slice(start, start + CHUNK_SIZE), { keys: ["title", "host"], threshold: TYPO_THRESHOLD, ignoreLocation: true, includeScore: true });
    found.push(...fuse.search(query).map(({ item, score }) => ({ page: item, score: present(score, "Fuse.js の点数") })));
    await pause();
    if (!isCurrent()) return null;
  }
  return found.sort((a, b) => a.score - b.score).map(({ page }) => page);
}

// あいまいに当たったページの行の key を、略し打ち、打ち間違いの順に返す。query は正規化済みの入力。
// 探している間に入力が変わったら null を返す。
export async function findFuzzyPages(query: string, pages: FuzzyPage[], isCurrent: () => boolean, pause: () => Promise<unknown>): Promise<string[] | null> {
  const typos = await findTypos(query, pages, isCurrent, pause);
  if (typos === null) return null;
  const found = [...findAbbreviations(query, pages), ...typos];
  return [...new Set(found.map(({ row }) => row.key))].slice(0, MAX_FUZZY);
}

// あいまいに当たったページ（keys）を、ほかの候補の下に足す。もとの候補の並びは変えない。
export function addFuzzyPages(results: Item[], sources: FuzzySources, keys: string[]): Item[] {
  if (keys.length === 0) return results;
  const rows = new Map(fuzzyCandidates(results, sources).map(({ row }) => [row.key, row]));
  return [...results, ...keys.flatMap((key) => rows.get(key) ?? [])];
}
