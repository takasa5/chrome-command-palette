import assert from "node:assert/strict";
import { test } from "vitest";
import { embed, hashWord, normalizeText, parseModel, similarPageFinder, similarWords, splitWords } from "../extension/semantic.ts";
import { packModel, type Word } from "../scripts/semantic/pack-model.ts";

// 1 つの向き（axis）だけが違う 256 次元のベクトル。axis が同じ語は同じ意味になる。
// 縮めたあとも区別が付くよう、axis ごとに違う場所の符号を反転する。
const vector = (axis: number) => Array.from({ length: 256 }, (_, i) => ((i >> axis) & 1 ? 1 : -1));
const word = (text: string, score: number, axis = 0): Word => ({ text, score, vector: vector(axis) });

function model(words: Word[]) {
  const packed = packModel(words);
  return parseModel(new Uint8Array(packed).buffer);
}

// 番号は詰めたあとの並び（ハッシュの順）になるので、語に戻して比べる。
function split(words: Word[], text: string) {
  const sorted = words.map(({ text }) => ({ text, ...hashWord(text) })).sort((a, b) => a.hash - b.hash);
  return splitWords(model(words), text).map(({ word, text }) => {
    assert.equal(text, sorted[word].text, "番号と文字が同じ語を指す");
    return text;
  });
}

const near = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-6, `${actual} が ${expected} でない`);

test("モデルのファイルの長さが語の数と合わなければ、壊れているとみなす", () => {
  assert.throws(() => parseModel(new ArrayBuffer(79)), /壊れている/);
});

test("文の前後と空白を ▁ にし、記号を離し、全角と見えない文字を揃える", () => {
  assert.equal(normalizeText("  Ｈｅｌｌｏ \t world "), "▁Hello▁world");
  assert.equal(normalizeText("a/b"), "▁a▁/▁b");
  assert.equal(normalizeText("a(b)~c"), "▁a▁(▁b▁)▁~▁c");
  assert.equal(normalizeText("a\u0000\u001f\u007fb"), "▁ab");
  assert.equal(normalizeText("a\u200bb\u200fc"), "▁a▁b▁c");
  assert.equal(normalizeText(""), "▁");
});

test("点数の合計が一番高い区切り方を選ぶ", () => {
  const words = [word("▁", -5), word("a", -5), word("b", -5), word("▁a", -4), word("ab", -3), word("▁ab", -20)];
  assert.deepEqual(split(words, "ab"), ["▁", "ab"], "-8 が -9 と -20 より高い");
  assert.deepEqual(split([...words, word("▁abb", -1)], "abb"), ["▁abb"]);
  assert.deepEqual(split(words, ""), ["▁"]);
  assert.deepEqual(split([word("▁", -5), word("▁a", -5), word("ab", -5), word("b", -5)], "ab"), ["▁", "ab"], "同じ点数なら、最後の語が長いほう");
});

test("辞書にない文字は飛ばして、続きを区切る", () => {
  const words = [word("▁", -1), word("a", -2), word("b", -2)];
  assert.deepEqual(split(words, "axb"), ["▁", "a", "b"]);
  assert.deepEqual(split(words, "a😀b"), ["▁", "a", "b"], "サロゲートペアは 1 文字として飛ばす");
  assert.deepEqual(split([word("▁", -1), word("😀", -2)], "😀"), ["▁", "😀"]);
});

test("辞書にない文字の点数は、一番低い点数より 10 低い", () => {
  const { unknownScore } = model([word("a", -2), word("b", -7), word("c", -3)]);
  near(unknownScore, -17);
  // x は辞書にないので「▁、x、b」は -17 が入る。xb を 1 語とみなす区切り方のほうが高いときだけ、そちらを選ぶ。
  assert.deepEqual(split([word("▁", -1), word("b", -1), word("xb", -11)], "xb"), ["▁", "xb"]);
  assert.deepEqual(split([word("▁", -1), word("b", -1), word("xb", -30)], "xb"), ["▁", "xb"]);
});

test("辞書にある 1 文字を、辞書にない文字として飛ばさない", () => {
  // a を飛ばす（-40 - 10）より、辞書の a（-40）を使う。
  assert.deepEqual(split([word("▁", -1), word("a", -40)], "a"), ["▁", "a"]);
});

test("32 文字までの語を引く", () => {
  const long = `▁${"a".repeat(31)}`;
  assert.deepEqual(split([word(long, -1), word("▁", -5)], "a".repeat(31)), [long]);
  assert.deepEqual(split([word(`${long}a`, -1), word("▁", -5)], "a".repeat(32)), ["▁"]);
});

test("ハッシュが同じ別の語とは取り違えない", () => {
  const base = model([word("a", -1, 0)]);
  const { hash, check } = hashWord("a");
  const twice = (values: number[]) => values.flatMap((value) => [value, value]);
  const collided = {
    ...base,
    hashes: Uint32Array.from([hash, hash]),
    checks: Uint16Array.from([check ^ 1, check]),
    scores: Float32Array.from(twice([-1])),
    scales: Float32Array.from(twice([1])),
    vectors: Uint8Array.from([...base.vectors, ...base.vectors]),
  };
  assert.deepEqual(splitWords(collided, "a").map(({ word }) => word), [1]);
  assert.deepEqual(splitWords({ ...collided, checks: Uint16Array.from([check ^ 1, check ^ 2]) }, "a"), []);
});

test("ハッシュは、実際のモデルのファイルを作ったときの値から変わらない", () => {
  assert.deepEqual(hashWord("▁tax"), { hash: 3717833728, check: 49126 });
  assert.deepEqual(hashWord("税金"), { hash: 667575500, check: 65118 });
});

