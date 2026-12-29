// 短い文の意味の近さを、端末の中だけで計算する。Chrome API に依存しない。
// モデルは「語 → 意味を表す 256 個の数」の辞書で、文を語に区切り、語ごとの数を足し合わせたものを文の意味とする。
// 辞書（semantic-model.bin）は scripts/semantic/build-model.ts で作る。約 50 万語を文字列のまま持つと
// メモリを 200 MB ほど使うので、語はハッシュだけにし、数は 1 つ 2 ビットに縮めてある。

import { present } from "./present.ts";

const DIMENSIONS = 256;
const VECTOR_BYTES = DIMENSIONS / 4;
// 語ごとに、ハッシュ（4 + 2 バイト）、区切り方を決める点数、数の倍率、意味を表す数を持つ。
const WORD_BYTES = 4 + 4 + 4 + 2 + VECTOR_BYTES;
// 辞書を引く語の長さの上限。これより長い語は約 50 万語のうち 52 語だけで、記号の並びや連結された単語など、タイトルにまず出ないもの。
const MAX_WORD_LENGTH = 32;
// 辞書にない文字の点数は、辞書の一番低い点数からこれだけ下げる（元のモデルの区切り方と同じ）。
const UNKNOWN_PENALTY = 10;
// これより近いタブだけを出す。日本語と英語の見本で、正しい候補を残しつつ、無関係な候補がほとんど出ない値にした。
export const MIN_SIMILARITY = 0.25;
// 履歴は件数が多く、無関係なページもたまたま近くなりやすいので、タブより厳しくする。
export const MIN_HISTORY_SIMILARITY = 0.3;
const MAX_SIMILAR = 3;
// 続けて作るタイトルのベクトルの数。数十 ms で終わる。
const CHUNK_SIZE = 100;

export interface Model {
  // 語のハッシュ。小さい順に並び、ほかの配列も同じ順に並ぶ。
  hashes: Uint32Array;
  // 同じハッシュの別の語と取り違えないための、もう 1 つのハッシュ。
  checks: Uint16Array;
  scores: Float32Array;
  scales: Float32Array;
  vectors: Uint8Array;
  unknownScore: number;
}

export function parseModel(buffer: ArrayBuffer): Model {
  const words = buffer.byteLength / WORD_BYTES;
  if (!Number.isInteger(words)) throw new Error("モデルのファイルが壊れている");
  const scores = new Float32Array(buffer, words * 4, words);
  return {
    hashes: new Uint32Array(buffer, 0, words),
    scores,
    scales: new Float32Array(buffer, words * 8, words),
    checks: new Uint16Array(buffer, words * 12, words),
    vectors: new Uint8Array(buffer, words * 14),
    unknownScore: scores.reduce((lowest, score) => Math.min(lowest, score)) - UNKNOWN_PENALTY,
  };
}

// 1 文字ずつ足していけるハッシュ。文の中のすべての区間を、作り直さずに順に引けるようにする。
interface HashState {
  a: number;
  b: number;
}
const startHash = (): HashState => ({ a: 0x811c9dc5, b: 0x9e3779b9 });

function addToHash(state: HashState, code: number) {
  state.a = Math.imul(state.a ^ code, 0x01000193);
  const b = Math.imul(state.b ^ code, 0x85ebca6b);
  state.b = b ^ (b >>> 13);
}

function finishHash({ a, b }: HashState) {
  const mixed = Math.imul(a ^ (a >>> 16), 0xc2b2ae35);
  return { hash: (mixed ^ (mixed >>> 15)) >>> 0, check: b >>> 16 };
}

export function hashWord(word: string) {
  const state = startHash();
  for (let i = 0; i < word.length; i++) addToHash(state, word.charCodeAt(i));
  return finishHash(state);
}

// 辞書での語の番号。なければ -1。
function findWord({ hashes, checks }: Model, state: HashState) {
  const { hash, check } = finishHash(state);
  let low = 0;
  let high = hashes.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (hashes[middle] < hash) low = middle + 1;
    else high = middle;
  }
  for (let word = low; hashes[word] === hash; word++) {
    if (checks[word] === check) return word;
  }
  return -1;
}

