// 候補の行のうち、入力した語に当たった部分を探す。Chrome API に依存しない純粋関数だけを置く。

import { splitQuery, unifyText, type Item } from "./search.ts";

// 行の文字を、入力に当たった部分（hit）とそれ以外に分けたもの。つなげると元の文字になる。
export interface TextPart {
  text: string;
  hit: boolean;
}

// 当たった部分を探す、先頭からの文字数。行は 1 行で切れて残りは見えないので、data: などの長い URL を打鍵ごとに調べない。
const MAX_LENGTH = 300;
// 正規化すると 1 文字にまとまることのある並び。濁点や半濁点は、前の文字と一緒に正規化する（「ｶﾞ」は「が」になる）。
const CLUSTER = /.[\p{M}ﾞﾟ]*/gsu;

// 入力を、強調する語に分ける。行ごとに同じ入力を正規化し直さないよう、入力が変わったときに 1 回だけ作る。
export function highlightTokens(query: string) {
  return splitQuery(query).tokens.filter(Boolean);
}

function append(parts: TextPart[], text: string, hit: boolean) {
  const last = parts.at(-1);
  if (last?.hit === hit) last.text += text;
  else parts.push({ text, hit });
}

// 正規化すると文字数が変わることがある（「㈱」は「(株)」になる）ので、正規化した文字ごとに、元の何番目のまとまりかを覚えて戻す。
// 送り仮名の揺れや打ち間違いで当たった語は、そのままの形では見つからないので、どこにも印を付けない。
// tokens は highlightTokens で作ったもの。
export function highlightParts(text: string, tokens: string[]): TextPart[] {
  const clusters = text.slice(0, MAX_LENGTH).match(CLUSTER) ?? [];
  let unified = "";
  const owners: number[] = [];
  for (const [index, cluster] of clusters.entries()) {
    const piece = unifyText(cluster);
    unified += piece;
    for (let i = 0; i < piece.length; i++) owners.push(index);
  }

  const hits = new Set<number>();
  for (const token of tokens) {
    for (let at = unified.indexOf(token); at !== -1; at = unified.indexOf(token, at + 1)) {
      for (const owner of owners.slice(at, at + token.length)) hits.add(owner);
    }
  }

  const parts: TextPart[] = [];
  for (const [index, cluster] of clusters.entries()) append(parts, cluster, hits.has(index));
  if (text.length > MAX_LENGTH) append(parts, text.slice(MAX_LENGTH), false);
  return parts;
}

// 入力した文字をそのまま文言に入れた行。当たったわけではないので、強調しない。
function echoesQuery(item: Item) {
  return ["url", "search", "siteSearch", "spaceSave"].includes(item.kind) || item.key === "tabGroup:new";
}

// 行のタイトルとその下の行を、強調する部分に分ける。
// コマンドの説明は検索に使わないが、別名（ja など）と同じ語が入っていることが多く、当たった理由が分かるので一緒に強調する。
export function highlightRow(item: Item, tokens: string[]) {
  const split = (text: string) => (echoesQuery(item) ? [{ text, hit: false }] : highlightParts(text, tokens));
  return { title: split(item.title), subtitle: split(item.subtitle) };
}
