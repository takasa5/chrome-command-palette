// Shift+Delete で候補を消す（タブは閉じる）操作と、消したブックマークを Ctrl+Z で元に戻す操作の判断。

import type { Item, Translate } from "./search.ts";

// Shift+Delete で消せる候補なら、何から消すか（"history"、"bookmark"、"space"）、または閉じるタブ（"tab"）かを返す。
// ブックマークは URL を持つものだけにし、フォルダは中身ごと消えてしまうので扱わない。
// タブの候補には、パレット自身のタブと重ねた先のページのタブが入らない（palette.ts の otherTabs）ので、ここでは除かない。
export function deletableKind(item: Item | null | undefined) {
  if (item?.kind === "history") return "history";
  if (item?.kind === "bookmark" && item.bookmarkId) return "bookmark";
  if (item?.kind === "tab") return "tab";
  if (item?.kind === "space") return "space";
  return null;
}

// キーを押す、離すたびに、選んだ行に Shift+Delete を出すか決める。Shift だけを押している間に出す。
// Alt も押しているときは Shift+Alt+数字（今のウィンドウへ移して開く）なので、行の番号の表示を優先する。
export function showsDeleteHint({ shiftKey, altKey, ctrlKey, metaKey }: Pick<KeyboardEvent, "shiftKey" | "altKey" | "ctrlKey" | "metaKey">) {
  return shiftKey && !altKey && !ctrlKey && !metaKey;
}

// 選んだ行に出す、消すときに押すキー。Mac には Delete（⌦）キーがないので、実際に押す fn+Shift+delete を記号で書く。
export function deleteKeyLabel(mac: boolean) {
  return mac ? "fn⇧⌫" : "Shift+Delete";
}

// 選んだ行に出す、Shift+Delete を押すと何が起きるかの文言。タブは消すのではなく閉じるので、言い分ける。
export function deleteHint(kind: NonNullable<ReturnType<typeof deletableKind>>, mac: boolean, t: Translate) {
  return t(kind === "tab" ? "closeHint" : "deleteHint", deleteKeyLabel(mac));
}

// Ctrl+Z か。Mac の Cmd+Z や、Shift や Alt を足したものは含めない。
export function isUndoKey(event: Pick<KeyboardEvent, "key" | "shiftKey" | "altKey" | "ctrlKey" | "metaKey">) {
  return event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "z";
}

// 消す直前のブックマークから、元の場所に作り直すための chrome.bookmarks.create の引数を作る。
// 消したあとに同じフォルダの項目が減っていることがあるので、位置はフォルダの項目数（siblingCount）までに収める。
export function restoreDetails(node: chrome.bookmarks.BookmarkTreeNode, siblingCount: number) {
  return { parentId: node.parentId, index: Math.min(node.index ?? siblingCount, siblingCount), title: node.title, url: node.url };
}
