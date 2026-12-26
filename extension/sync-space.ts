// 同じスペースを開いているウィンドウのタブを揃える（Sync コマンド）。
// 前に揃えたとき（スペースを開いたとき、新しく保存したとき、前の Sync）からの変更を各ウィンドウから集め、両方を合わせる。
// 1 つのタブは 1 つのウィンドウにしか置けないので、ほかのウィンドウには同じ URL のタブを別に開く。

import type { Context } from "./commands.ts";
import { t } from "./i18n.ts";
import { hasId, type TabWithId } from "./ids.ts";
import { isSavable, linksOf, loadSpaceWindows, sendSpaceMessage, snapshotSpace, type Space, type SpaceLink, type SpaceWindows } from "./spaces.ts";
import { NO_GROUP } from "./tab-groups.ts";
import { shownUrl } from "./tab-url.ts";

type Group = chrome.tabGroups.TabGroup;

export interface WindowState {
  windowId: number;
  // 前に揃えたときのタブ。
  links: SpaceLink[];
  // 今の、保存の対象になるタブ（isSavable）。並び順。
  tabs: TabWithId[];
}

// どのウィンドウでも同じものとして扱うタブ。
interface Entry {
  // 前に揃えたときの URL。前に揃えたあとで開いたタブは、開いている URL。
  agreed: string;
  // 前に揃えたときに、このタブがあったウィンドウ。
  had: Set<number>;
  // ウィンドウごとの、今のタブ。moved は、前に揃えたあとで別のページへ移ったか。
  tabs: Map<number, { tab: TabWithId; url: string; moved: boolean }>;
}

export interface SyncWindow {
  windowId: number;
  // 揃えたあとのタブ。並び順。id がないものは url で開く。navigate のものは url へ移す。
  tabs: { id?: number; url: string; navigate: boolean; agreed: string; group?: number }[];
  // 閉じるタブ。
  close: number[];
}

// 前に揃えたときの URL と、その URL の何番目のタブかが同じものを、同じタブとみなす。
function linkedEntries(windows: WindowState[]) {
  const entries = new Map<string, Entry>();
  for (const { windowId, links, tabs } of windows) {
    const counts = new Map<string, number>();
    for (const { id, url } of links) {
      const count = counts.get(url) ?? 0;
      counts.set(url, count + 1);
      const key = `${count} ${url}`;
      const entry = entries.get(key) ?? { agreed: url, had: new Set(), tabs: new Map() };
      entries.set(key, entry);
      entry.had.add(windowId);
      const tab = tabs.find((other) => other.id === id);
      if (tab) entry.tabs.set(windowId, { tab, url: shownUrl(tab), moved: shownUrl(tab) !== url });
    }
  }
  return [...entries.values()];
}

// 前に揃えたあとで開いたタブ。
function newEntries({ windowId, links, tabs }: WindowState): Entry[] {
  return tabs
    .filter((tab) => !links.some((link) => link.id === tab.id))
    .map((tab) => ({ agreed: shownUrl(tab), had: new Set(), tabs: new Map([[windowId, { tab, url: shownUrl(tab), moved: false }]]) }));
}

// 別々のウィンドウで同じページを開いているものは、1 つのタブにまとめる。
// 閉じてから同じページを開き直したタブも、閉じる前のタブとまとまる。
function joinSamePages(entries: Entry[]) {
  const joined: Entry[] = [];
  for (const entry of entries) {
    const urls = new Set([...entry.tabs.values()].map(({ url }) => url));
    const same = joined.find((other) => [...other.tabs.values()].some(({ url }) => urls.has(url)) && ![...other.tabs.keys()].some((id) => entry.tabs.has(id)));
    if (!same) {
      joined.push(entry);
      continue;
    }
    for (const [id, tab] of entry.tabs) same.tabs.set(id, tab);
  }
  return joined;
}

// どこかのウィンドウで閉じたタブは、ほかでも閉じる。ただし、ほかで別のページへ移っていたら、そのページを残す。
function isClosed({ had, tabs }: Entry) {
  return [...had].some((id) => !tabs.has(id)) && ![...tabs.values()].some(({ moved }) => moved);
}

// 揃える先の URL。別々のページへ移っていて 1 つに決まらなければ null（それぞれのページのまま残す）。
function targetUrl({ agreed, tabs }: Entry) {
  const moved = new Set([...tabs.values()].filter((tab) => tab.moved).map(({ url }) => url));
  if (moved.size > 1) return null;
  const [url = agreed] = moved;
  return url;
}

