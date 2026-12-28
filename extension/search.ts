// 検索とランキング。Chrome API に依存しない純粋関数だけを置く。
// 候補の文言は、呼び出し側から受け取る t（キーと置き換える値から文言を返す関数）で作る。

import type { Command, Context } from "./commands.ts";
import type { Favorite } from "./favorites.ts";
import type { TabWithId } from "./ids.ts";
import type { Space } from "./spaces.ts";
import { findWordTypos } from "./typo.ts";
import { itemUsageBonus, sortByUsage, type Usage } from "./usage.ts";

// 文言を作る関数（i18n.ts の t）。
export type Translate = (key: string, ...substitutions: unknown[]) => string;

// パレットの候補の行。kind によって持つ値が違う。
// 値を ! で決めつけずに読めるよう、kind ごとに必ずある値を型に書く。
interface ItemBase {
  key: string;
  title: string;
  subtitle: string;
  // 開く先。持たない kind もあるので、どの行からも読めるようにしておく（持つ kind では string に絞られる）。
  url?: string;
  score?: number;
  boost?: number;
  // 送り仮名を落とさないと当たらない行。そのまま当たった行と Web 検索の行より下に出す。
  byStem?: boolean;
  // 打ち間違いや略し打ちとして当たった行（ページは fuzzy.ts、コマンドは typoCommands）。ほかの候補の下に足す。
  fuzzy?: boolean;
  // 履歴の訪問回数。同じ点数の候補を並べるときに使う。
  visitCount?: number;
}

// 選ぶと run を呼ぶ行。コマンドから入るスコープ（リーディングリスト、端末のタブなど）の行と、一覧が空のときの案内の行。
export type RunItem = ItemBase & { kind: "readingList" | "deviceTab" | "tabGroup" | "window" | "spaceSave"; run: (ctx: Context) => unknown };

export type Item =
  | (ItemBase & { kind: "command"; command: Command })
  | (ItemBase & { kind: "favorite"; url: string; favorite: Favorite })
  | (ItemBase & { kind: "space"; space: Space })
  // similar は、入力の語ではなくタイトルの意味の近さで出した行（similar-tabs.ts）。
  // similarWords は、タイトルのうち入力と意味の近い語。
  | (ItemBase & { kind: "tab"; tab: TabWithId; similar?: boolean; similarWords?: string[] })
  | (ItemBase & { kind: "folder"; folder: FlatBookmark })
  | (ItemBase & { kind: "bookmark"; url: string; bookmarkId: string })
  | (ItemBase & { kind: "closedTab"; url: string; sessionId: string })
  | (ItemBase & { kind: "history"; url: string })
  // 検索結果の端末のタブの行（rankResults）。スコープの行（RunItem）と違い、run を持たず url を開く。
  | (ItemBase & { kind: "url" | "siteSearch" | "deviceTab"; url: string })
  | (ItemBase & { kind: "search"; text: string })
  | RunItem;

export type ItemKind = Item["kind"];
export type ItemOf<K extends ItemKind> = Extract<Item, { kind: K }>;

// url を持つものだけに絞る。filter に渡すと、そのあとは url が string として読める。
export function hasUrl<T extends { url?: string }>(value: T): value is T & { url: string } {
  return Boolean(value.url);
}

// キーワード + Tab やコマンドから入る、候補の絞り込み先。
export interface Scope {
  keyword: string;
  readonly title: string;
  hint?: string;
  // 入力欄の左に出す favicon を引くための、訪れたことのあるページ。
  findVisitedPage?: () => Promise<string | null>;
  search: (query: string) => Promise<Item[]>;
}

// 入力に当たったページがこれより少ないときだけ、あいまいに当たったページ（fuzzy.ts）と意味の近いタブ（similar-tabs.ts）を足す。
const FEW_PAGES = 5;
// 入力に当たったページとして数えない種類。コマンドは離れた文字でも当たるので、多くても探しているページとは限らない。
const NOT_PAGES: ItemKind[] = ["command", "url", "search"];

// 入力に直接当たったのではなく、当たったページが少ないので足した行か。
export function isAdded(item: Item) {
  return item.fuzzy === true || (item.kind === "tab" && item.similar === true);
}

