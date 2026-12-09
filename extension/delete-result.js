// @ts-check
// Shift+Delete で候補を消す操作と、消したブックマークを Ctrl+Z で元に戻す操作の判断。

// Shift+Delete で消せる候補なら、何から消すか（"history" か "bookmark"）を返す。
// ブックマークは URL を持つものだけにし、フォルダは中身ごと消えてしまうので扱わない。
/**
 * @param {{ kind?: string, bookmarkId?: string } | null | undefined} item
 * @returns {"history" | "bookmark" | null}
 */
export function deletableKind(item) {
  if (item?.kind === "history") return "history";
  if (item?.kind === "bookmark" && item.bookmarkId) return "bookmark";
  return null;
}

// キーを押す、離すたびに、選んだ行に Shift+Delete を出すか決める。Shift だけを押している間に出す。
// Alt も押しているときは Shift+Alt+数字（今のウィンドウへ移して開く）なので、行の番号の表示を優先する。
/**
 * @param {Pick<KeyboardEvent, "shiftKey" | "altKey" | "ctrlKey" | "metaKey">} event
 * @returns {boolean}
 */
export function showsDeleteHint({ shiftKey, altKey, ctrlKey, metaKey }) {
  return shiftKey && !altKey && !ctrlKey && !metaKey;
}

// 選んだ行に出す、消すときに押すキー。Mac には Delete（⌦）キーがないので、実際に押す fn+Shift+delete を記号で書く。
/**
 * @param {boolean} mac
 * @returns {string}
 */
export function deleteKeyLabel(mac) {
  return mac ? "fn⇧⌫" : "Shift+Delete";
}

// Ctrl+Z か。Mac の Cmd+Z や、Shift や Alt を足したものは含めない。
/**
 * @param {Pick<KeyboardEvent, "ctrlKey" | "metaKey" | "altKey" | "shiftKey" | "key">} event
 * @returns {boolean}
 */
export function isUndoKey(event) {
  return event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "z";
}

// 消す直前のブックマークから、元の場所に作り直すための chrome.bookmarks.create の引数を作る。
// 消したあとに同じフォルダの項目が減っていることがあるので、位置はフォルダの項目数（siblingCount）までに収める。
/**
 * @param {{ parentId?: string, index: number, title: string, url?: string }} node
 * @param {number} siblingCount
 * @returns {chrome.bookmarks.CreateDetails}
 */
export function restoreDetails(node, siblingCount) {
  return { parentId: node.parentId, index: Math.min(node.index, siblingCount), title: node.title, url: node.url };
}
