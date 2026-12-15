// Cmd+Shift+Enter（Mac 以外は Ctrl+Shift+Enter）か、同じ修飾キーを押したままのクリックで、選んだ候補のページをシークレットウィンドウに開く操作の判断。

import { backgroundModifier } from "./background-open.ts";
import type { Item } from "./search.ts";

// シークレットウィンドウで開ける候補の種類。ページの URL を持つものに限る。
// 検索（chrome.search で開く）、コマンド、フォルダ、タブグループ、ウィンドウは開くページがないので扱わない。
const OPENABLE_KINDS = new Set<string | undefined>(["favorite", "tab", "closedTab", "bookmark", "history", "url", "siteSearch", "readingList", "deviceTab"]);

// シークレットウィンドウで開く URL。開けない候補なら null。
// chrome:// や拡張機能のページ、file: などは、シークレットウィンドウで開けないか、開いても普通のウィンドウと変わらないので、http と https に限る。
export function incognitoUrl(item: Item | null | undefined) {
  if (!item || !OPENABLE_KINDS.has(item.kind) || !item.url) return null;
  if (!URL.canParse(item.url) || !["http:", "https:"].includes(new URL(item.url).protocol)) return null;
  return item.url;
}

type Modifiers = Pick<KeyboardEvent, "ctrlKey" | "metaKey" | "shiftKey" | "altKey">;

// Cmd（Mac 以外は Ctrl）と Shift だけを押しているか。キー、クリック、キーの説明の表示で同じ判定を使う。
export function isIncognitoModifier(event: Modifiers, mac: boolean) {
  return backgroundModifier(event, mac) && event.shiftKey && !event.altKey;
}

// シークレットウィンドウで開くキーか。
export function isIncognitoOpenKey(event: Modifiers & Pick<KeyboardEvent, "key">, mac: boolean) {
  return event.key === "Enter" && isIncognitoModifier(event, mac);
}

// 選んだ行に出す、シークレットウィンドウで開くときに押すキー。
export function incognitoKeyLabel(mac: boolean) {
  return mac ? "⌘⇧↵" : "Ctrl+Shift+Enter";
}