export function hasFewPages(results: Item[]) {
  return results.filter((item) => !isAdded(item) && !NOT_PAGES.includes(item.kind)).length < FEW_PAGES;
}

// 検索に使う欄。weight は当たったときの点数の重み。
interface Field {
  text: string | undefined;
  weight?: number;
}
interface NormalizedField {
  text: string;
  // 送り仮名を落とした形（normalizeWithStem）。送り仮名の揺れを見ない検索では持たせない。
  stem?: string;
  weight: number;
}
export interface SearchText {
  page: NormalizedField[];
  extra: NormalizedField[];
}
export interface Query {
  text: string;
  tokens: string[];
  // tokens と同じ順の、送り仮名を落とした形。送り仮名の揺れを探さない語は null。揺れを見ない検索では持たせない。
  stems?: (string | null)[];
}

// 検索に使う欄を持たせたタブとブックマーク。
export type SearchableTab = TabWithId & { groupTitle?: string; searchText?: SearchText };
export type FlatBookmark = chrome.bookmarks.BookmarkTreeNode & { folders: string[]; searchText: SearchText };

interface Page {
  title?: string;
  url?: string;
  groupTitle?: string;
  folders?: string[];
  searchText?: SearchText;
}

const KIND_BONUS: Partial<Record<ItemKind, number>> = { command: 3, favorite: 3, tab: 2, folder: 2, bookmark: 1, closedTab: 0, deviceTab: 0, history: 0 };
// 最近閉じたタブは、ほかの候補を押しのけないよう、履歴と同じく点数を下げる。
const CLOSED_TAB_FACTOR = 0.9;
// 他のデバイスのタブは、今のデバイスの候補より低めに出す。
const DEVICE_TAB_FACTOR = 0.8;
const SCORE_URL_ITEM = 85;
// 検索の行は、タイトルが入力で始まる候補（履歴でも 81 点）の下、タイトルの途中や URL で当たった候補
// （選んだ回数のボーナスを足しても 80 点に届かない）の上に出す。よく出る語でも、検索の行が埋もれないようにする。
const SCORE_SEARCH_ITEM = 80;
const SCORE_API_FLOOR = 10;
// 送り仮名を落とすと当たる語の点数。どの当たり方（URL の途中でも 28 点）よりも低くする。
const SCORE_STEM = 20;
// 漢字のすぐ後のひらがなのうち、送り仮名とみなす 3 文字まで。助詞だけのもの（「女の子」の「の」、「東京では」の「では」）は除く。
const PARTICLES = "(?:から|まで|より|など|[のをはがとにへでもやか])+";
const OKURIGANA = new RegExp(`(?<=\\p{Script=Han})(?!${PARTICLES}(?![ぁ-ゖ]))[ぁ-ゖ]{1,3}(?![ぁ-ゖ])`, "gu");
const TRAILING_PARTICLES = new RegExp(`${PARTICLES}$`);
const MAX_RESULTS = 30;

// 全角半角と大文字小文字をそろえる。前後の空白は残す。
export function unifyWidthAndCase(text: string | null | undefined) {
  return (text ?? "").normalize("NFKC").toLowerCase();
}

export function katakanaToHiragana(text: string) {
  return text.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
}

// 文字をそろえて前後の空白を落とし、「しーくれっと」でも引けるようにする。
export function normalize(text: string | null | undefined) {
  return katakanaToHiragana(unifyWidthAndCase(text)).trim();
}

// normalize した形（text）と、さらに漢字のすぐ後の送り仮名を落とした形（stem）を返す。「打合せ」と「打ち合わせ」の stem は、どちらも「打合」になる。
// 送り仮名より長い 4 文字以上のひらがなは、別の語とみなして残す。
// カタカナは送り仮名ではないので、ひらがなにする前に落とす（「会議メモ」の「メモ」は残す）。
export function normalizeWithStem(text: string | null | undefined) {
  const unified = unifyWidthAndCase(text).trim();
  const withoutOkurigana = unified.replace(OKURIGANA, "");
  return { text: katakanaToHiragana(unified), stem: katakanaToHiragana(withoutOkurigana) };
}

