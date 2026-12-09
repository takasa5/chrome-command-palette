// Merge All Windows で、他のウィンドウのタブをどう動かすかを決める。Chrome API に依存しない。

import { sameKindOtherWindows } from "./other-windows.ts";
import { isGrouped } from "./tab-groups.ts";

// ピンを比べる URL。読み込みが始まる前のタブは url が空なので、移り先の pendingUrl を使う。
// どちらもなければ空文字を返し、重ねない（別のページどうしを同じとみなして閉じないため）。
const pinUrl = (tab: chrome.tabs.Tab) => tab.url || tab.pendingUrl || "";

// windows は chrome.windows.getAll({ populate: true }) の結果。selfWindowId はパレットのあるウィンドウ。
// シークレットかどうかが違うウィンドウのタブは移せないので、パレットのウィンドウと同じものだけをまとめる。
// 返す moves は、移す順に並んだ { tabId, pinned } か { groupId }。グループはグループのまま 1 回で移す。
// 返す close は閉じるタブの ID。パレットのタブと、今のウィンドウか先に移すピンと同じ URL のピンを閉じる。
type Move = { tabId: number; pinned: boolean } | { groupId: number };

export function planMergeWindows(windows: chrome.windows.Window[], selfWindowId: number | undefined, isPalette: (tab: chrome.tabs.Tab) => boolean) {
  const self = windows.find((win) => win.id === selfWindowId);
  const others = sameKindOtherWindows(windows, selfWindowId);
  const pinnedUrls = new Set((self?.tabs ?? []).filter((tab) => tab.pinned).map(pinUrl).filter(Boolean));
  const movedGroups = new Set<number>();
  const moves: Move[] = [];
  const close: number[] = [];
  for (const win of others) {
    for (const tab of [...(win.tabs ?? [])].sort((a, b) => a.index - b.index)) {
      if (isPalette(tab)) {
        close.push(tab.id!);
      } else if (tab.pinned) {
        const url = pinUrl(tab);
        if (url && pinnedUrls.has(url)) {
          close.push(tab.id!);
        } else {
          if (url) pinnedUrls.add(url);
          moves.push({ tabId: tab.id!, pinned: true });
        }
      } else if (isGrouped(tab)) {
        if (movedGroups.has(tab.groupId)) continue;
        movedGroups.add(tab.groupId);
        moves.push({ groupId: tab.groupId });
      } else {
        moves.push({ tabId: tab.id!, pinned: false });
      }
    }
  }
  return { windowCount: others.length, moves, close };
}