// 元のモデルと同じ形に文を揃える。辞書の語は、空白を ▁ で表し、記号を前後の語から離して作られている。
export function normalizeText(text: string) {
  const spaced = text
    .normalize("NFKC")
    // 制御文字は元のモデルと同じく捨てる。
    .replace(/[\u0000-\u0008\u000b\u000e-\u001f\u007f]/g, "")
    .replace(/[\u200b-\u200f\ufeff]/g, " ")
    .replace(/[!-/:-@[-`{-~]/g, " $& ")
    .trim()
    .replace(/\s+/g, "▁");
  return `▁${spaced}`;
}

// 文の中の語。word は辞書での番号。
interface FoundWord {
  word: number;
  text: string;
}

// 文を辞書の語に区切り、順に並べて返す。点数の合計が一番高い区切り方を選ぶ。辞書にない文字は飛ばす。
export function splitWords(model: Model, text: string): FoundWord[] {
  const normalized = normalizeText(text);
  // paths[i] は、先頭から i 文字目までの一番よい区切り方。
  const paths: ({ score: number; from: number; word: number } | undefined)[] = [];
  const offer = (end: number, score: number, from: number, word: number) => {
    const best = paths[end];
    if (!best || score > best.score) paths[end] = { score, from, word };
  };
  let start = 0;
  for (const character of normalized) {
    const score = paths[start]?.score ?? 0;
    const next = start + character.length;
    const state = startHash();
    // 辞書にない文字の点数はどの語より低いので、辞書の語で区切れるときは選ばれない。
    offer(next, score + model.unknownScore, start, -1);
    for (let end = start + 1; end <= Math.min(normalized.length, start + MAX_WORD_LENGTH); end++) {
      addToHash(state, normalized.charCodeAt(end - 1));
      const word = findWord(model, state);
      if (word !== -1) offer(end, score + model.scores[word], start, word);
    }
    start = next;
  }
  const words: FoundWord[] = [];
  for (let end = normalized.length; end > 0; ) {
    const path = paths[end];
    if (!path) break;
    if (path.word !== -1) words.unshift({ word: path.word, text: normalized.slice(path.from, end) });
    end = path.from;
  }
  return words;
}

// 語の並びの意味を表す、長さ 1 のベクトル。語が 1 つもなければ、すべて 0 になる。
function toVector(model: Model, words: FoundWord[]): Float32Array {
  const sum = new Float32Array(DIMENSIONS);
  for (const { word } of words) {
    for (let i = 0; i < DIMENSIONS; i++) {
      // 2 ビットの 0〜3 は、-1.5、-0.5、0.5、1.5 を表す。
      const bits = (model.vectors[word * VECTOR_BYTES + (i >> 2)] >> ((i & 3) * 2)) & 3;
      sum[i] += (bits - 1.5) * model.scales[word];
    }
  }
  const length = Math.hypot(...sum);
  return length === 0 ? sum : sum.map((value) => value / length);
}

export function embed(model: Model, text: string) {
  return toVector(model, splitWords(model, text));
}

function similarity(a: Float32Array, b: Float32Array) {
  return a.reduce((sum, value, i) => sum + value * b[i], 0);
}

// title のうち、target（入力のベクトル）と意味の近い語。基準に届く語がなくても、当たった理由が分かるよう、一番近い語は返す。
export function similarWords(model: Model, target: Float32Array, title: string): string[] {
  const words = splitWords(model, title)
    .map((found) => ({ text: found.text.replaceAll("▁", ""), score: similarity(target, toVector(model, [found])) }))
    .filter(({ text }) => /[\p{L}\p{N}]/u.test(text));
  const best = Math.max(...words.map(({ score }) => score));
  return words.filter(({ score }) => score >= Math.min(best, MIN_SIMILARITY)).map(({ text }) => text);
}

// 調べるページ。key は候補の行の key。
export interface TitledPage {
  key: string;
  title: string;
}

// 意味の近いページと、そのタイトルのうち入力と意味の近い語。
export interface SimilarPage {
  key: string;
  words: string[];
}

// 意味の近いページを、近い順に返す関数を作る。
// タイトルのベクトルは打鍵ごとに作り直さないよう、次の検索まで持っておく。なくなったタイトルの分は捨てる。
// 履歴の数千件では、ベクトルを初めて作るのに 1 秒ほどかかる。小分けにして間に pause を挟み、
// その間に入力が変わったら（isCurrent が false）、やめて null を返す。作った分は次の検索で使う。
export function similarPageFinder(model: Model, minSimilarity: number, embedText = embed, findWords = similarWords) {
  const vectors = new Map<string, Float32Array>();
  return async (query: string, pages: TitledPage[], isCurrent: () => boolean, pause: () => Promise<unknown>): Promise<SimilarPage[] | null> => {
    const titles = new Set(pages.map(({ title }) => title));
    const missing = [...titles].filter((title) => !vectors.has(title));
    for (let start = 0; start < missing.length; start += CHUNK_SIZE) {
      for (const title of missing.slice(start, start + CHUNK_SIZE)) vectors.set(title, embedText(model, title));
      await pause();
      if (!isCurrent()) return null;
    }
    for (const title of vectors.keys()) if (!titles.has(title)) vectors.delete(title);
    const target = embedText(model, query);
    return pages
      .map(({ key, title }) => ({ key, title, score: similarity(target, present(vectors.get(title), "タイトルのベクトル")) }))
      .filter(({ score }) => score >= minSimilarity)
      .sort((a, b) => b.score - a.score)
      .slice(0, MAX_SIMILAR)
      .map(({ key, title }) => ({ key, words: findWords(model, target, title) }));
  };
}
