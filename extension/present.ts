// 型の上では null や undefined になりうるが、実際にはならない値を取り出す。Chrome API に依存しない。

// chrome.windows.create の結果や、空でない一覧から作る見本など。
// 返さなかったときは、黙って先へ進まずに落とす。
export function present<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) throw new Error(`${what} がない`);
  return value;
}
