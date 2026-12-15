// タブとウィンドウの id。Chrome の型では省略できるが、chrome.tabs.query などで得たものには必ずある
// （ないのはセッションから戻したタブや、開発者ツールのウィンドウなど）。
// 取り出したところで id のあるものに絞り、そのあとは ! で決めつけずに id を読む。

export type TabWithId = chrome.tabs.Tab & { id: number };
// populate で得たウィンドウ。タブも id のあるものに絞る。
export type WindowWithId = Omit<chrome.windows.Window, "tabs"> & { id: number; tabs: TabWithId[] };

export function hasId<T extends { id?: number }>(value: T): value is T & { id: number } {
  return value.id !== undefined;
}

// chrome.windows.getAll({ populate: true }) の結果を、id のあるウィンドウとタブに絞る。
export function windowsWithIds(windows: chrome.windows.Window[]): WindowWithId[] {
  return windows.filter(hasId).map((win) => ({ ...win, tabs: (win.tabs ?? []).filter(hasId) }));
}

// ID のあるはずのタブ（拡張機能のページのタブなど）から、ID を持つ型にする。
export function requireId<T extends { id?: number }>(value: T): T & { id: number } {
  if (!hasId(value)) throw new Error("ID がない");
  return value;
}
