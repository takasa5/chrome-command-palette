// 候補の行のうち、入力に当たった部分を探す。探す処理は Chrome API に依存しない純粋関数にし、ほかには色を付けるかの設定の読み出しだけを置く。

import { fuzzyRanges } from "./fuzzy.ts";
import { findStem, katakanaToHiragana, normalize, unifyWidthAndCase, type Item, type Query } from "./search.ts";
import { withDefaults } from "./settings.ts";
import { findWordTypos, type Range } from "./typo.ts";

// chrome.storage.sync のキーと既定値。
const HIGHLIGHT_SETTINGS = { highlightMatches: true };

export function getHighlightEnabled(): Promise<boolean> {
  return chrome.storage.sync.get(HIGHLIGHT_SETTINGS).then((stored) => withDefaults(stored, HIGHLIGHT_SETTINGS).highlightMatches);
}

// 行の文字を、入力に当たった部分（hit）とそれ以外に分けたもの。つなげると元の文字になる。
export interface TextPart {
  text: string;
  hit: boolean;
}

// 当たった部分を探す、先頭からの文字数。行は 1 行で切れて残りは見えないので、data: などの長い URL を打鍵ごとに調べない。
const MAX_LENGTH = 300;
// 正規化すると 1 文字にまとまることのある並び。濁点や半濁点は、前の文字と一緒に正規化する（「ｶﾞ」は「が」になる）。
const CLUSTER = /.[\p{M}ﾞﾟ]*/gsu;

function append(parts: TextPart[], text: string, hit: boolean) {
  const last = parts.at(-1);
  if (last?.hit === hit) last.text += text;
  else parts.push({ text, hit });
}

// 正規化した文字と、当たった部分（ranges）を元の文字に戻して分ける関数。
// 正規化すると文字数が変わることがある（「㈱」は「(株)」になる）ので、正規化した文字ごとに、元の何番目のまとまりかを覚えて戻す。
function unifyForHighlight(text: string) {
  const clusters = text.slice(0, MAX_LENGTH).match(CLUSTER) ?? [];
  let unified = "";
  const owners: number[] = [];
  for (const [index, cluster] of clusters.entries()) {
    const piece = unifyWidthAndCase(cluster);
    unified += piece;
    for (let i = 0; i < piece.length; i++) owners.push(index);
  }

  const split = (ranges: Range[]) => {
    const hits = new Set(ranges.flatMap(([start, end]) => owners.slice(start, end)));
    const parts: TextPart[] = [];
    for (const [index, cluster] of clusters.entries()) append(parts, cluster, hits.has(index));
    if (text.length > MAX_LENGTH) append(parts, text.slice(MAX_LENGTH), false);
    return parts;
  };
  return { unified, split };
}

function findAll(text: string, token: string) {
  const found: Range[] = [];
  if (!token) return found;
  for (let at = text.indexOf(token); at !== -1; at = text.indexOf(token, at + 1)) found.push([at, at + token.length]);
  return found;
}

// 入力の語をそのまま含む部分。なければ、送り仮名の揺れで当たる部分（「打合せ」で「打ち合わせ」）。
function highlightQuery(text: string, { tokens, stems }: Query) {
  const { unified, split } = unifyForHighlight(text);
  const hiragana = katakanaToHiragana(unified);
  return split(
    tokens.flatMap((token, i) => {
      const found = findAll(hiragana, token);
      const stem = stems?.[i];
      return found.length === 0 && stem ? findStem(unified, stem) : found;
    }),
  );
}

// 打ち間違いで当たったコマンド。語ごとに当てているので、語ごとに、そのまま含む部分か打ち間違いの部分を強調する。
function highlightTypos(text: string, { tokens }: Query) {
  const { unified, split } = unifyForHighlight(text);
  const hiragana = katakanaToHiragana(unified);
  return split(
    tokens.flatMap((token) => {
      const found = findAll(hiragana, token);
      return found.length > 0 ? found : findWordTypos(token, hiragana);
    }),
  );
}

// 意味の近いタブのタイトルのうち、入力と意味の近い語。
function highlightWords(text: string, words: string[]) {
  const { unified, split } = unifyForHighlight(text);
  const hiragana = katakanaToHiragana(unified);
  return split(words.flatMap((word) => findAll(hiragana, normalize(word))));
}

// 打ち間違いや略し打ちで当たった部分。URL はホスト名だけを調べて当てているので、残りは強調しない。
function highlightFuzzy(item: Item, query: Query) {
  const title = unifyForHighlight(item.title);
  const subtitle = unifyForHighlight(item.subtitle);
  const [titleRanges, hostRanges] = fuzzyRanges(query.text, [katakanaToHiragana(title.unified), katakanaToHiragana(subtitle.unified).split("/")[0]]);
  return { title: title.split(titleRanges), subtitle: subtitle.split(hostRanges) };
}

// 入力した文字をそのまま文言に入れた行。当たったわけではないので、強調しない。
function echoesQuery(item: Item) {
  return ["url", "search", "siteSearch", "spaceSave"].includes(item.kind) || item.key === "tabGroup:new";
}

// 行のタイトルとその下の行を、強調する部分に分ける。query は prepareQuery で作ったもの。
// enabled は設定でオンか。オフならどこも強調しない。
// コマンドの説明は検索に使わないが、別名（ja など）と同じ語が入っていることが多く、当たった理由が分かるので一緒に強調する。
export function highlightRow(item: Item, query: Query, enabled: boolean) {
  const plain = (text: string) => [{ text, hit: false }];
  if (!enabled || echoesQuery(item)) return { title: plain(item.title), subtitle: plain(item.subtitle) };
  if (item.fuzzy && item.kind === "command") return { title: highlightTypos(item.title, query), subtitle: highlightTypos(item.subtitle, query) };
  if (item.fuzzy) return highlightFuzzy(item, query);
  // 意味の近さはタイトルだけで決めている。
  if (item.kind === "tab" && item.similarWords) return { title: highlightWords(item.title, item.similarWords), subtitle: plain(item.subtitle) };
  return { title: highlightQuery(item.title, query), subtitle: highlightQuery(item.subtitle, query) };
}
