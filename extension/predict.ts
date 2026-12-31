// 入力の続きの予測。手元にあるページやコマンドの名前から、打った文字のすぐ後によく続く語を探す。Chrome API に依存しない純粋関数だけを置く。

import { katakanaToHiragana } from "./search.ts";

// 予測の元にする名前を持つもの。title はページやコマンド、ja はコマンドの日本語名、name はスペース。
interface Named {
  title?: string;
  ja?: string;
  name?: string;
  // 履歴の訪問回数。
  visitCount?: number;
}

export interface PredictionSources {
  favorites?: Named[];
  spaces?: Named[];
  tabs?: Named[];
  bookmarks?: Named[];
  commands?: Named[];
  deviceTabs?: Named[];
  history?: Named[];
}

// shown は続きとして見せる文字、key は同じ長さの、入力と比べる文字。
interface Phrase {
  shown: string;
  key: string;
}

// 名前 1 つの重み。自分で登録したものは、数回開いただけの履歴より優先する。履歴は訪問回数が倍になるごとに 1 増える。
const WEIGHTS: Record<keyof PredictionSources, (item: Named) => number> = {
  favorites: () => 3,
  spaces: () => 3,
  bookmarks: () => 3,
  tabs: () => 2,
  commands: () => 2,
  deviceTabs: () => 1,
  history: (page) => Math.log2(1 + (page.visitCount ?? 0)),
};
// 1 文字では候補が多すぎて当たらない。
const MIN_LENGTH = 2;
// data: などの長いタイトルを打鍵ごとに調べない。
const MAX_LENGTH = 300;
const HIRAGANA_ONLY = /^[ぁ-ゖ]+$/;
// 日本語は空白で区切られないので、語の切れ目はブラウザの辞書で決める。英語の語もそのまま分かれる。
const segmenter = new Intl.Segmenter("ja", { granularity: "word" });

// 語をつなぐハイフンと下線は空白にそろえる。空白で分けた語はハイフンでつないだ名前にも当たるので、続きを足しても候補は減らない。
function unify(text: string) {
  return text
    .normalize("NFKC")
    .replace(/(?<=[\p{L}\p{N}])[-_](?=[\p{L}\p{N}])/gu, " ")
    .replace(/\s+/g, " ")
    .trimStart();
}

function toKey(unified: string) {
  return katakanaToHiragana(unified.toLowerCase());
}

function toPhrase(text: string): Phrase | null {
  const shown = unify(text.slice(0, MAX_LENGTH));
  const key = toKey(shown);
  // 小文字にすると長さが変わる文字（İ など）があると、位置がずれる。URL がそのままタイトルになったページは語が続かない。
  return key.length === shown.length && !shown.includes("://") ? { shown, key } : null;
}

// 打鍵ごとに正規化し直さないよう、元のオブジェクトごとに覚える。
const phraseCache = new WeakMap<Named, Phrase[]>();

function phrasesOf(item: Named) {
  let phrases = phraseCache.get(item);
  if (!phrases) {
    phrases = [item.title, item.ja, item.name].flatMap((text) => (text === undefined ? [] : (toPhrase(text) ?? [])));
    phraseCache.set(item, phrases);
  }
  return phrases;
}

// text の中で、語の先頭から head に当たるところを探し、その語の残りか、すぐ次の語を返す。記号を挟む語は続きとみなさない。
function continuation({ shown, key }: Phrase, head: string) {
  let segments: Intl.Segments | undefined;
  for (let start = key.indexOf(head); start !== -1; start = key.indexOf(head, start + 1)) {
    segments ??= segmenter.segment(shown);
    if (segments.containing(start)?.index !== start) continue;
    const end = start + head.length;
    const word = segments.containing(shown[end] === " " ? end + 1 : end);
    if (!word?.isWordLike) continue;
    let next = word.index + word.segment.length;
    // 「京都」の続きが「の」だけにならないよう、ひらがなだけの語は次の語まで含める。
    if (HIRAGANA_ONLY.test(shown.slice(end, next))) {
      const following = segments.containing(next);
      if (following?.isWordLike) next += following.segment.length;
    }
    return shown.slice(end, next);
  }
  return "";
}

// 続きごとに、それが出てくる名前の重みを足し、一番重いものを返す。
// タブとブックマークと履歴に同じページがあっても重ねて数えないよう、同じ名前は一番重いものだけを数える。
function heaviest(sources: PredictionSources, find: (phrase: Phrase) => string) {
  const found = new Map<string, { text: string; names: Map<string, number> }>();
  for (const kind of Object.keys(sources) as (keyof PredictionSources)[]) {
    for (const item of sources[kind] ?? []) {
      for (const phrase of phrasesOf(item)) {
        const text = find(phrase);
        if (!text) continue;
        const key = toKey(text);
        const entry = found.get(key) ?? { text, names: new Map<string, number>() };
        entry.names.set(phrase.key, Math.max(entry.names.get(phrase.key) ?? 0, WEIGHTS[kind](item)));
        found.set(key, entry);
      }
    }
  }
  let best = { text: "", weight: 0 };
  for (const { text, names } of found.values()) {
    const weight = [...names.values()].reduce((sum, value) => sum + value, 0);
    if (weight > best.weight) best = { text, weight };
  }
  return best.text;
}

// 入力の後ろに続けて見せる文字を返す。予測できなければ空文字。
// 入力がそのまま出てくる名前を優先し、なければ、最後の語の続きを、ほかの語も含む名前から探す。
export function predictNext(query: string, sources: PredictionSources) {
  const unified = unify(query);
  const key = toKey(unified);
  if (key.trimEnd().length < MIN_LENGTH) return "";
  let text = heaviest(sources, (phrase) => continuation(phrase, key));
  const words = /(.+) (\S+ ?)/.exec(key);
  if (!text && words) {
    const [, before, last] = words;
    const others = before.split(" ");
    text = heaviest(sources, (phrase) => (others.every((word) => phrase.key.includes(word)) ? continuation(phrase, last) : ""));
  }
  // 小文字で打っているときは、続きも小文字にする。
  return unified === unified.toLowerCase() ? text.toLowerCase() : text;
}
