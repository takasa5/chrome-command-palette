import assert from "node:assert/strict";
import { test } from "vitest";
import { hashWord, parseModel } from "../extension/semantic.ts";
import { packModel } from "../scripts/semantic/pack-model.ts";

const parse = (words: Parameters<typeof packModel>[0]) => parseModel(new Uint8Array(packModel(words)).buffer);
const vector = [-3, -1, 1, 3, ...new Array<number>(252).fill(0)];

test("語をハッシュの順に並べ、点数と一緒に詰める", () => {
  const words = ["a", "b", "c", "d"].map((text, i) => ({ text, score: -i - 1, vector }));
  const { hashes, checks, scores } = parse(words);
  const expected = words.map(({ text, score }) => ({ ...hashWord(text), score })).sort((a, b) => a.hash - b.hash);
  assert.deepEqual([...hashes], expected.map(({ hash }) => hash));
  assert.deepEqual([...checks], expected.map(({ check }) => check));
  assert.deepEqual([...scores], expected.map(({ score }) => score));
});

test("1 次元を 2 ビットに縮める", () => {
  // 標準偏差は √(20 / 256) ≒ 0.28 なので、-3 と -1 は一番下、1 と 3 は一番上、0 は 0 から 1 の間になる。
  const { vectors, scales } = parse([{ text: "a", score: -1, vector }]);
  assert.equal(vectors.length, 64);
  assert.equal(vectors[0], 0b11110000);
  assert.equal(vectors[1], 0b10101010);
  assert.ok(Math.abs(scales[0] - Math.sqrt(20 / 256)) < 1e-6);
});

test("すべて 0 のベクトルは倍率 0 で詰める", () => {
  assert.equal(parse([{ text: "a", score: -1, vector: new Array<number>(256).fill(0) }]).scales[0], 0);
});

test("ハッシュが同じ語があれば止める", () => {
  assert.throws(() => packModel([{ text: "a", score: -1, vector }, { text: "a", score: -2, vector }]), /ハッシュが同じ語/);
});
