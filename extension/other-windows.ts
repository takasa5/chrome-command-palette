// パレットのあるウィンドウ以外のウィンドウの扱い。Merge All Windows と Move Tab to Another Window で使う。

import { t } from "./i18n.ts";
import type { Context } from "./commands.ts";
import { normalize, scoreFields, type Item, type Scope, type Translate } from "./search.ts";
import { shownUrl } from "./tab-url.ts";
import { windowsWithIds, type WindowWithId } from "./ids.ts";

// パレットのウィンドウ（selfWindowId）以外で、シークレットかどうかがパレットのウィンドウと同じウィンドウ。
// シークレットかどうかが違うウィンドウとの間ではタブを移せない。
// ポップアップや DevTools を除くには、windows を chrome.windows.getAll({ windowTypes: ["normal"] }) で得る。
export function sameKindOtherWindows<W extends chrome.windows.Window>(windows: W[], selfWindowId: number | undefined) {
  const self = windows.find((win) => win.id === selfWindowId);
  return windows.filter((win) => win.id !== selfWindowId && win.incognito === (self?.incognito ?? false));
}

// タブを移す先として出すウィンドウ。windows は chrome.windows.getAll({ populate: true, windowTypes: ["normal"] }) の結果。
// title と url は、そのウィンドウのアクティブなタブのもの（url は favicon に使う）。
// パレットのタブは数えず、タイトルにも使わない。アクティブなタブがパレットなら、最後に見ていたタブを使う。
// 最後にタブを見たウィンドウから順に並べる。query があれば、ウィンドウのタブのタイトルと URL で絞り込む。
interface MoveTargetWindow {
  windowId: number;
  title: string;
  url: string;
  tabTitles: string[];
}

export function listMoveTargetWindows(query: string, windows: WindowWithId[], selfWindowId: number | undefined, isPalette: (tab: chrome.tabs.Tab) => boolean) {
  const listed = sameKindOtherWindows(windows, selfWindowId).map((win) => {
    const tabs = win.tabs.filter((tab) => !isPalette(tab)).sort((a, b) => a.index - b.index);
    const recent = [...tabs].sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0));
    const shown = tabs.find((tab) => tab.active) ?? recent[0];
    const url = shown ? shownUrl(shown) : "";
    return {
      entry: { windowId: win.id, title: shown?.title || url, url, tabTitles: tabs.map((tab) => tab.title || tab.url || "") },
      tabs,
      lastAccessed: recent[0]?.lastAccessed ?? 0,
    };
  });
  const matched = normalize(query)
    ? listed.filter(({ tabs }) =>
        tabs.some((tab) => scoreFields(query, [{ text: tab.title }, { text: shownUrl(tab), weight: 0.5 }], { fuzzy: true }) > 0),
      )
    : listed;
  return matched.sort((a, b) => b.lastAccessed - a.lastAccessed).map(({ entry }): MoveTargetWindow => entry);
}

// 移し先の行のサブタイトル。タブ数と、ウィンドウのタブのタイトル（タブグループの一覧と同じ形）。
export function moveTargetSubtitle(target: Pick<MoveTargetWindow, "tabTitles">, translate: Translate = t) {
  return [translate("tabGroupTabCount", String(target.tabTitles.length)), ...target.tabTitles].join(" · ");
}

// 対象のタブ（ctx.target）を windowId のウィンドウの末尾へ移し、そのウィンドウを前面に出して移したタブを見る。
// 別のウィンドウへ移すとピンが外れるので、移してから付け直す。元のウィンドウでは隣のタブへ戻る。
async function moveTargetToWindow(ctx: Context, windowId: number) {
  if (!ctx.target) throw new Error(t("noTabToMove"));
  const { id, pinned } = ctx.target;
  await chrome.tabs.move(id, { windowId, index: -1 });
  if (pinned) await chrome.tabs.update(id, { pinned: true });
  await chrome.tabs.update(id, { active: true });
  // leave で元のウィンドウのパレットが閉じるので、移し先へのフォーカスは先に済ませる。
  await chrome.windows.update(windowId, { focused: true });
  await ctx.leave(ctx.nextTarget?.id);
}

// 移し先を探すウィンドウ。打鍵ごとに読むので、1 回の絞り込みでは 1 回だけ読んで使い回す。
const normalWindows = async () => windowsWithIds(await chrome.windows.getAll({ populate: true, windowTypes: ["normal"] }));

// コマンドから入り、対象のタブを移すウィンドウを選ぶ。
const moveTabToWindowScope = (ctx: Context): Scope => ({
  keyword: "",
  get title() {
    return t("moveTabToWindowTitle");
  },
  search: async (query): Promise<Item[]> => {
    const windows = await normalWindows();
    // 一覧を出している間に他のウィンドウが閉じられたときだけ知らせる。絞り込んで合うものがないときは何も出さない。
    if (listMoveTargetWindows("", windows, ctx.self.windowId, ctx.isPalette).length === 0) {
      return [{ kind: "window", key: "window:none", title: t("noOtherWindows"), subtitle: "", run: () => {} }];
    }
    return listMoveTargetWindows(query, windows, ctx.self.windowId, ctx.isPalette).map((target) => ({
      kind: "window",
      key: `window:${target.windowId}`,
      title: target.title || t("unnamedWindow"),
      subtitle: moveTargetSubtitle(target),
      url: target.url || undefined,
      run: (runCtx) => moveTargetToWindow(runCtx, target.windowId),
    }));
  },
});

// 移し先が 1 つなら一覧を出さずに移し、2 つ以上なら一覧から選ぶ。
export async function moveTabToOtherWindow(ctx: Context) {
  const targets = listMoveTargetWindows("", await normalWindows(), ctx.self.windowId, ctx.isPalette);
  if (targets.length === 0) throw new Error(t("noOtherWindows"));
  if (targets.length === 1) return moveTargetToWindow(ctx, targets[0].windowId);
  ctx.enterScope(moveTabToWindowScope(ctx));
}
