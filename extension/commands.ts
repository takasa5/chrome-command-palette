// パレットから実行できるブラウザ操作。
// needsTarget のコマンドは、パレットを開く直前に見ていたタブ（ctx.target）を操作する。

import { t } from "./i18n.ts";
import { boundsOnDisplay, displayOf, nextDisplayMove, usableDisplays, windowBounds } from "./displays.ts";
import { findDiscardableTabs } from "./discard-tabs.ts";
import { findDuplicateTabs } from "./duplicate-tabs.ts";
import { planMergeWindows } from "./merge-windows.ts";
import { moveTabToOtherWindow } from "./other-windows.ts";
import { deviceTabsScope } from "./device-tabs.ts";
import { addToReadingList, markAsRead, readingListScope } from "./reading-list.ts";
import { planDomainSort } from "./sort-tabs.ts";
import { saveSpaceScope } from "./spaces.ts";
import { syncSpace } from "./sync-space.ts";
import { findStaleTabs, getStaleSettings, parseLeftAt } from "./stale-tabs.ts";
import type { Item, Scope } from "./search.ts";
import { hasId, windowsWithIds, type TabWithId } from "./ids.ts";
import { present } from "./present.ts";
import { shownUrl } from "./tab-url.ts";
import { withDefaults } from "./settings.ts";
import { closeCurrentTabGroup, closeTabGroupScope, groupTabScope, groupTabsByDomain, isGrouped, setTabGroupsCollapsed, ungroupTab } from "./tab-groups.ts";

// コマンドの実行に渡す、パレットの状態と操作。palette.ts が作る。
export interface Context {
  // パレットのタブ。ページに重ねたときは、重ねたページのタブ。
  self: TabWithId;
  // パレットのウィンドウのタブ。パレットのタブは入らない。
  windowTabs: TabWithId[];
  // パレットを開く直前に見ていたタブと、その前に見ていたタブ。
  target: TabWithId | null;
  nextTarget: TabWithId | null;
  isPalette: (tab: chrome.tabs.Tab) => boolean;
  navigate: (url: string) => Promise<unknown>;
  pageTabId: () => Promise<number | undefined>;
  leave: (focusTabId?: number | null) => Promise<void>;
  openTab: (tab: TabWithId) => Promise<unknown>;
  enterScope: (scope: Scope) => void;
}

// needsTarget のコマンドに渡す文脈。対象のタブがあるときだけ出すので、target は null にならない。
type TargetContext = Context & { target: TabWithId };

export type { TabWithId };

const chromePage = (id: string, title: string, ja: string, keywords: string[], url: string, featured = false): Command => ({
  id,
  title,
  ja,
  keywords,
  featured,
  run: (ctx: Context) => ctx.navigate(url),
});

// パレットの候補に出すコマンド。enabledBy のコマンドは、設定（settings）でそのキーが false なら出さない。
// needsGroupedTarget のコマンドは、対象のタブ（target）がグループに入っているときだけ出す。
export function availableCommands(
  commands: Command[],
  { target = null, settings = {} }: { target?: chrome.tabs.Tab | null; settings?: Record<string, boolean | undefined> },
) {
  return commands.filter(
    (command) =>
      (!command.needsTarget || target) &&
      (!command.needsGroupedTarget || (target && isGrouped(target))) &&
      (!command.enabledBy || settings[command.enabledBy] !== false),
  );
}

// コマンドを実行する。needsTarget のコマンドには、対象のタブがある文脈を渡す。
// 対象のタブがないときは候補に出さない（availableCommands）ので、ここで止まるのは呼び出し側の誤り。
export function runCommand(command: Command, ctx: Context) {
  if (!command.needsTarget) return command.run(ctx);
  const target = present(ctx.target, "対象のタブ");
  return command.run({ ...ctx, target });
}

export async function getNewWindowPins() {
  const { newWindowPins } = withDefaults(await chrome.storage.sync.get("newWindowPins"), { newWindowPins: true });
  return newWindowPins;
}

// パレットのあるウィンドウ以外の、閉じるウィンドウの ID。
export function otherWindowIds(windows: chrome.windows.Window[], selfWindowId: number) {
  return windows.filter(hasId).filter((win) => win.id !== selfWindowId).map((win) => win.id);
}

