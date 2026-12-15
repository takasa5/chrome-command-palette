// タブグループの操作。名前や色を付けるのに tabGroups 権限を使う。

import { t } from "./i18n.ts";
import type { Context } from "./commands.ts";
import { normalize, scoreFields, type Item, type Scope } from "./search.ts";
import { destinationUrl } from "./tab-url.ts";
import { hasId, type TabWithId } from "./ids.ts";

// chrome.tabGroups.TAB_GROUP_ID_NONE と同じ値。テストでも使えるよう、ここに持つ。
export const NO_GROUP = -1;

// コマンドを出すかの判定と、実行するときの確認で同じものを使う。
export function isGrouped(tab: Pick<chrome.tabs.Tab, "groupId">) {
  return tab.groupId !== undefined && tab.groupId !== NO_GROUP;
}

// グループ名にするドメイン。http と https のページだけを対象にし、先頭の www. は外す。
export function groupDomain(url: string | null | undefined) {
  if (!url || !URL.canParse(url)) return null;
  const { protocol, hostname } = new URL(url);
  if (!/^https?:$/.test(protocol) || !hostname) return null;
  return hostname.replace(/^www\./, "");
}

// 同じウィンドウのタブをドメインごとに振り分ける。
// 固定したタブと、すでにグループに入っているタブは動かさない。
// 同じ名前のグループがあればそこへ入れ、なければ 2 つ以上あるドメインだけで新しいグループを作る。
// 返す順は、ドメインのタブが最初に出てくる順。
interface DomainGroupPlan {
  title: string;
  // chrome.tabs.group は空の配列を受け付けない。
  tabIds: [number, ...number[]];
  groupId?: number;
}

export function planDomainGroups(tabs: TabWithId[], groups: chrome.tabGroups.TabGroup[] = []) {
  const byDomain = new Map<string, [number, ...number[]]>();
  for (const tab of [...tabs].sort((a, b) => a.index - b.index)) {
    if (tab.pinned || isGrouped(tab)) continue;
    const domain = groupDomain(destinationUrl(tab));
    if (!domain) continue;
    const tabIds = byDomain.get(domain);
    if (tabIds) tabIds.push(tab.id);
    else byDomain.set(domain, [tab.id]);
  }
  const plans: DomainGroupPlan[] = [];
  for (const [domain, tabIds] of byDomain) {
    const groupId = groups.find((group) => group.title === domain)?.id;
    if (groupId === undefined && tabIds.length < 2) continue;
    plans.push(groupId === undefined ? { title: domain, tabIds } : { title: domain, tabIds, groupId });
  }
  return plans;
}

async function groupTab(ctx: Context, title: string) {
  if (!ctx.target) throw new Error(t("noTabToGroup"));
  if (ctx.target.pinned) throw new Error(t("cannotGroupPinnedTab"));
  const groupId = await chrome.tabs.group({ tabIds: [ctx.target.id], createProperties: { windowId: ctx.target.windowId } });
  if (title) await chrome.tabGroups.update(groupId, { title });
  await ctx.leave();
}

export async function ungroupTab(ctx: Context) {
  if (!ctx.target || !isGrouped(ctx.target)) throw new Error(t("tabNotInGroup"));
  await chrome.tabs.ungroup(ctx.target.id);
  await ctx.leave();
}

// ウィンドウのグループを、タブの並びで先に出てくる順に返す。タブのないグループは出さない。
// query があれば、グループの名前とタブのタイトルで絞り込む。
interface ListedTabGroup {
  group: chrome.tabGroups.TabGroup;
  tabIds: number[];
  tabTitles: string[];
}

export function listTabGroups(query: string, groups: chrome.tabGroups.TabGroup[], tabs: TabWithId[]) {
  const sorted = [...tabs].sort((a, b) => a.index - b.index);
  const listed: ListedTabGroup[] = [];
  for (const tab of sorted) {
    if (!isGrouped(tab) || listed.some((entry) => entry.group.id === tab.groupId)) continue;
    const group = groups.find((g) => g.id === tab.groupId);
    if (!group) continue;
    const members = sorted.filter((other) => other.groupId === group.id);
    listed.push({ group, tabIds: members.map((other) => other.id), tabTitles: members.map((other) => other.title ?? "") });
  }
  if (!normalize(query)) return listed;
  return listed.filter(({ group, tabTitles }) => scoreFields(query, [{ text: group.title ?? "" }, ...tabTitles.map((text) => ({ text, weight: 0.5 }))], { fuzzy: true }) > 0);
}

// タブを閉じたあとに移るタブ。preferredId のタブが残るならそこへ、閉じるなら残るタブのうち最後に見ていたタブへ移る。
export function focusAfterClosing(tabs: chrome.tabs.Tab[], closedIds: number[], preferredId: number | null | undefined) {
  const closed = new Set<number | undefined>(closedIds);
  if (preferredId !== undefined && preferredId !== null && !closed.has(preferredId)) return preferredId;
  const rest = tabs.filter((tab) => !closed.has(tab.id)).sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0));
  return rest[0]?.id ?? null;
}

