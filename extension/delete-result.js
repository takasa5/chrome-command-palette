// Shift+Delete で候補を消す操作と、消したブックマークを Ctrl+Z で元に戻す操作の判断。

// Shift+Delete で消せる候補なら、何から消すか（"history" か "bookmark"）を返す。
// ブックマークは URL を持つものだけにし、フォルダは中身ごと消えてしまうので扱わない。
export function deletableKind(item) {
  if (item?.kind === "history") return "history";
  if (item?.kind === "bookmark" && item.bookmarkId) return "bookmark";
  return null;
}

// Ctrl+Z か。Mac の Cmd+Z や、Shift や Alt を足したものは含めない。
export function isUndoKey(event) {
  return event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "z";
}

// 消す直前のブックマークから、元の場所に作り直すための chrome.bookmarks.create の引数を作る。
// 消したあとに同じフォルダの項目が減っていることがあるので、位置はフォルダの項目数（siblingCount）までに収める。
export function restoreDetails(node, siblingCount) {
  return { parentId: node.parentId, index: Math.min(node.index, siblingCount), title: node.title, url: node.url };
}
