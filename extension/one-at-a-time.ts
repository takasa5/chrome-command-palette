// 時間のかかる問い合わせを 1 本ずつ流す。Chrome API と DOM に依存しない。

// run(task, isLatest) は前の task が終わるのを待ってから task を呼ぶ。
// 待っている間に新しい問い合わせが来て isLatest() が false になったら、task を呼ばずに null を返す。
// chrome.history.search は取り消せず、Chrome の中で順に処理されるので、打鍵ごとに投げると最後の結果が前の分を待たされる。
// 1 本ずつにして古い入力の分を捨て、待つのは走っている 1 本だけにする。
export function oneAtATime() {
  let last: Promise<unknown> = Promise.resolve();
  return function run<T>(task: () => Promise<T>, isLatest: () => boolean): Promise<T | null> {
    const next = last.then(() => (isLatest() ? task() : null));
    // 失敗しても次の問い合わせは流す。
    last = next.catch(() => undefined);
    return next;
  };
}
