// 放置されたタブの判定。Chrome API に依存しない判定と、設定の読み出しを置く。

import type { TabWithId } from "./ids.ts";
import { withDefaults } from "./settings.ts";
import { isGrouped } from "./tab-groups.ts";

export const DEFAULT_STALE_HOURS = 6;
const HOUR_MS = 60 * 60 * 1000;

// chrome.storage.sync のキーと既定値。固定したタブとグループのタブは、既定では閉じない。
const STALE_SETTINGS = {
  staleTabsEnabled: true,
  staleHours: DEFAULT_STALE_HOURS,
  staleIncludePinned: false,
  staleIncludeGrouped: false,
};

export async function getStaleSettings() {
  return withDefaults(await chrome.storage.sync.get(STALE_SETTINGS), STALE_SETTINGS);
}

// タブを離れた時刻。background.ts がタブ ID をキーにして chrome.storage.session に書く。
// session には重ねたパレットの合言葉（overlay:...）も入るので、数字のキーと数の値だけを取り出す。
export function parseLeftAt(stored: Record<string, unknown>) {
  const leftAt: Record<number, number> = {};
  for (const [key, value] of Object.entries(stored)) {
    if (/^\d+$/.test(key) && typeof value === "number") leftAt[Number(key)] = value;
  }
  return leftAt;
}

// lastAccessed はタブを表示し始めた時刻で、離れても更新されない。
// 長く見ていたタブを離れた直後に閉じないよう、leftAt（タブ ID ごとの離れた時刻）も見る。
export function findStaleTabs(
  tabs: TabWithId[],
  {
    now,
    hours,
    leftAt = {},
    keepTabId = null,
    includePinned = false,
    includeGrouped = false,
  }: {
    now: number;
    hours: number;
    leftAt?: Record<number, number | undefined>;
    keepTabId?: number | null;
    includePinned?: boolean;
    includeGrouped?: boolean;
  },
) {
  return tabs.filter((tab) => {
    if (tab.active || tab.audible || tab.id === keepTabId) return false;
    if (tab.pinned && !includePinned) return false;
    if (isGrouped(tab) && !includeGrouped) return false;
    // 見た時刻が分からないタブは、放置されたか判断できないので閉じない。
    if (tab.lastAccessed === undefined) return false;
    return now - Math.max(tab.lastAccessed, leftAt[tab.id] ?? 0) >= hours * HOUR_MS;
  });
}
