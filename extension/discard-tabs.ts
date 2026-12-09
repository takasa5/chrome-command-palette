// 破棄するタブの判定。Chrome API に依存しない。

// 各ウィンドウで表示していないタブのうち、破棄してよいものを返す。
// 表示中、固定、音が出ている、すでに破棄された、自動で破棄しない設定（autoDiscardable が false）のタブと、
// keepTabIds のタブ（パレットを開く前に見ていたタブ）は残す。
export function findDiscardableTabs(tabs: chrome.tabs.Tab[], { keepTabIds = [] }: { keepTabIds?: (number | undefined)[] } = {}) {
  return tabs.filter(
    (tab) =>
      !tab.active &&
      !tab.pinned &&
      !tab.audible &&
      !tab.discarded &&
      tab.autoDiscardable !== false &&
      !keepTabIds.includes(tab.id),
  );
}
