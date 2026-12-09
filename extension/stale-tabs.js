// @ts-check
// 放置されたタブの判定。Chrome API に依存しない判定と、設定の読み出しを置く。

import { isGrouped } from "./tab-groups.js";

export const DEFAULT_STALE_HOURS = 6;
const HOUR_MS = 60 * 60 * 1000;

// chrome.storage.sync のキーと既定値。固定したタブとグループのタブは、既定では閉じない。
const STALE_SETTINGS = {
  staleTabsEnabled: true,
  staleHours: DEFAULT_STALE_HOURS,
  staleIncludePinned: false,
  staleIncludeGrouped: false,
};

export function getStaleSettings() {
  return chrome.storage.sync.get(STALE_SETTINGS);
}

// lastAccessed はタブを表示し始めた時刻で、離れても更新されない。
// 長く見ていたタブを離れた直後に閉じないよう、leftAt（タブ ID ごとの離れた時刻）も見る。
/**
 * @template {Pick<chrome.tabs.Tab, "id" | "active" | "audible" | "pinned" | "groupId" | "lastAccessed">} T
 * @param {T[]} tabs
 * @param {{ now: number, hours: number, leftAt?: Record<string, number>, keepTabId?: number | null, includePinned?: boolean, includeGrouped?: boolean }} options
 * @returns {T[]}
 */
export function findStaleTabs(tabs, { now, hours, leftAt = {}, keepTabId = null, includePinned = false, includeGrouped = false }) {
  return tabs.filter((tab) => {
    if (tab.active || tab.audible || tab.id === keepTabId) return false;
    if (tab.pinned && !includePinned) return false;
    if (isGrouped(tab) && !includeGrouped) return false;
    return now - Math.max(tab.lastAccessed, leftAt[String(tab.id)] ?? 0) >= hours * HOUR_MS;
  });
}
