// モデルの操作と状態を、人が読む言葉にする。palette.md の図と表、E2E の結果の表示で使う。
export const ACTIONS = {
  init: "始める",
  openNewTab: "Cmd+T",
  openOverlay: "Cmd+Shift+S",
  openFromAddressBar: "アドレスバーから Cmd+Shift+S",
  clearQuery: "入力を消す",
  enterFolder: "フォルダ名 + Enter",
  exitFolder: "Backspace",
  enterCommandScope: "Tab",
  enterSiteScope: "gh + Tab",
  enterGroupScope: "グループに入れるコマンド + Enter",
  exitScope: "Backspace",
  openBookmarkInBackground: "ブックマークを選んで Ctrl+Enter",
  ignoredBackspace: "Backspace",
  ignoredTab: "Tab",
  escape: "Esc",
  switchTab: "タブを選んで Enter",
  openHistory: "履歴を選んで Enter",
  openBookmark: "ブックマークを選んで Enter",
  runSiteSearch: "検索語 + Enter",
  groupTab: "グループ名 + Enter",
};

export const MODES = { closed: "閉じている", newTab: "新しいタブ", overlay: "ページに重ねる" };

// palette.qnt の操作名と状態。
export type Action = keyof typeof ACTIONS;
export interface ModelState {
  mode: keyof typeof MODES;
  // 入っているフォルダ。外側から順に並ぶ。
  folders: string[];
  // 絞り込み先。"" なら絞り込んでいない。
  scope: string;
  query: string;
}

// 開き方を除いた、パレットの中の状態。
export function describeScreen({ folders, scope, query }: Omit<ModelState, "mode">) {
  const parts: string[] = [];
  if (folders.length > 0) parts.push(`フォルダ ${folders.join(" / ")}`);
  if (scope === "commands") parts.push("コマンドに絞り込み");
  if (scope === "gh") parts.push("サイト内検索 gh");
  if (scope === "group") parts.push("グループ名の入力");
  parts.push(query ? `入力「${query}」` : "入力なし");
  return parts.join("・");
}

export const describeState = (state: ModelState) => (state.mode === "closed" ? MODES.closed : `${MODES[state.mode]}・${describeScreen(state)}`);