// 対象のタブ（target）より左側（side が "left"）か右側（"right"）の、固定していないタブの ID。
export function sideTabIds(windowTabs: TabWithId[], target: chrome.tabs.Tab, side: "left" | "right") {
  const isSide = side === "left" ? (tab: chrome.tabs.Tab) => tab.index < target.index : (tab: chrome.tabs.Tab) => tab.index > target.index;
  return windowTabs.filter((tab) => isSide(tab) && !tab.pinned).map((tab) => tab.id);
}

// 対象のタブ（target）以外の、固定していないタブの ID。
export function otherTabIds(windowTabs: TabWithId[], target: chrome.tabs.Tab) {
  return windowTabs.filter((tab) => tab.id !== target.id && !tab.pinned).map((tab) => tab.id);
}

// 対象のタブ（target）を動かす先の index（chrome.tabs.move に渡す値）。動かせないときは null。
// where は "left"（1 つ左）、"right"（1 つ右）、"start"（先頭）、"end"（末尾）。
// 固定したタブは固定したタブの中で、それ以外はそれ以外の中で動かす。
// windowTabs にパレットのタブは入らないので、隣のタブの index を使い、パレットを挟んでいても 1 つずつ動く。
type MoveTo = "left" | "right" | "start" | "end";

export function tabMoveIndex(windowTabs: chrome.tabs.Tab[], target: chrome.tabs.Tab, where: MoveTo) {
  const area = windowTabs.filter((tab) => tab.pinned === target.pinned).sort((a, b) => a.index - b.index);
  const at = area.findIndex((tab) => tab.id === target.id);
  if (at === -1) return null;
  const to = { left: at - 1, right: at + 1, start: 0, end: area.length - 1 }[where];
  if (to < 0 || to >= area.length || to === at) return null;
  return area[to].index;
}

// action を実行してから、パレットを閉じて対象のタブ（ctx.target）へ戻るコマンドの run。
// action が失敗したときは閉じず、パレットにエラーを出す。
export const thenLeave =
  <C extends Context>(action: (ctx: C) => unknown) =>
  async (ctx: C) => {
    await action(ctx);
    await ctx.leave();
  };

const moveTab = (where: MoveTo) =>
  thenLeave(async (ctx: TargetContext) => {
    const index = tabMoveIndex(ctx.windowTabs, ctx.target, where);
    if (index !== null) await chrome.tabs.move(ctx.target.id, { index });
  });

const zoomBy = (factor: number) =>
  thenLeave(async (ctx: TargetContext) => {
    const zoom = await chrome.tabs.getZoom(ctx.target.id);
    await chrome.tabs.setZoom(ctx.target.id, zoom * factor);
  });

// パレットのウィンドウを state（"fullscreen" や "maximized"）と通常の大きさとで切り替える。
const toggleWindowState = (state: "fullscreen" | "maximized") =>
  thenLeave(async (ctx: Context) => {
    const win = await chrome.windows.get(ctx.self.windowId);
    await chrome.windows.update(ctx.self.windowId, { state: win.state === state ? "normal" : state });
  });

// パレットのコマンド。ctx はパレットが渡す実行の文脈（Context）。
// needsTarget のコマンドは対象のタブがあるときだけ出すので、run は target のある文脈（TargetContext）を受け取る。
export type Command = {
  id: string;
  title: string;
  ja: string;
  keywords: string[];
  featured?: boolean;
  enabledBy?: string;
} & (
  | { needsTarget: true; needsGroupedTarget?: boolean; run: (ctx: TargetContext) => void | Promise<unknown> }
  | { needsTarget?: false; needsGroupedTarget?: undefined; run: (ctx: Context) => void | Promise<unknown> }
);