// 今のウィンドウの並びを先に決め、ほかのウィンドウだけにあるタブは、そのウィンドウで 1 つ前にあるタブの後ろに入れる。
// 同じところに今のウィンドウだけのタブもあれば、その後ろにする。
function orderEntries(entries: Entry[], windows: WindowState[]) {
  const ordered: Entry[] = [];
  for (const { windowId, tabs } of windows) {
    let at = 0;
    for (const tab of tabs) {
      const entry = entries.find((other) => other.tabs.get(windowId)?.tab === tab);
      if (!entry) continue;
      const index = ordered.indexOf(entry);
      if (index !== -1) {
        at = index + 1;
        continue;
      }
      while (at < ordered.length && !ordered[at].tabs.has(windowId)) at++;
      ordered.splice(at++, 0, entry);
    }
  }
  return ordered;
}

// windows の先頭が今のウィンドウ。グループと並び順は、今のウィンドウのものを優先する。
export function planSync(name: string, windows: WindowState[], groups: Group[]): { space: Space; windows: SyncWindow[] } {
  const all = joinSamePages([...linkedEntries(windows), ...windows.flatMap(newEntries)]);
  const entries = orderEntries(all.filter((entry) => !isClosed(entry)), windows);
  // 別のウィンドウにある、名前と色が同じグループは、同じグループとみなす。今のウィンドウのものに寄せる。
  const known = groups.filter((group) => group.windowId === windows[0].windowId);
  const merged = entries.map((entry) => {
    const url = targetUrl(entry);
    const tabs = windows.flatMap(({ windowId }) => entry.tabs.get(windowId) ?? []);
    // 保存する内容と、タブのないウィンドウで開くページ。1 つに決まらなければ、今のウィンドウのもの。
    const [first] = tabs;
    const source = tabs.find((tab) => tab.url === url) ?? first;
    const own = groups.find((group) => group.id === first.tab.groupId);
    const group = own && (known.find((other) => other.windowId !== own.windowId && other.title === own.title && other.color === own.color) ?? own);
    if (group && !known.includes(group)) known.push(group);
    return { entry, url, source, group };
  });
  // グループのタブは続けて並べる必要があるので、間に入ったタブはグループの後ろへ送る。
  const items = merged.filter(({ group }, i) => !group || merged.findIndex((other) => other.group === group) === i).flatMap((item) => (item.group ? merged.filter((other) => other.group === item.group) : [item]));
  const space = snapshotSpace(
    name,
    items.map(({ source, group }, index) => ({ ...source.tab, index, groupId: group?.id ?? NO_GROUP })),
    known,
  );
  const kept = new Set(entries.flatMap((entry) => [...entry.tabs.values()].map(({ tab }) => tab.id)));
  return {
    space,
    windows: windows.map(({ windowId, tabs }) => ({
      windowId,
      tabs: items.map(({ entry, url, source }, index) => {
        const current = entry.tabs.get(windowId);
        return {
          id: current?.tab.id,
          url: url ?? current?.url ?? source.url,
          navigate: current !== undefined && url !== null && current.url !== url,
          // 別々のページへ移っているタブは、次も片方だけを上書きしないよう、前に揃えた URL を残す。
          agreed: url ?? entry.agreed,
          group: space.tabs[index].group,
        };
      }),
      close: tabs.map((tab) => tab.id).filter((id) => !kept.has(id)),
    })),
  };
}

// ids を desired の順に並べる移動。先頭から 1 つずつ決めるので、前から順に実行する。desired にないタブは動かさない。
export function planMoves(ids: number[], desired: number[]) {
  const current = [...ids];
  const moves: { id: number; index: number }[] = [];
  for (const [i, id] of desired.entries()) {
    const index = current.findIndex((other) => desired.indexOf(other) >= i);
    if (current[index] === id) continue;
    current.splice(current.indexOf(id), 1);
    current.splice(index, 0, id);
    moves.push({ id, index });
  }
  return moves;
}

// 今のグループのうち、揃えたあとも使うもの。揃えたあとのグループの番号から、今のグループの ID を引く。
export function reusableGroups(tabs: { groupId: number; group?: number }[]) {
  const reused = new Map<number, number>();
  for (const { groupId, group } of tabs) {
    if (groupId === NO_GROUP || group === undefined || reused.has(group) || [...reused.values()].includes(groupId)) continue;
    reused.set(group, groupId);
  }
  return reused;
}

async function moveInto(windowId: number, desired: number[]) {
  const tabs = (await chrome.tabs.query({ windowId })).filter(hasId).sort((a, b) => a.index - b.index);
  for (const { id, index } of planMoves(tabs.map((tab) => tab.id), desired)) await chrome.tabs.move(id, { index });
}

