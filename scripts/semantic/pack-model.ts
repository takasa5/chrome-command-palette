// 語ごとの意味のベクトルを、extension/semantic.ts が読む形（semantic-model.bin）に詰める。
import { hashWord } from "../../extension/semantic.ts";

export interface Word {
  text: string;
  // 区切り方を決める点数（unigram の対数確率）
  score: number;
  // 256 次元
  vector: ArrayLike<number>;
}

// 1 次元を 2 ビットに縮める。語の中での標準偏差を 1 として、-1.5、-0.5、0.5、1.5 の近いほうに寄せる。
function quantize(vector: ArrayLike<number>) {
  const values = Array.from(vector);
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const deviation = Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length);
  const bytes = new Uint8Array(values.length / 4);
  values.forEach((value, i) => {
    const level = deviation === 0 ? 0 : Math.min(1, Math.max(-2, Math.floor(value / deviation)));
    bytes[i >> 2] |= (level + 2) << ((i & 3) * 2);
  });
  return { scale: deviation, bytes };
}

export function packModel(words: Word[]): Buffer {
  const packed = words
    .map(({ text, score, vector }) => ({ text, score, ...hashWord(text), ...quantize(vector) }))
    .sort((a, b) => a.hash - b.hash || a.check - b.check);
  packed.forEach(({ text, hash, check }, i) => {
    const previous = packed[i - 1];
    if (previous?.hash === hash && previous.check === check) throw new Error(`ハッシュが同じ語がある: ${previous.text} と ${text}`);
  });
  const columns = [
    Uint32Array.from(packed, ({ hash }) => hash),
    Float32Array.from(packed, ({ score }) => score),
    Float32Array.from(packed, ({ scale }) => scale),
    Uint16Array.from(packed, ({ check }) => check),
  ];
  return Buffer.concat([...columns.map((column) => Buffer.from(column.buffer)), ...packed.map(({ bytes }) => bytes)]);
}