// 送り仮名を落とすと stem に当たる部分の、始まりと終わりを返す。text は unifyWidthAndCase でそろえたもの。
// 「打合」なら「打ち合わせの記録」の「打ち合わせ」まで。最後の漢字に続くひらがな 3 文字までを、終わりの助詞を除いて含める。
export function findStem(text: string, stem: string): [number, number][] {
  const okurigana = new Set([...text.matchAll(OKURIGANA)].flatMap(({ 0: kana, index }) => Array.from(kana, (_, i) => index + i)));
  const kept = Array.from({ length: text.length }, (_, i) => i).filter((i) => !okurigana.has(i));
  const stemmed = katakanaToHiragana(kept.map((i) => text[i]).join(""));
  const found: [number, number][] = [];
  for (let at = stemmed.indexOf(stem); at !== -1; at = stemmed.indexOf(stem, at + 1)) {
    const end = kept[at + stem.length - 1] + 1;
    const kana = /^\p{Script=Han}([ぁ-ゖ]{1,3})/u.exec(text.slice(end - 1))?.[1] ?? "";
    found.push([kept[at], end + kana.replace(TRAILING_PARTICLES, "").length]);
  }
  return found;
}

// 漢字が 1 文字の語は、送り仮名を落とすと別の語と同じ形になる（「生きる」と「生まれる」）ので、揺れを探さない。
function searchableStem(stem: string) {
  return /\p{Script=Han}.*\p{Script=Han}/u.test(stem) ? stem : null;
}

function isWordStart(text: string, index: number) {
  return index === 0 || !/[\p{L}\p{N}]/u.test(text[index - 1]);
}

function isSubsequence(query: string, text: string) {
  let i = 0;
  for (const c of text) {
    if (c === query[i]) i++;
    if (i === query.length) return true;
  }
  return false;
}

// そのままでは当たらない語の点数を、ゆるい当たり方で数える関数。
type LooseScore = (token: string, text: string) => number;

const noLooseScore: LooseScore = () => 0;

// 略し打ち（離れた文字が順に並ぶ）。
const scoreSubsequence: LooseScore = (token, text) => (token.length >= 2 && isSubsequence(token, text) ? 30 : 0);

// 1 文字の打ち間違い。正しく打ったときと同じ順に並ぶよう、同じ点数にする。
const scoreTypo: LooseScore = (token, text) => {
  const typo = findWordTypos(token, text).at(0);
  if (!typo) return 0;
  if (typo[0] === 0) return 80;
  return isWordStart(text, typo[0]) ? 60 : 40;
};

function scoreToken(token: string, text: string, looseScore: LooseScore) {
  if (!text) return 0;
  const first = text.indexOf(token);
  if (first === 0) return 80;
  if (first > 0) {
    for (let i = first; i !== -1; i = text.indexOf(token, i + 1)) {
      if (isWordStart(text, i)) return 60;
    }
    return 40;
  }
  return looseScore(token, text);
}

// 入力を正規化して語に分ける。
function splitQuery(query: string): Query {
  const text = normalize(query);
  return { text, tokens: text.split(/\s+/) };
}

// 送り仮名の揺れも探すときの入力。候補ごとに同じ入力を正規化し直さないよう、rankResults などで 1 回だけ作る。
export function prepareQuery(query: string): Query {
  const { text, stem } = normalizeWithStem(query);
  return { text, tokens: text.split(/\s+/), stems: stem.split(/\s+/).map(searchableStem) };
}

// 送り仮名を落とした形は、そのままでは当たらない欄だけで比べる。
function scoreField(token: string, stem: string | null | undefined, field: NormalizedField, looseScore: LooseScore) {
  const score = scoreToken(token, field.text, looseScore) || (stem && field.stem?.includes(stem) ? SCORE_STEM : 0);
  return score * field.weight;
}

// fields は正規化済みの欄の配列。
function scoreNormalized(query: Query, fields: NormalizedField[], looseScore = noLooseScore) {
  const q = query.text;
  if (!q) return 0;
  let whole = 0;
  for (const f of fields) {
    if (f.text === q) whole = Math.max(whole, 100 * f.weight);
    else if (f.text.startsWith(q)) whole = Math.max(whole, 90 * f.weight);
  }
  let sum = 0;
  for (const [i, token] of query.tokens.entries()) {
    let best = 0;
    for (const f of fields) best = Math.max(best, scoreField(token, query.stems?.[i], f, looseScore));
    if (best === 0) return whole;
    sum += best;
  }
  return Math.max(whole, sum / query.tokens.length);
}

