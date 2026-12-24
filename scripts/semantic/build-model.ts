// 意味の近いタブを探すモデル（extension/semantic-model.bin）を作る。モデルを替えるときだけ、手で動かす。
// 使い方: node scripts/semantic/build-model.ts <元のモデルのフォルダ>
// フォルダには、下の版の model.safetensors（約 500 MB）と tokenizer.json を置く。元のモデルは MIT ライセンス。
// https://huggingface.co/minishlab/potion-multilingual-128M/tree/73908c3438cf03b6a01bcb9611d62b23d0726f08
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { packModel } from "./pack-model.ts";

const SHA256 = {
  "model.safetensors": "14b5eb39cb4ce5666da8ad1f3dc6be4346e9b2d601c073302fa0a31bf7943397",
  "tokenizer.json": "19f1909063da3cfe3bd83a782381f040dccea475f4816de11116444a73e1b6a1",
};

const [dir] = process.argv.slice(2);
if (!dir) {
  console.error("元のモデルのフォルダを指定する");
  process.exit(2);
}

function read(name: keyof typeof SHA256) {
  const data = readFileSync(join(dir, name));
  if (createHash("sha256").update(data).digest("hex") !== SHA256[name]) throw new Error(`${name} が想定の版と違う`);
  return data;
}

// safetensors は、見出しの長さ（8 バイト）、JSON の見出し、数の並びの順に入っている。
const tensors = read("model.safetensors");
const headerEnd = 8 + Number(tensors.readBigUInt64LE(0));
const { embeddings } = JSON.parse(tensors.toString("utf8", 8, headerEnd)) as { embeddings: { shape: [number, number]; data_offsets: [number, number] } };
const [count, dimensions] = embeddings.shape;
const start = tensors.byteOffset + headerEnd + embeddings.data_offsets[0];
const values = new Float32Array(tensors.buffer.slice(start, start + count * dimensions * 4) as ArrayBuffer);

const { model } = JSON.parse(read("tokenizer.json").toString("utf8")) as { model: { vocab: [text: string, score: number][] } };
const words = model.vocab.map(([text, score], i) => ({ text, score, vector: values.subarray(i * dimensions, (i + 1) * dimensions) }));

const out = resolve(import.meta.dirname, "..", "..", "extension", "semantic-model.bin");
writeFileSync(out, packModel(words));
console.log(`${out} (${words.length} 語)`);