// groupId のグループに入っているタブの ID。
export function groupTabIds(tabs: TabWithId[], groupId: number) {
  return tabs.filter((tab) => tab.groupId === groupId).map((tab) => tab.id);
}

async function closeTabs(ctx: Context, tabIds: number[]) {
  const focusTabId = focusAfterClosing(ctx.windowTabs, tabIds, ctx.target?.id);
  await chrome.tabs.remove(tabIds);
  await ctx.leave(focusTabId);
}

// 今のタブが入っているグループのタブを、まとめて閉じる。
export async function closeCurrentTabGroup(ctx: Context) {
  if (!ctx.target || !isGrouped(ctx.target)) throw new Error(t("tabNotInGroup"));
  await closeTabs(ctx, groupTabIds(ctx.windowTabs, ctx.target.groupId));
}

// コマンドから入り、パレットのウィンドウのグループを選んで閉じる。
export const closeTabGroupScope = (windowId: number): Scope => ({
  keyword: "",
  get title() {
    return t("closeTabGroupTitle");
  },
  search: async (query): Promise<Item[]> => {
    const [groups, tabs] = await Promise.all([chrome.tabGroups.query({ windowId }), chrome.tabs.query({ windowId }).then((all) => all.filter(hasId))]);
    // グループがないときだけ知らせる。絞り込んで合うものがないときは、他の絞り込みと同じく何も出さない。
    if (listTabGroups("", groups, tabs).length === 0) {
      return [{ kind: "tabGroup", key: "tabGroup:none", title: t("noTabGroups"), subtitle: "", run: () => {} }];
    }
    return listTabGroups(query, groups, tabs).map(({ group, tabIds, tabTitles }) => ({
      kind: "tabGroup",
      key: `tabGroup:${group.id}`,
      title: group.title || t("unnamedTabGroup"),
      subtitle: `${t("tabGroupTabCount", String(tabIds.length))} · ${tabTitles.join(" · ")}`,
      run: (ctx) => closeTabs(ctx, groupTabIds(ctx.windowTabs, group.id)),
    }));
  },
});

// 折りたたむ（collapsed が true）か展開する（false）グループの ID。すでにその状態のグループは除く。
// 折りたたむときは、対象のタブ（target）が入っているグループを除く。見ていたタブが隠れて、別のタブへ切り替わらないようにするため。
export function groupsToSetCollapsed(groups: chrome.tabGroups.TabGroup[], target: chrome.tabs.Tab | null, collapsed: boolean) {
  const keepId = collapsed && target && isGrouped(target) ? target.groupId : null;
  return groups.filter((group) => Boolean(group.collapsed) !== collapsed && group.id !== keepId).map((group) => group.id);
}

// パレットのウィンドウのグループを、まとめて折りたたむか展開する。
export const setTabGroupsCollapsed = (collapsed: boolean) => async (ctx: Context) => {
  const groups = await chrome.tabGroups.query({ windowId: ctx.self.windowId });
  const groupIds = groupsToSetCollapsed(groups, ctx.target, collapsed);
  if (groupIds.length === 0) throw new Error(t(collapsed ? "noTabGroupsToCollapse" : "noTabGroupsToExpand"));
  for (const groupId of groupIds) await chrome.tabGroups.update(groupId, { collapsed });
  await ctx.leave();
};

export async function groupTabsByDomain(ctx: Context) {
  const groups = await chrome.tabGroups.query({ windowId: ctx.self.windowId });
  const plans = planDomainGroups(ctx.windowTabs, groups);
  if (plans.length === 0) throw new Error(t("noTabsToGroupByDomain"));
  for (const { title, tabIds, groupId } of plans) {
    if (groupId !== undefined) {
      await chrome.tabs.group({ tabIds, groupId });
    } else {
      const created = await chrome.tabs.group({ tabIds, createProperties: { windowId: ctx.self.windowId } });
      await chrome.tabGroups.update(created, { title });
    }
  }
  await ctx.leave();
}

// コマンドから入り、入力した語を新しいグループの名前にする。空のまま Enter なら名前なしで作る。
export const groupTabScope: Scope = {
  keyword: "",
  get title() {
    return t("groupTabTitle");
  },
  search: async (query): Promise<Item[]> => {
    const title = query.trim();
    return [
      {
        kind: "tabGroup",
        key: "tabGroup:new",
        title: title ? t("groupTabNamed", title) : t("groupTabUnnamed"),
        subtitle: t("groupTabHint"),
        run: (ctx) => groupTab(ctx, title),
      },
    ];
  },
};
