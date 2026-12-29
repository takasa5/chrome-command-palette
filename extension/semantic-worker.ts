// 意味の近いタブと履歴を探す Web Worker。モデルの読み込みと計算で、パレットの入力や描画を止めないように分ける。
// パレットを閉じると一緒に終わるので、使っていない間はメモリを使わない。
import { MIN_HISTORY_SIMILARITY, MIN_SIMILARITY, parseModel, similarPageFinder } from "./semantic.ts";
import type { SimilarAnswer, SimilarRequest } from "./similar-tabs.ts";

// タイトルのベクトルを別々に持てるよう、種類ごとに分ける。
// eslint-disable-next-line no-restricted-globals -- 拡張機能に入っているモデルを読むだけで、外部とは通信しない
const finders = fetch("semantic-model.bin")
  .then((response) => response.arrayBuffer())
  .then((buffer) => {
    const model = parseModel(buffer);
    return { tabs: similarPageFinder(model, MIN_SIMILARITY), history: similarPageFinder(model, MIN_HISTORY_SIMILARITY) };
  });
let latestRequest = 0;

async function answer({ request, kind, query, pages }: SimilarRequest) {
  latestRequest = request;
  const find = (await finders)[kind];
  // 新しい入力の分が届いたら、古い入力の分はやめて先に答える。
  const found = await find(query, pages, () => request === latestRequest, () => new Promise((resolve) => setTimeout(resolve)));
  const reply: SimilarAnswer = { request, pages: found ?? [] };
  postMessage(reply);
}

// 読み込めなかったときの reject は Worker の error にならないので、投げ直してパレットに伝える。
addEventListener("message", ({ data }: MessageEvent<SimilarRequest>) => {
  answer(data).catch((error: unknown) => setTimeout(() => { throw error; }));
});
