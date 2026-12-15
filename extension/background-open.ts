// Cmd+Enter（Mac 以外は Ctrl+Enter）で、選んだ候補のページをバックグラウンドのタブに開き、パレットは閉じずに残す操作の判断。

import type { Item } from "./search.ts";

// バックグラウンドで開ける候補の種類。ページの URL を開くだけのものに限る。
// タブ（すでに開いている）、閉じたタブ（元の位置に戻して移る）、既定の検索エンジン（chrome.search で開く）、
// コマンド、フォルダ、タブグループは開くページがないか、開き方が違うので扱わない。
const OPENABLE_KINDS = new Set<string | undefined>(["favorite", "bookmark", "history", "url", "siteSearch", "readingList", "deviceTab"]);

// バックグラウンドで開く URL。開けない候補なら null。
export function backgroundUrl(item: Item | null | undefined) {
  if (!item || !OPENABLE_KINDS.has(item.kind) || !item.url) return null;
  return item.url;
}

// Mac は Cmd、それ以外は Ctrl。Mac の Ctrl は Ctrl+N/P などの移動に使うので含めない。
type Modifiers = Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "shiftKey" | "altKey">;

// シークレットウィンドウで開くキー（incognito-open.ts）も同じ修飾キーを使う。
export function backgroundModifier({ ctrlKey, metaKey }: Pick<Modifiers, "ctrlKey" | "metaKey">, mac: boolean) {
  return mac ? metaKey && !ctrlKey : ctrlKey && !metaKey;
}

// バックグラウンドで開くキーか。Shift や Alt を足したものは含めない。
export function isBackgroundOpenKey(event: Modifiers, mac: boolean) {
  return event.key === "Enter" && backgroundModifier(event, mac) && !event.shiftKey && !event.altKey;
}

// キーを押す、離すたびに、選んだ行にバックグラウンドで開くキーを出すか決める。Cmd（Ctrl）だけを押している間に出す。
export function showsBackgroundHint(event: Omit<Modifiers, "key">, mac: boolean) {
  return backgroundModifier(event, mac) && !event.shiftKey && !event.altKey;
}

// 選んだ行に出す、バックグラウンドで開くときに押すキー。
export function backgroundKeyLabel(mac: boolean) {
  return mac ? "⌘↵" : "Ctrl+Enter";
}