// 点数と、送り仮名を落とさないと当たらないか（byStem）を返す。
function matchFields(query: Query, fields: NormalizedField[], looseScore = noLooseScore) {
  const score = scoreNormalized(query, fields, looseScore);
  return { score, byStem: score > 0 && scoreNormalized({ text: query.text, tokens: query.tokens }, fields, looseScore) === 0 };
}

function normalizeFields(fields: Field[]): NormalizedField[] {
  return fields.map((f) => ({ ...normalizeWithStem(f.text), weight: f.weight ?? 1 }));
}

// fields は { text, weight } の配列。トークンがどれか 1 つでも当たらなければ 0 を返す。
// 送り仮名の揺れは見ない。スペースはほかのどの候補よりも上に出るので、揺れで当たったものが直接当たった候補を追い越してしまう。
export function scoreFields(query: string, fields: Field[], { fuzzy = false } = {}) {
  const normalized = fields.map((f) => ({ text: normalize(f.text), weight: f.weight ?? 1 }));
  return scoreNormalized(splitQuery(query), normalized, fuzzy ? scoreSubsequence : noLooseScore);
}

export function stripUrl(url: string | null | undefined) {
  return (url ?? "").replace(/^[a-z-]+:\/\/(www\.)?/i, "");
}

// file: や data: はオリジンが null になるので、URL の一致で比べる。
export function isSameOrigin(a: string, b: string) {
  if (a === b) return true;
  if (!URL.canParse(a) || !URL.canParse(b)) return false;
  const origin = new URL(a).origin;
  return origin !== "null" && origin === new URL(b).origin;
}

function pageFields(item: Page): Field[] {
  return [
    { text: item.title, weight: 1 },
    { text: stripUrl(item.url), weight: 0.7 },
  ];
}

// タブやブックマークの、検索に使う欄を正規化した値。page はタイトルと URL、extra はフォルダ名やグループ名。
// 打鍵ごとに同じ文字列を正規化し直さないよう、flattenBookmarks と withSearchText で候補に持たせておく。
function makeSearchText(item: Page, extra: NormalizedField[]): SearchText {
  return { page: normalizeFields(pageFields(item)), extra };
}

function searchText(item: Page) {
  return item.searchText ?? makeSearchText(item, normalizeFields([...folderFields(item), ...groupFields(item)]));
}

// タブに searchText を持たせる。
export function withSearchText<T extends SearchableTab>(tabs: T[]): (T & { searchText: SearchText })[] {
  return tabs.map((tab) => ({ ...tab, searchText: makeSearchText(tab, normalizeFields(groupFields(tab))) }));
}

// パレットを開いたときに読んでおく最近の履歴。打鍵ごとに正規化し直さないよう、検索に使う欄を持たせておく。
export type SearchableHistory = chrome.history.HistoryItem & { searchText: SearchText };

export function withHistorySearchText(pages: chrome.history.HistoryItem[]): SearchableHistory[] {
  return pages.map((page) => ({ ...page, searchText: makeSearchText(page, []) }));
}