export const COMMANDS: Command[] = [
  {
    id: "new-window",
    title: "New Window",
    ja: "新しいウィンドウ",
    keywords: ["window", "新規ウィンドウ"],
    featured: true,
    run: thenLeave(async (ctx) => {
      const pins = (await getNewWindowPins()) ? ctx.windowTabs.filter((t) => t.pinned) : [];
      const { id: windowId } = present(await chrome.windows.create(), "新しいウィンドウ");
      // 並び順を保つため、1 つずつ開く。file: などオリジンを持たないページはそのまま開く。
      for (const pin of pins) {
        const url = shownUrl(pin);
        const { origin } = new URL(url);
        await chrome.tabs.create({ windowId, url: origin === "null" ? url : origin, pinned: true, active: false });
      }
    }),
  },
  {
    id: "incognito",
    title: "New Incognito Window",
    ja: "シークレットウィンドウ",
    keywords: ["incognito", "private", "secret", "シークレット"],
    featured: true,
    run: thenLeave(() => chrome.windows.create({ incognito: true })),
  },
  {
    id: "new-tab",
    title: "New Tab",
    ja: "標準の新しいタブページ",
    keywords: ["blank", "新規タブ"],
    run: (ctx) => ctx.navigate("chrome://new-tab-page"),
  },
  {
    id: "reopen-tab",
    title: "Reopen Closed Tab",
    ja: "閉じたタブを開き直す",
    keywords: ["restore", "undo", "復元", "元に戻す"],
    featured: true,
    run: async (ctx) => {
      // パレット自身も「閉じたタブ」に記録されるので読み飛ばす。
      const closed = await chrome.sessions.getRecentlyClosed();
      const entry = closed.find((c) => !c.tab || !ctx.isPalette(c.tab));
      if (!entry) throw new Error(t("noClosedTabs"));
      const sessionId = entry.tab?.sessionId ?? entry.window?.sessionId;
      if (!sessionId) throw new Error(t("noClosedTabs"));
      await chrome.sessions.restore(sessionId);
      await ctx.leave(null);
    },
  },
  {
    id: "close-tab",
    title: "Close Tab",
    ja: "タブを閉じる",
    keywords: ["閉じる"],
    needsTarget: true,
    run: async (ctx) => {
      await chrome.tabs.remove(ctx.target.id);
      await ctx.leave(ctx.nextTarget?.id);
    },
  },
  {
    id: "close-other-tabs",
    title: "Close Other Tabs",
    ja: "他のタブを閉じる",
    keywords: ["others"],
    needsTarget: true,
    run: thenLeave((ctx) => chrome.tabs.remove(otherTabIds(ctx.windowTabs, ctx.target))),
  },
  {
    id: "close-right-tabs",
    title: "Close Tabs to the Right",
    ja: "右側のタブを閉じる",
    keywords: ["right", "below", "下"],
    needsTarget: true,
    run: thenLeave((ctx) => chrome.tabs.remove(sideTabIds(ctx.windowTabs, ctx.target, "right"))),
  },
  {
    id: "close-left-tabs",
    title: "Close Tabs to the Left",
    ja: "左側のタブを閉じる",
    keywords: ["left", "above", "上"],
    needsTarget: true,
    run: thenLeave((ctx) => chrome.tabs.remove(sideTabIds(ctx.windowTabs, ctx.target, "left"))),
  },
  {
    id: "archive-stale-tabs",
    title: "Archive Stale Tabs",
    ja: "しばらく見ていないタブを閉じる",
    keywords: ["cleanup", "close", "old", "アーカイブ", "掃除", "整理", "古いタブ", "放置"],
    enabledBy: "staleTabsEnabled",
    run: thenLeave(async (ctx) => {
      const [tabs, settings, leftAt] = await Promise.all([chrome.tabs.query({}).then((all) => all.filter(hasId)), getStaleSettings(), chrome.storage.session.get(null).then(parseLeftAt)]);
      const { staleHours: hours, staleIncludePinned: includePinned, staleIncludeGrouped: includeGrouped } = settings;
      const stale = findStaleTabs(tabs, { now: Date.now(), hours, leftAt, keepTabId: ctx.target?.id, includePinned, includeGrouped });
      if (stale.length === 0) throw new Error(t("noStaleTabs", hours));
      await chrome.tabs.remove(stale.map((tab) => tab.id));
    }),
  },
  {
    id: "close-duplicate-tabs",
    title: "Close Duplicate Tabs",
    ja: "重複したタブを閉じる",
    keywords: ["dedupe", "cleanup", "same", "重複", "掃除", "整理", "同じタブ"],
    run: thenLeave(async (ctx) => {
      const tabs = (await chrome.tabs.query({})).filter(hasId).filter((tab) => !ctx.isPalette(tab));
      const duplicates = findDuplicateTabs(tabs, { keepTabIds: [ctx.self.id, ctx.target?.id] });
      if (duplicates.length === 0) throw new Error(t("noDuplicateTabs"));
      await chrome.tabs.remove(duplicates.map((tab) => tab.id));
    }),
  },
  {
    id: "discard-background-tabs",
    title: "Discard Background Tabs",
    ja: "表示していないタブを破棄してメモリを空ける",
    keywords: ["memory", "suspend", "sleep", "unload", "free", "メモリ", "破棄", "休止", "解放", "節約"],
    run: thenLeave(async (ctx) => {
      const tabs = (await chrome.tabs.query({})).filter(hasId).filter((tab) => !ctx.isPalette(tab));
      const targets = findDiscardableTabs(tabs, { keepTabIds: [ctx.self.id, ctx.target?.id] });
      // 破棄できなかったタブは undefined が返るか、失敗する。1 つの失敗で残りを止めない。
      const discarded = await Promise.all(targets.map((tab) => chrome.tabs.discard(tab.id).catch(() => undefined)));
      if (!discarded.some(Boolean)) throw new Error(t("noDiscardableTabs"));
    }),
  },
  {
    id: "palette-settings",
    title: "Command Palette Settings",
    ja: "コマンドパレットの設定",
    keywords: ["options", "preferences", "stale", "cleanup", "account", "掃除", "アカウント", "オプション"],
    run: (ctx) => ctx.navigate(chrome.runtime.getURL("options.html")),
  },
  {
    id: "close-window",
    title: "Close Window",
    ja: "ウィンドウを閉じる",
    keywords: ["quit"],
    run: (ctx) => chrome.windows.remove(ctx.self.windowId),
  },
  {
    id: "close-other-windows",
    title: "Close Other Windows",
    ja: "他のウィンドウを閉じる",
    keywords: ["others", "window", "閉じる"],
    run: thenLeave(async (ctx) => {
      // ポップアップや DevTools のウィンドウは残し、通常のウィンドウだけを閉じる。
      const ids = otherWindowIds(await chrome.windows.getAll({ windowTypes: ["normal"] }), ctx.self.windowId);
      if (ids.length === 0) throw new Error(t("noOtherWindows"));
      for (const id of ids) await chrome.windows.remove(id);
    }),
  },
  {
    id: "merge-all-windows",
    title: "Merge All Windows",
    ja: "すべてのウィンドウをまとめる",
    keywords: ["combine", "gather", "consolidate", "window", "統合", "集める", "まとめる"],
    run: thenLeave(async (ctx) => {
      const windows = windowsWithIds(await chrome.windows.getAll({ populate: true, windowTypes: ["normal"] }));
      const plan = planMergeWindows(windows, ctx.self.windowId, ctx.isPalette);
      if (plan.windowCount === 0) throw new Error(t("noOtherWindows"));
      const windowId = ctx.self.windowId;
      // 並び順を保つため、1 つずつ末尾へ移す。別のウィンドウへ移すとピンが外れるので、移してから付け直す。
      for (const move of plan.moves) {
        if ("groupId" in move) {
          await chrome.tabGroups.move(move.groupId, { windowId, index: -1 });
        } else {
          await chrome.tabs.move(move.tabId, { windowId, index: -1 });
          if (move.pinned) await chrome.tabs.update(move.tabId, { pinned: true });
        }
      }
      // 移し終えてから閉じる。タブがなくなったウィンドウは Chrome が閉じる。
      if (plan.close.length > 0) await chrome.tabs.remove(plan.close);
    }),
  },
  {
    id: "reload",
    title: "Reload",
    ja: "再読み込み",
    keywords: ["refresh", "更新", "リロード"],
    needsTarget: true,
    run: thenLeave((ctx) => chrome.tabs.reload(ctx.target.id)),
  },
  {
    id: "hard-reload",
    title: "Hard Reload",
    ja: "キャッシュを無視して再読み込み",
    keywords: ["refresh", "cache", "スーパーリロード"],
    needsTarget: true,
    run: thenLeave((ctx) => chrome.tabs.reload(ctx.target.id, { bypassCache: true })),
  },
  {
    id: "back",
    title: "Go Back",
    ja: "前のページへ戻る",
    keywords: ["戻る"],
    needsTarget: true,
    run: thenLeave((ctx) => chrome.tabs.goBack(ctx.target.id)),
  },
  {
    id: "forward",
    title: "Go Forward",
    ja: "次のページへ進む",
    keywords: ["進む"],
    needsTarget: true,
    run: thenLeave((ctx) => chrome.tabs.goForward(ctx.target.id)),
  },
  {
    id: "duplicate",
    title: "Duplicate Tab",
    ja: "タブを複製",
    keywords: ["copy tab", "複製"],
    needsTarget: true,
    run: async (ctx) => {
      const tab = present(await chrome.tabs.duplicate(ctx.target.id), "複製したタブ");
      await ctx.leave(tab.id);
    },
  },
  {
    id: "pin",
    title: "Pin / Unpin Tab",
    ja: "タブの固定を切り替え",
    keywords: ["固定", "ピン留め"],
    needsTarget: true,
    run: thenLeave((ctx) => chrome.tabs.update(ctx.target.id, { pinned: !ctx.target.pinned })),
  },
  {
    id: "mute",
    title: "Mute / Unmute Tab",
    ja: "タブのミュートを切り替え",
    keywords: ["sound", "音", "消音"],
    needsTarget: true,
    run: thenLeave((ctx) => chrome.tabs.update(ctx.target.id, { muted: !ctx.target.mutedInfo?.muted })),
  },
  {
    id: "group-tab",
    title: "Group Tab",
    ja: "タブをグループに入れる",
    keywords: ["tab group", "add to group", "グループ", "タブグループ"],
    needsTarget: true,
    run: (ctx) => ctx.enterScope(groupTabScope),
  },
  {
    id: "ungroup-tab",
    title: "Ungroup Tab",
    ja: "タブをグループから外す",
    keywords: ["tab group", "remove from group", "グループ", "タブグループ", "解除"],
    needsTarget: true,
    needsGroupedTarget: true,
    run: ungroupTab,
  },
  {
    id: "group-tabs-by-domain",
    title: "Group Tabs by Domain",
    ja: "タブをドメインごとにグループにまとめる",
    keywords: ["tab group", "site", "organize", "グループ", "タブグループ", "サイト", "整理"],
    run: groupTabsByDomain,
  },
  {
    id: "sort-tabs-by-domain",
    title: "Sort Tabs by Domain",
    ja: "タブをドメイン順に並べ替える",
    keywords: ["sort", "order", "site", "organize", "並べ替え", "並び替え", "ソート", "サイト", "整理"],
    run: thenLeave(async (ctx) => {
      // ctx.windowTabs にパレットのタブは入らないので、パレットは並べ替えない。閉じるときに消える。
      const plan = planDomainSort(ctx.windowTabs);
      if (!plan) throw new Error(t("noTabsToSort"));
      await chrome.tabs.move(plan.tabIds, { index: plan.index });
    }),
  },
  {
    id: "close-tab-group",
    title: "Close Tab Group",
    ja: "今のタブグループを閉じる",
    keywords: ["tab group", "close group", "グループ", "タブグループ", "閉じる"],
    needsTarget: true,
    needsGroupedTarget: true,
    run: closeCurrentTabGroup,
  },
  {
    id: "close-tab-groups",
    title: "Close Tab Group from List",
    ja: "一覧からタブグループを閉じる",
    keywords: ["tab group", "close group", "list", "グループ", "タブグループ", "閉じる", "一覧"],
    run: (ctx) => ctx.enterScope(closeTabGroupScope(ctx.self.windowId)),
  },
  {
    id: "collapse-tab-groups",
    title: "Collapse Tab Groups",
    ja: "今のグループ以外のタブグループを折りたたむ",
    keywords: ["tab group", "collapse", "fold", "hide", "グループ", "タブグループ", "折りたたむ", "たたむ", "整理"],
    run: setTabGroupsCollapsed(true),
  },
  {
    id: "expand-tab-groups",
    title: "Expand Tab Groups",
    ja: "タブグループをすべて展開する",
    keywords: ["tab group", "expand", "unfold", "show", "グループ", "タブグループ", "展開", "広げる"],
    run: setTabGroupsCollapsed(false),
  },
  {
    id: "move-tab-left",
    title: "Move Tab Left",
    ja: "タブを左へ移動",
    keywords: ["move", "reorder", "above", "up", "移動", "並べ替え", "上"],
    needsTarget: true,
    run: moveTab("left"),
  },
  {
    id: "move-tab-right",
    title: "Move Tab Right",
    ja: "タブを右へ移動",
    keywords: ["move", "reorder", "below", "down", "移動", "並べ替え", "下"],
    needsTarget: true,
    run: moveTab("right"),
  },
  {
    id: "move-tab-to-start",
    title: "Move Tab to Start",
    ja: "タブを先頭へ移動",
    keywords: ["move", "reorder", "first", "left", "top", "移動", "並べ替え", "左端", "上端", "最初"],
    needsTarget: true,
    run: moveTab("start"),
  },
  {
    id: "move-tab-to-end",
    title: "Move Tab to End",
    ja: "タブを末尾へ移動",
    keywords: ["move", "reorder", "last", "right", "bottom", "移動", "並べ替え", "右端", "下端", "最後"],
    needsTarget: true,
    run: moveTab("end"),
  },
  {
    id: "move-to-window",
    title: "Move Tab to New Window",
    ja: "タブを新しいウィンドウへ移動",
    keywords: ["detach", "移動"],
    needsTarget: true,
    run: async (ctx) => {
      await chrome.windows.create({ tabId: ctx.target.id });
      await ctx.leave(ctx.nextTarget?.id);
    },
  },
  {
    id: "move-tab-to-other-window",
    title: "Move Tab to Another Window",
    ja: "タブを別のウィンドウへ移動",
    keywords: ["move", "send", "window", "移動", "移す", "送る", "ウィンドウ"],
    needsTarget: true,
    run: moveTabToOtherWindow,
  },
  {
    id: "copy-url",
    title: "Copy URL",
    ja: "URL をコピー",
    keywords: ["link", "コピー"],
    needsTarget: true,
    run: thenLeave((ctx) => navigator.clipboard.writeText(ctx.target.url ?? "")),
  },
  {
    id: "bookmark",
    title: "Bookmark This Page",
    ja: "このページをブックマーク",
    keywords: ["add bookmark", "保存", "追加"],
    needsTarget: true,
    run: thenLeave(async (ctx) => {
      const existing = await chrome.bookmarks.search({ url: ctx.target.url });
      if (existing.length === 0) {
        await chrome.bookmarks.create({ title: ctx.target.title, url: ctx.target.url });
      }
    }),
  },
  {
    id: "add-to-reading-list",
    title: "Add to Reading List",
    ja: "リーディングリストに追加",
    keywords: ["read later", "あとで読む", "保存", "追加"],
    needsTarget: true,
    run: thenLeave((ctx) => addToReadingList(ctx.target)),
  },
  {
    id: "mark-as-read",
    title: "Mark as Read",
    ja: "リーディングリストで既読にする",
    keywords: ["reading list", "read later", "あとで読む"],
    needsTarget: true,
    run: thenLeave((ctx) => markAsRead(ctx.target)),
  },
  {
    id: "reading-list",
    title: "Reading List",
    ja: "リーディングリスト",
    keywords: ["read later", "あとで読む"],
    run: (ctx) => ctx.enterScope(readingListScope),
  },
  {
    id: "device-tabs",
    title: "Open tabs on other devices",
    ja: "他のデバイスのタブを開く",
    keywords: ["synced tabs", "phone", "mobile", "スマホ", "同期", "他のデバイス"],
    run: (ctx) => ctx.enterScope(deviceTabsScope),
  },
  {
    id: "save-space",
    title: "Save Tabs as Space",
    ja: "タブをスペースとして保存",
    keywords: ["space", "session", "スペース", "保存"],
    run: (ctx) => ctx.enterScope(saveSpaceScope(ctx)),
  },
  {
    id: "sync-space",
    title: "Sync Space Across Windows",
    ja: "スペースをウィンドウ間で同期",
    keywords: ["space", "sync", "スペース", "同期", "シンク"],
    run: syncSpace,
  },
  {
    id: "zoom-in",
    title: "Zoom In",
    ja: "拡大",
    keywords: ["ズーム"],
    needsTarget: true,
    run: zoomBy(1.1),
  },
  {
    id: "zoom-out",
    title: "Zoom Out",
    ja: "縮小",
    keywords: ["ズーム"],
    needsTarget: true,
    run: zoomBy(1 / 1.1),
  },
  {
    id: "zoom-reset",
    title: "Reset Zoom",
    ja: "ズームをリセット",
    keywords: ["100%"],
    needsTarget: true,
    run: thenLeave((ctx) => chrome.tabs.setZoom(ctx.target.id, 0)),
  },
  {
    id: "fullscreen",
    title: "Toggle Fullscreen",
    ja: "フルスクリーンを切り替え",
    keywords: ["全画面"],
    needsTarget: true,
    run: toggleWindowState("fullscreen"),
  },
  {
    id: "maximize",
    title: "Toggle Maximize Window",
    ja: "ウィンドウの最大化を切り替え",
    keywords: ["最大化", "zoom"],
    needsTarget: true,
    run: toggleWindowState("maximized"),
  },
  {
    id: "minimize",
    title: "Minimize Window",
    ja: "ウィンドウを最小化",
    keywords: ["最小化", "hide"],
    needsTarget: true,
    // パレットのタブを閉じるとこのスクリプトも止まるので、先に最小化する。
    run: thenLeave((ctx) => chrome.windows.update(ctx.self.windowId, { state: "minimized" })),
  },
  {
    id: "move-to-next-display",
    title: "Move Window to Next Display",
    ja: "ウィンドウを次のディスプレイへ移動",
    keywords: ["monitor", "screen", "モニター", "画面", "ディスプレイ"],
    needsTarget: true,
    run: thenLeave(async (ctx) => {
      const win = await chrome.windows.get(ctx.self.windowId);
      const displays = await chrome.system.display.getInfo();
      const move = nextDisplayMove(displays, windowBounds(win));
      if (!move) throw new Error(t("noOtherDisplay"));
      // 最大化やフルスクリーンのままでは動かせないので、元の大きさに戻してから動かし、状態を戻す。
      const { state } = win;
      const restore = state === "maximized" || state === "fullscreen";
      const windowId = ctx.self.windowId;
      const bounds = windowBounds(restore ? present(await chrome.windows.update(windowId, { state: "normal" }), "ウィンドウ") : win);
      const from = displayOf(usableDisplays(displays), bounds);
      await chrome.windows.update(windowId, boundsOnDisplay(bounds, from, move.to));
      if (restore) await chrome.windows.update(windowId, { state });
    }),
  },
  chromePage("history", "History", "履歴", ["りれき"], "chrome://history", true),
  chromePage("bookmarks", "Bookmarks", "ブックマークマネージャ", [], "chrome://bookmarks", true),
  chromePage("downloads", "Downloads", "ダウンロード", ["dl"], "chrome://downloads", true),
  chromePage("settings", "Settings", "設定", ["preferences", "options"], "chrome://settings", true),
  chromePage("extensions", "Extensions", "拡張機能", ["addons"], "chrome://extensions"),
  chromePage("shortcuts", "Extension Shortcuts", "拡張機能のショートカット", ["keyboard", "keybinding"], "chrome://extensions/shortcuts"),
  chromePage("clear-data", "Clear Browsing Data", "閲覧履歴データの削除", ["cache", "cookie", "delete history"], "chrome://settings/clearBrowserData"),
  chromePage("passwords", "Passwords", "パスワードマネージャ", ["password"], "chrome://password-manager"),
  chromePage("flags", "Chrome Flags", "試験運用機能", ["experiments"], "chrome://flags"),
];
