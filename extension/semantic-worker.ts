// 意味の近いタブを探す Web Worker。モデルの読み込みと計算で、パレットの入力や描画を止めないように分ける。
// パレットを閉じると一緒に終わるので、使っていない間はメモリを使わない。
import { parseModel, similarTabFinder } from "./semantic.ts";
import type { SimilarAnswer, SimilarRequest } from "./similar-tabs.ts";

// eslint-disable-next-line no-restricted-globals -- 拡張機能に入っているモデルを読むだけで、外部とは通信しない
const finder = fetch("semantic-model.bin")
  .then((response) => response.arrayBuffer())
  .then((buffer) => similarTabFinder(parseModel(buffer)));

async function answer({ request, query, tabs }: SimilarRequest) {
  const find = await finder;
  const reply: SimilarAnswer = { request, tabIds: find(query, tabs) };
  postMessage(reply);
}

// 読み込めなかったときの reject は Worker の error にならないので、投げ直してパレットに伝える。
addEventListener("message", ({ data }: MessageEvent<SimilarRequest>) => {
  answer(data).catch((error: unknown) => setTimeout(() => { throw error; }));
});