// 読んでおいた履歴から、入力に当たるものを、当たり方の強い順（同じなら訪問回数の多い順）に limit 件まで返す。
// chrome.history.search を待たずに、よく見るページを先に出すため。
export function matchHistory(query: string, pages: SearchableHistory[], limit: number) {
  const q = prepareQuery(query);
  return pages
    .map((page) => ({ page, score: scoreNormalized(q, page.searchText.page) }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score || (b.page.visitCount ?? 0) - (a.page.visitCount ?? 0))
    .slice(0, limit)
    .map(({ page }) => page);
}

function folderFields(bookmark: Page): Field[] {
  return (bookmark.folders ?? []).map((text) => ({ text, weight: 0.8 }));
}

// ブックマークツリーを平らにし、リンクとフォルダに親フォルダ名を持たせる。
// ルートと「ブックマーク バー」などの標準フォルダは、全リンクに当たってしまうので含めない。
// 親フォルダ名は、正規化したもの（normalizedFolders）も一緒に渡し、フォルダごとに 1 回だけ正規化する。
export function flattenBookmarks(
  nodes: chrome.bookmarks.BookmarkTreeNode[],
  depth = 0,
  folders: string[] = [],
  normalizedFolders = normalizeFields(folderFields({ folders })),
): FlatBookmark[] {
  return nodes.flatMap((node): FlatBookmark[] => {
    const own = () => ({ ...node, folders, searchText: makeSearchText(node, normalizedFolders) });
    if (node.url) return [own()];
    if (depth < 2) return flattenBookmarks(node.children ?? [], depth + 1, folders, normalizedFolders);
    const childFolders = [...normalizedFolders, ...normalizeFields(folderFields({ folders: [node.title] }))];
    return [own(), ...flattenBookmarks(node.children ?? [], depth + 1, [...folders, node.title], childFolders)];
  });
}

function countLinks(folder: chrome.bookmarks.BookmarkTreeNode): number {
  return (folder.children ?? []).reduce((count: number, node) => count + (node.url ? 1 : countLinks(node)), 0);
}

// タブに、入っているタブグループの名前（groupTitle）を持たせる。名前のないグループや、グループに入っていないタブには付けない。
export function withGroupTitles<T extends TabWithId>(tabs: T[], groups: chrome.tabGroups.TabGroup[]): (T & SearchableTab)[] {
  const titles = new Map<number | undefined, string | undefined>(groups.filter((group) => group.title).map((group) => [group.id, group.title]));
  return tabs.map((tab) => (titles.has(tab.groupId) ? { ...tab, groupTitle: titles.get(tab.groupId) } : tab));
}

function groupFields(tab: Page): Field[] {
  return tab.groupTitle ? [{ text: tab.groupTitle, weight: 0.8 }] : [];
}

// ページ（タイトルと URL）での点数と、フォルダ名やグループ名も含めた点数を返す。
// フォルダ名などがなければ同じ点数なので、1 回だけ数える。
function pageAndExtraScores(query: Query, item: Page) {
  const { page, extra } = searchText(item);
  const pageMatch = matchFields(query, page);
  const match = extra.length > 0 ? matchFields(query, [...page, ...extra]) : pageMatch;
  return { pageScore: pageMatch.score, ...match };
}

export function tabRow(tab: TabWithId): ItemOf<"tab"> {
  return { kind: "tab", key: `tab:${tab.id}`, title: tab.title || tab.url || "", subtitle: stripUrl(tab.url), url: tab.url, tab };
}

export function bookmarkRow(bookmark: FlatBookmark & { url: string }): ItemOf<"bookmark"> {
  return { kind: "bookmark", key: `bookmark:${bookmark.id}`, title: bookmark.title || bookmark.url, subtitle: stripUrl(bookmark.url), url: bookmark.url, bookmarkId: bookmark.id };
}

export function historyRow(page: chrome.history.HistoryItem & { url: string }): ItemOf<"history"> {
  return { kind: "history", key: `history:${page.id}`, title: page.title || page.url, subtitle: stripUrl(page.url), url: page.url, visitCount: page.visitCount ?? 0 };
}

// タブグループの名前でも引けるようにする。グループ名で当たった候補は、理由が分かるようにグループ名を併記する。
function tabItem(query: Query, tab: SearchableTab): Item & { score: number } {
  const { pageScore, score, byStem } = pageAndExtraScores(query, tab);
  const row = tabRow(tab);
  const subtitle = score > pageScore ? `${tab.groupTitle} · ${row.subtitle}` : row.subtitle;
  return { ...row, subtitle, score, byStem };
}

function bookmarkItem(query: Query, bookmark: FlatBookmark & { url: string }): Item & { score: number } {
  const { pageScore, score, byStem } = pageAndExtraScores(query, bookmark);
  // フォルダ名で当たった候補は、理由が分かるようにフォルダを併記する。
  const row = bookmarkRow(bookmark);
  const subtitle = score > pageScore ? `${bookmark.folders.join(" / ")} · ${row.subtitle}` : row.subtitle;
  return { ...row, subtitle, score, byStem };
}

// フォルダの行の点数。親フォルダの名前だけで数える。
function parentFolderScore(query: Query, folder: FlatBookmark) {
  const parent = searchText(folder).extra.at(-1);
  return matchFields(query, parent ? [parent] : []);
}

export function linkCountLabel(count: number, t: Translate) {
  return count === 1 ? t("folderLinkCountOne") : t("folderLinkCount", count);
}

function folderItem(folder: FlatBookmark, match: { score: number; byStem?: boolean }, t: Translate): Item & { score: number } {
  const subtitle = [...folder.folders.slice(-1), linkCountLabel(countLinks(folder), t)].join(" · ");
  return { kind: "folder", key: `folder:${folder.id}`, title: folder.title, subtitle, folder, ...match };
}

// 一致の点数に、種類のボーナスと、よく選ぶ候補の点数（boost）を足して並べる。
function rankScore(item: Item) {
  return (item.score ?? 0) + (KIND_BONUS[item.kind] ?? 0) + (item.boost ?? 0);
}

// 送り仮名を落とさないと当たらない行を後ろにする。
function stemOrder(item: Item) {
  return item.byStem ? 1 : 0;
}

function byScore(a: Item, b: Item) {
  return stemOrder(a) - stemOrder(b) || rankScore(b) - rankScore(a) || (b.visitCount ?? 0) - (a.visitCount ?? 0);
}

function withUsage(items: Item[], usage: Usage, now: number) {
  for (const item of items) item.boost = itemUsageBonus(item, usage, now);
  return items;
}

// フォルダの中に入っているときの結果。入力が空なら直下の項目をフォルダ、リンクの順に返す。
export function rankFolderContents(
  query: string,
  folder: chrome.bookmarks.BookmarkTreeNode,
  { t, usage = {}, now = Date.now() }: { t: Translate; usage?: Usage; now?: number },
) {
  const nodes = flattenBookmarks(folder.children ?? [], 2);
  const q = prepareQuery(query);
  if (!q.text) {
    const direct = nodes.filter((node) => node.folders.length === 0);
    return [
      ...direct.filter((node) => !node.url).map((node) => folderItem(node, { score: 0 }, t)),
      ...direct.filter(hasUrl).map((node) => bookmarkItem(q, node)),
    ];
  }
  const items = nodes
    .map((node) => (hasUrl(node) ? bookmarkItem(q, node) : folderItem(node, matchFields(q, [searchText(node).page[0], ...searchText(node).extra]), t)))
    .filter((item) => item.score > 0);
  return withUsage(items, usage, now).sort(byScore);
}

function commandFields(command: Command): Field[] {
  return [
    { text: command.title },
    { text: command.ja },
    ...(command.keywords ?? []).map((text) => ({ text, weight: 0.95 })),
  ];
}

// 説明は表示の言語で出す。日本語の名前（ja）は、どの言語でも検索に使う。
function commandDescription(command: Command, t: Translate) {
  return t(`command_${command.id.replaceAll("-", "_")}`);
}

export function commandItem(command: Command, t: Translate, score?: number): Item {
  return { kind: "command", key: `command:${command.id}`, title: command.title, subtitle: commandDescription(command, t), command, score };
}

// 打ち間違い（dupliacte tab）で当たるコマンド。略し打ちで当たって、もう候補に出ているものは除く。
// そのまま当たるコマンドがあれば、打ち間違いではないとみなして足さない。
function typoCommands(query: Query, commands: { command: Command; fields: NormalizedField[] }[], t: Translate): Item[] {
  if (commands.some(({ fields }) => scoreNormalized(query, fields) > 0)) return [];
  return commands
    .filter(({ fields }) => scoreNormalized(query, fields, scoreSubsequence) === 0)
    .map(({ command, fields }): Item => ({ ...commandItem(command, t, scoreNormalized(query, fields, scoreTypo)), fuzzy: true }))
    .filter((item) => item.score !== 0);
}

// コマンドだけに絞っているときの結果。入力が空なら全件を、よく選ぶ順に返す。
export function rankCommands(query: string, commands: Command[], { t, usage = {}, now = Date.now() }: { t: Translate; usage?: Usage; now?: number }) {
  if (!normalize(query)) return sortByUsage(commands.map((command) => commandItem(command, t)), usage, now);
  return rankResults(query, { t, commands, usage, now }).filter((item) => item.kind === "command");
}

// URL として開けそうな入力を完全な URL にする。そうでなければ null。
export function toUrl(input: string) {
  const text = input.trim();
  if (!text || /\s/.test(text)) return null;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) return text;
  if (/^(localhost|\d{1,3}(\.\d{1,3}){3})(:\d+)?([/?#].*)?$/i.test(text)) return `http://${text}`;
  if (/^[^\s/@]+\.[a-z]{2,}(:\d+)?([/?#].*)?$/i.test(text)) return `https://${text}`;
  return null;
}

// chrome.sessions.getRecentlyClosed の結果から、候補にする閉じたタブを新しい順に取り出す。
// ウィンドウごと閉じたものは含めない。同じ URL は一番新しいものだけを残す。exclude が true を返すタブ（パレット自身など）も外す。
type ClosedTab = chrome.tabs.Tab & { url: string; sessionId: string };

export function recentlyClosedTabs(sessions: chrome.sessions.Session[] | null | undefined, exclude: (tab: chrome.tabs.Tab) => boolean = () => false) {
  const seen = new Set<string>();
  const tabs: ClosedTab[] = [];
  for (const session of sessions ?? []) {
    const tab = session.tab;
    if (!tab?.url || tab.sessionId == null || exclude(tab) || seen.has(tab.url)) continue;
    seen.add(tab.url);
    tabs.push({ ...tab, url: tab.url, sessionId: tab.sessionId });
  }
  return tabs;
}

// 読み直した「最近閉じたもの」が前と同じか。同じなら描き直さない。
export function sameSessions(a: chrome.sessions.Session[], b: chrome.sessions.Session[]) {
  return a.length === b.length && a.every((session, i) => session.tab?.sessionId === b[i].tab?.sessionId && session.window?.sessionId === b[i].window?.sessionId);
}

// お気に入り > 開いているタブ > ブックマーク > 最近閉じたタブ > 他のデバイスのタブ > 履歴 の順で同じ URL を 1 つにまとめる。
// 送り仮名を落とさないと当たらない行よりも、そのまま当たった行を残す。
// entries は、この順に並んでいる（rankResults が種類ごとに足す）。
function dedupeByUrl(entries: Item[]) {
  const seen = new Set<string | undefined>();
  const kept = new Set<Item>();
  for (const entry of entries.toSorted((a, b) => stemOrder(a) - stemOrder(b))) {
    if (seen.has(entry.url)) continue;
    seen.add(entry.url);
    kept.add(entry);
  }
  return entries.filter((entry) => !entry.url || kept.has(entry));
}

// 候補から key の行を外す。外した行を選んでいたときは、同じ位置にくる次の行（末尾なら 1 つ上）を選ぶ。
export function removeResult(results: Item[], key: string, selectedKey: string | null) {
  const index = results.findIndex((item) => item.key === key);
  if (index === -1) return { results, selectedKey };
  const rest = results.toSpliced(index, 1);
  if (key !== selectedKey) return { results: rest, selectedKey };
  return { results: rest, selectedKey: rest[Math.min(index, rest.length - 1)]?.key ?? null };
}

// 入力に対して表示する結果を、スコアの高い順に返す。
// usage はパレットで選んだ記録（usage.ts）。よく選ぶ候補ほど、同じくらい一致するほかの候補より上に出す。
export interface Sources {
  commands?: Command[];
  favorites?: Favorite[];
  tabs?: SearchableTab[];
  bookmarks?: FlatBookmark[];
  closedTabs?: ClosedTab[];
  deviceTabs?: { deviceName: string; title: string; url: string }[];
  history?: chrome.history.HistoryItem[];
  // 名前で当たったスペースの行（spaces.ts の spaceItems）。Chrome API を使う spaces.ts に頼らないよう、作ったものを受け取る。
  spaces?: Item[];
}

export function rankResults(
  query: string,
  { t, commands = [], favorites = [], tabs = [], bookmarks = [], closedTabs = [], deviceTabs = [], history = [], spaces = [], usage = {}, now = Date.now() }: Sources & { t: Translate; usage?: Usage; now?: number },
) {
  const q = prepareQuery(query);
  const entries: Item[] = [];
  const searchableCommands = commands.map((command) => ({ command, fields: normalizeFields(commandFields(command)) }));
  for (const { command, fields } of searchableCommands) {
    const { score, byStem } = matchFields(q, fields, scoreSubsequence);
    if (score > 0) entries.push({ ...commandItem(command, t, score), byStem });
  }
  for (const favorite of favorites) {
    // 別名も重みを下げず、同じ当たり方のタブやブックマークより上に出す。
    const { score, byStem } = matchFields(q, normalizeFields([{ text: favorite.title }, ...favorite.keywords.map((text) => ({ text }))]));
    if (score > 0) entries.push({ kind: "favorite", key: `favorite:${favorite.url}`, title: favorite.title, subtitle: stripUrl(favorite.url), url: favorite.url, favorite, score, byStem });
  }
  for (const tab of tabs) {
    const item = tabItem(q, tab);
    if (item.score > 0) entries.push(item);
  }
  for (const bookmark of bookmarks) {
    // フォルダの行は、親フォルダの名前で当たったときだけ出す（Top と打つと First, Second が並ぶ）。
    const item = hasUrl(bookmark) ? bookmarkItem(q, bookmark) : folderItem(bookmark, parentFolderScore(q, bookmark), t);
    if (item.score > 0) entries.push(item);
  }
  for (const tab of closedTabs) {
    const { score, byStem } = matchFields(q, normalizeFields(pageFields(tab)));
    if (score > 0) entries.push({ kind: "closedTab", key: `closedTab:${tab.sessionId}`, title: tab.title || tab.url, subtitle: stripUrl(tab.url), url: tab.url, sessionId: tab.sessionId, score: score * CLOSED_TAB_FACTOR, byStem });
  }
  for (const tab of deviceTabs) {
    const { score, byStem } = matchFields(q, normalizeFields(pageFields(tab)));
    if (score > 0) entries.push({ kind: "deviceTab", key: `deviceTab:${tab.url}`, title: tab.title, subtitle: `${tab.deviceName} · ${stripUrl(tab.url)}`, url: tab.url, score: score * DEVICE_TAB_FACTOR, byStem });
  }
  // url のない履歴は開けないので候補にしない。
  for (const page of history.filter(hasUrl)) {
    const { score, byStem } = matchFields(q, normalizeFields(pageFields(page)));
    entries.push({ ...historyRow(page), score: Math.max(score, SCORE_API_FLOOR) * 0.9, byStem });
  }

  const ranked = withUsage(dedupeByUrl(entries), usage, now)
    .sort(byScore)
    .slice(0, MAX_RESULTS);

  const url = toUrl(query);
  if (url) insertAbove(ranked, { kind: "url", key: "url", title: t("openUrl", url), subtitle: "URL", url, score: SCORE_URL_ITEM }, SCORE_URL_ITEM);
  // Enter で一番上の候補を開く動きは変えないよう、検索の行は先頭には出さない（そのまま当たった候補がないときを除く）。
  const search: Item = { kind: "search", key: "search", title: t("searchFor", query.trim()), subtitle: t("defaultSearchEngine"), text: query.trim(), score: 0 };
  insertAbove(ranked, search, SCORE_SEARCH_ITEM, ranked[0]?.byStem ? 0 : 1);
  // 名前で当たるスペースは、ほかのどの候補よりも上に出す。
  ranked.unshift(...spaces);
  ranked.push(...withUsage(typoCommands(q, searchableCommands, t), usage, now).sort(byScore));
  return ranked;
}

// 点数が threshold より低いか、送り仮名を落とさないと当たらない、最初の候補の上に item を差し込む。ただし minIndex より上には入れない。
function insertAbove(ranked: Item[], item: Item, threshold: number, minIndex = 0) {
  const index = ranked.findIndex((entry) => entry.byStem || rankScore(entry) < threshold);
  ranked.splice(Math.max(minIndex, index === -1 ? ranked.length : index), 0, item);
}