// ウィンドウのタブの並びとグループを揃える。
async function arrange(windowId: number, desired: { id: number; group?: number }[], groups: Space["groups"]) {
  const groupIds = async () => {
    const tabs = await chrome.tabs.query({});
    return desired.map(({ id, group }) => ({ id, group, groupId: tabs.find((tab) => tab.id === id)?.groupId ?? NO_GROUP }));
  };
  const before = await groupIds();
  const reused = reusableGroups(before);
  const wrong = before.filter(({ groupId, group }) => groupId !== NO_GROUP && (group === undefined || reused.get(group) !== groupId)).map(({ id }) => id);
  const [firstWrong, ...restWrong] = wrong;
  if (firstWrong !== undefined) await chrome.tabs.ungroup([firstWrong, ...restWrong]);
  const order = desired.map(({ id }) => id);
  await moveInto(windowId, order);
  const moved = await groupIds();
  for (const [index, { title, color, collapsed }] of groups.entries()) {
    const members = moved.filter(({ group }) => group === index);
    const groupId = reused.get(index);
    const [first, ...rest] = members.filter((tab) => tab.groupId !== groupId).map(({ id }) => id);
    if (groupId === undefined) {
      if (first === undefined) continue;
      const created = await chrome.tabs.group({ tabIds: [first, ...rest], createProperties: { windowId } });
      await chrome.tabGroups.update(created, { title, color, collapsed });
      continue;
    }
    if (first !== undefined) await chrome.tabs.group({ tabIds: [first, ...rest], groupId });
    // 折りたたみはウィンドウごとの見え方なので、すでにあるグループでは変えない。
    await chrome.tabGroups.update(groupId, { title, color });
  }
  // グループに入れるとグループの端へ動くので、並びをもう一度揃える。
  await moveInto(windowId, order);
}

// 今のウィンドウで開いているスペースを、それを開いているすべてのウィンドウで揃え、揃えた内容をスペースに保存する。
export async function syncSpace(ctx: Context) {
  const [records, allTabs, groups] = await Promise.all([loadSpaceWindows(), chrome.tabs.query({}), chrome.tabGroups.query({})]);
  const selfWindowId = ctx.self.windowId;
  const self = records[String(selfWindowId)];
  if (!self) throw new Error(t("spaceNotOpen"));
  const tabs = allTabs.filter(hasId).filter((tab) => isSavable(tab) && !ctx.isPalette(tab));
  const openWindowIds = new Set(allTabs.map((tab) => tab.windowId));
  const others = Object.keys(records)
    .map(Number)
    .filter((id) => id !== selfWindowId && openWindowIds.has(id) && records[String(id)].name === self.name);
  const states = [selfWindowId, ...others].map((windowId) => ({
    windowId,
    links: records[String(windowId)].tabs,
    tabs: tabs.filter((tab) => tab.windowId === windowId).sort((a, b) => a.index - b.index),
  }));
  const plan = planSync(self.name, states, groups);
  if (plan.space.tabs.length === 0) throw new Error(t("spaceNoTabs"));

  const windows: SpaceWindows = {};
  for (const { windowId, tabs: desired, close } of plan.windows) {
    const opened: { id: number; url: string; group?: number }[] = [];
    for (const { id, url, navigate, agreed, group } of desired) {
      const tabId = id ?? (await chrome.tabs.create({ windowId, url, active: false })).id;
      if (tabId === undefined) continue;
      opened.push({ id: tabId, url: agreed, group });
      // 重ねたページのタブ（ctx.self）を移すとパレットも消えるので、最後に移す。閉じるときも同じ。
      if (navigate && id !== ctx.self.id) await chrome.tabs.update(tabId, { url });
    }
    const closing = close.filter((id) => id !== ctx.self.id);
    if (closing.length > 0) await chrome.tabs.remove(closing);
    await arrange(windowId, opened, plan.space.groups);
    windows[String(windowId)] = { name: self.name, tabs: linksOf(opened) };
  }
  await sendSpaceMessage({ type: "sync-space", space: plan.space, windows });

  const [own] = plan.windows;
  const host = own.tabs.find((tab) => tab.id === ctx.self.id);
  if (own.close.includes(ctx.self.id)) await chrome.tabs.remove(ctx.self.id);
  else if (host?.navigate) await chrome.tabs.update(ctx.self.id, { url: host.url });
  // 戻る先のタブを閉じていたら、Chrome が選ぶタブに任せる。
  else await ctx.leave(ctx.target && own.close.includes(ctx.target.id) ? null : undefined);
}
