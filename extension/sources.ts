// パレットの候補に出す種類の設定。Chrome API に依存しない絞り込みと、設定の読み出しを置く。
// お気に入り、URL を開く、検索は、自分で登録したものか入力そのものなので、常に出す。

import { withDefaults } from "./settings.ts";

// chrome.storage.sync のキーと既定値。既定ではすべて出す。
export const SOURCE_SETTINGS = {
  showCommands: true,
  showTabs: true,
  showBookmarks: true,
  showClosedTabs: true,
  showHistory: true,
  showDeviceTabs: true,
};

// rankResults に渡す候補の配列と、それを出すかを決める設定のキー。
const SOURCE_KEYS: Record<string, string> = {
  commands: "showCommands",
  tabs: "showTabs",
  bookmarks: "showBookmarks",
  closedTabs: "showClosedTabs",
  history: "showHistory",
  deviceTabs: "showDeviceTabs",
};

export function getSourceSettings(): Promise<Record<string, boolean>> {
  return chrome.storage.sync.get(SOURCE_SETTINGS).then((stored) => withDefaults(stored, SOURCE_SETTINGS));
}

// 設定で出す種類か。値がないときは出す。
export function showsSource(settings: Record<string, boolean | undefined>, source: string) {
  return settings[SOURCE_KEYS[source]] !== false;
}

// 設定で出さない種類の候補を空にする。rankResults に渡す前に使う。
export function filterSources<S extends object>(sources: S, settings: Record<string, boolean | undefined>): S {
  const filtered = { ...sources } as Record<string, unknown>;
  for (const source of Object.keys(SOURCE_KEYS)) {
    if (source in filtered && !showsSource(settings, source)) filtered[source] = [];
  }
  return filtered as S;
}
