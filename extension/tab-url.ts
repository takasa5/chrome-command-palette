// タブの URL の読み方。Chrome API に依存しない。
// Chromium で確かめた値: 作った直後など、まだ何も表示していないタブは url が空文字で、行き先は pendingUrl にある。
// 表示中のページから別のページへ移る間は、url が今のページ、pendingUrl が移り先になる。移り終わると pendingUrl はなくなる。
// url と pendingUrl のどちらを先に見るかを揃えるため、pendingUrl はこの 2 つの関数を通して読む（eslint.config.ts）。

type TabUrls = Pick<chrome.tabs.Tab, "url" | "pendingUrl">;

// 今表示しているページの URL。まだ何も表示していないタブは、行き先を返す。どちらもなければ空文字。
export function shownUrl(tab: TabUrls) {
  return tab.url || tab.pendingUrl || "";
}

// 移り先の URL。移る途中でなければ、今表示しているページを返す。どちらもなければ空文字。
export function destinationUrl(tab: TabUrls) {
  return tab.pendingUrl || tab.url || "";
}