test("文のベクトルは、語のベクトルを倍率つきで足して長さ 1 に揃えたもの", () => {
  const words = [word("▁", -1, 0), { text: "a", score: -1, vector: vector(1).map((value) => value * 3) }];
  const result = embed(model(words), "a");
  near(Math.hypot(...result), 1);
  // 縮めると ±1 は ±0.5 か -0.5 倍に寄る。▁ と a の倍率は 1 と 3。
  const raw = vector(0).map((value, i) => (value > 0 ? 1.5 : -0.5) + 3 * (vector(1)[i] > 0 ? 1.5 : -0.5));
  const length = Math.hypot(...raw);
  result.forEach((value, i) => near(value, raw[i] / length));
});

test("知っている語がなければ、すべて 0 のベクトルになる", () => {
  assert.deepEqual(embed(model([word("a", -1)]), "x"), new Float32Array(256));
});

// 1 つ目の成分だけで近さが決まる、長さ 1 のベクトル。
const unit = (similarity: number) => Float32Array.from([similarity, Math.sqrt(1 - similarity ** 2)]);
const vectors: Record<string, Float32Array> = {
  税金: unit(1),
  確定申告: unit(0.9),
  住民税: unit(0.8),
  年末調整: unit(0.7),
  給与明細: unit(0.6),
  境目: unit(0.25),
  少し遠い: unit(0.24),
};
const finder = (calls: string[] = [], minSimilarity = 0.25) => {
  const find = similarPageFinder(
    {} as ReturnType<typeof parseModel>,
    minSimilarity,
    (_, text) => {
      calls.push(text);
      return vectors[text] ?? unit(0);
    },
    (_, target, title) => [`${title}:${target[0]}`],
  );
  return (query: string, pages: { key: string; title: string }[], isCurrent = () => true, pause = async () => {}) => find(query, pages, isCurrent, pause);
};
const found = async (finds: ReturnType<ReturnType<typeof finder>>) => (await finds)?.map(({ key }) => key);
const pages = (...titles: string[]) => titles.map((title, i) => ({ key: `tab:${i + 1}`, title }));

test("意味の近いページを、近い順に 3 件まで、タイトルの中の近い語と一緒に返す", async () => {
  assert.deepEqual(await finder()("税金", pages("給与明細", "住民税", "確定申告", "年末調整")), [
    { key: "tab:3", words: ["確定申告:1"] },
    { key: "tab:2", words: ["住民税:1"] },
    { key: "tab:4", words: ["年末調整:1"] },
  ]);
});

test("近さが基準に満たないページは返さない", async () => {
  assert.deepEqual(await found(finder()("税金", pages("少し遠い", "境目"))), ["tab:2"]);
  assert.deepEqual(await found(finder([], 0.65)("税金", pages("給与明細", "年末調整"))), ["tab:2"]);
});

test("タイトルのベクトルは使い回し、なくなったタイトルの分は作り直す", async () => {
  const calls: string[] = [];
  const find = finder(calls);
  await find("税金", pages("確定申告", "住民税", "住民税"));
  await find("税金", pages("確定申告"));
  assert.deepEqual(calls, ["確定申告", "住民税", "税金", "税金"]);
  await find("税金", pages("確定申告", "住民税"));
  assert.deepEqual(calls.slice(4), ["住民税", "税金"]);
});

test("ベクトルを 100 件作るごとに休み、作るものがなければ休まない", async () => {
  const calls: string[] = [];
  const paused: number[] = [];
  const find = finder(calls);
  const many = pages(...Array.from({ length: 200 }, (_, i) => `ページ ${i}`));
  const pause = async () => void paused.push(calls.length);
  await find("税金", many, () => true, pause);
  assert.deepEqual(paused, [100, 200]);
  await find("税金", many, () => true, pause);
  assert.equal(paused.length, 2);
});

test("休んでいる間に入力が変わったら null を返し、作った分は次の検索で使う", async () => {
  const calls: string[] = [];
  const find = finder(calls);
  const many = pages(...Array.from({ length: 150 }, (_, i) => `ページ ${i}`));
  let current = true;
  const pause = async () => {
    await Promise.resolve();
    current = false;
  };
  assert.equal(await find("税金", many, () => current, pause), null);
  assert.equal(calls.length, 100);
  await find("旅行", many);
  assert.deepEqual(calls.slice(100), [...many.slice(100).map(({ title }) => title), "旅行"]);
});

// 256 個のうち same 個だけが vector(0) と同じ向きのベクトル。same が大きいほど vector(0) に近い。
const mixed = (same: number) => vector(0).map((value, i) => (i < same ? value : -value));

test("タイトルのうち、入力と意味の近い語だけを、空白や記号を除いて返す", () => {
  const m = model([word("▁", -5), word("▁|", -1, 0), word("▁flights", -1, 0), word("▁to", -1, 3), word("宿", -1, 0), word("の", -1, 4)]);
  const target = embed(m, "flights");
  assert.deepEqual(similarWords(m, target, "flights to | 宿の"), ["flights", "宿"]);
});

test("近さの基準に届く語がなければ、一番近い語を返す", () => {
  const m = model([word("▁", -5), word("▁trip", -1, 0), word("▁near", -1, 0), { text: "▁far", score: -1, vector: mixed(120) }, { text: "▁farther", score: -1, vector: mixed(100) }]);
  const target = embed(m, "trip");
  assert.deepEqual(similarWords(m, target, "far farther"), ["far"]);
  assert.deepEqual(similarWords(m, target, "far near farther"), ["near"]);
});

test("語のないタイトルからは、近い語を返さない", () => {
  const m = model([word("▁", -1), word("▁a", -1)]);
  assert.deepEqual(similarWords(m, embed(m, "a"), "|"), []);
});
