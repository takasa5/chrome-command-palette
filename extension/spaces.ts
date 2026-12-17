// スペース: ウィンドウのタブ（固定したタブを除く）に名前をつけて保存し、後で今のウィンドウのタブと入れ替えて開く。Arc の Space にならう。
// 保存したスペースは chrome.storage.local に、どのウィンドウでどのスペースを開いているかは chrome.storage.session に置く。
// 読んでから書く処理は background.ts にまとめる（eslint の storage-read-write）ので、ここでは書き換え方（純粋関数）とメッセージだけを持つ。

import { t } from "./i18n.ts";
import type { Context } from "./commands.ts";
import { scoreFields, type Item, type Scope, type Translate } from "./search.ts";
import { shownUrl } from "./tab-url.ts";

interface SpaceGroup {
  title: string;
  color: chrome.tabGroups.TabGroup["color"];
  collapsed: boolean;
}
// group は groups の何番目のグループに入っていたか。
interface SpaceTab {
  url: string;
  title: string;
  group?: number;
}
export interface Space {
  name: string;
  tabs: SpaceTab[];
  groups: SpaceGroup[];
}
// ウィンドウの ID（文字列）から、そのウィンドウで開いているスペースの名前。
export type SpaceWindows = Record<string, string>;

export const SPACES_KEY = "spaces";
export const SPACE_WINDOWS_KEY = "spaceWindows";

// 一覧の副題に名前を出すタブの数。
const SUBTITLE_TAB_COUNT = 3;

// 固定したタブと URL のないタブは保存しない。
function isSavable(tab: chrome.tabs.Tab) {
  return !tab.pinned && shownUrl(tab) !== "";
}

export function countSavableTabs(tabs: chrome.tabs.Tab[]) {
  return tabs.filter(isSavable).length;
}

// ウィンドウのタブから保存するスペースを作る。保存するタブ（isSavable）を、タブの並び順に入れる。
// グループは、タブの並びで先に出てくる順に groups へ入れる。
export function snapshotSpace(name: string, tabs: chrome.tabs.Tab[], groups: chrome.tabGroups.TabGroup[]): Space {
  const spaceGroups: SpaceGroup[] = [];
  const groupIndexes = new Map<number, number>();
  const spaceTabs: SpaceTab[] = [];
  for (const tab of tabs.filter(isSavable).sort((a, b) => a.index - b.index)) {
    const url = shownUrl(tab);
    // グループに入っていないタブの groupId は -1 で、それに当たるグループはない。
    const group = groups.find((g) => g.id === tab.groupId);
    if (!group) {
      spaceTabs.push({ url, title: tab.title || url });
      continue;
    }
    if (!groupIndexes.has(group.id)) {
      groupIndexes.set(group.id, spaceGroups.length);
      spaceGroups.push({ title: group.title ?? "", color: group.color, collapsed: group.collapsed });
    }
    spaceTabs.push({ url, title: tab.title || url, group: groupIndexes.get(group.id) });
  }
  return { name, tabs: spaceTabs, groups: spaceGroups };
}

// 同じ名前のスペースがあれば同じ位置で置き換え、なければ末尾に足す。
export function upsertSpace(spaces: Space[], space: Space) {
  const index = spaces.findIndex((s) => s.name === space.name);
  return index === -1 ? [...spaces, space] : spaces.with(index, space);
}

export function removeSpace(spaces: Space[], name: string) {
  return spaces.filter((space) => space.name !== name);
}

// windowId のウィンドウで name のスペースを開いていることにする。ほかのウィンドウで同じスペースを開いていた記録は消す。
export function withSpaceWindow(windows: SpaceWindows, windowId: number, name: string): SpaceWindows {
  // このウィンドウの前の記録は、あとに置く同じキーで上書きされる。
  const rest = Object.entries(windows).filter(([, open]) => open !== name);
  return Object.fromEntries([...rest, [String(windowId), name]]);
}

// スペースを消したときと、ウィンドウを閉じたときに、記録から外す。
export function forgetSpace(windows: SpaceWindows, name: string): SpaceWindows {
  return Object.fromEntries(Object.entries(windows).filter(([, open]) => open !== name));
}

export function forgetWindow(windows: SpaceWindows, windowId: number): SpaceWindows {
  return Object.fromEntries(Object.entries(windows).filter(([id]) => id !== String(windowId)));
}

// name のスペースを、今のウィンドウ（selfWindowId）以外の開いているウィンドウで開いているか。
// 閉じたウィンドウの記録が残っていても、openWindowIds にないものは数えない。
export function isOpenElsewhere(windows: SpaceWindows, name: string, selfWindowId: number, openWindowIds: number[]) {
  return openWindowIds.some((id) => id !== selfWindowId && windows[String(id)] === name);
}

// 一覧の副題。タブの数と、先頭のいくつかのタブのタイトル。
export function spaceSubtitle(space: Space, translate: Translate) {
  const titles = space.tabs.slice(0, SUBTITLE_TAB_COUNT).map((tab) => tab.title);
  const more = space.tabs.length > SUBTITLE_TAB_COUNT ? " …" : "";
  return [translate("spaceTabCount", space.tabs.length), ...(titles.length > 0 ? [titles.join(", ") + more] : [])].join(" · ");
}

// 名前で当たるスペースを、当たり方の強い順に返す。入力が空なら保存した順にすべて返す。
export function matchSpaces(query: string, spaces: Space[]) {
  if (!query.trim()) return spaces;
  return spaces
    .map((space) => ({ space, score: scoreFields(query, [{ text: space.name }], { fuzzy: true }) }))
    .filter(({ score }) => score > 0)
    // sort は安定なので、同点なら保存した順のまま。
    .sort((a, b) => b.score - a.score)
    .map(({ space }) => space);
}

function spaceItem(space: Space, translate: Translate): Item {
  return { kind: "space", key: `space:${space.name}`, title: space.name, subtitle: spaceSubtitle(space, translate), space };
}

// 候補に出すスペースの行。
export function spaceItems(query: string, spaces: Space[], translate: Translate) {
  return matchSpaces(query, spaces).map((space) => spaceItem(space, translate));
}

// 「タブをスペースとして保存」の行。入力した名前で新しく保存する行と、当たる既存のスペースに上書きする行。
// 入力と同じ名前のスペースがあれば、新しく保存する行は出さない。
export function saveSpaceRows(query: string, spaces: Space[], tabCount: number, translate: Translate) {
  const name = query.trim();
  const rows: { key: string; title: string; subtitle: string; name: string }[] = [];
  if (name && !spaces.some((space) => space.name === name)) {
    rows.push({ key: "spaceSave:new", title: translate("spaceSaveAs", name), subtitle: translate("spaceTabCount", tabCount), name });
  }
  for (const space of matchSpaces(query, spaces)) {
    rows.push({ key: `spaceSave:${space.name}`, title: translate("spaceOverwrite", space.name), subtitle: spaceSubtitle(space, translate), name: space.name });
  }
  return rows;
}

export async function loadSpaces() {
  const { [SPACES_KEY]: spaces } = (await chrome.storage.local.get(SPACES_KEY)) as { [SPACES_KEY]?: Space[] };
  return spaces ?? [];
}

async function loadSpaceWindows() {
  const { [SPACE_WINDOWS_KEY]: windows } = (await chrome.storage.session.get(SPACE_WINDOWS_KEY)) as { [SPACE_WINDOWS_KEY]?: SpaceWindows };
  return windows ?? {};
}

// 保存と削除は background.ts に頼み、順番に書き換える。書き換えに失敗したら、パレットにエラーを出す。
async function sendSpaceMessage(message: object) {
  const response = (await chrome.runtime.sendMessage(message)) as { error?: string } | undefined;
  if (response?.error) throw new Error(response.error);
}

export function deleteSpace(name: string) {
  return sendSpaceMessage({ type: "delete-space", name });
}

// 今のウィンドウのタブを name のスペースとして保存し、このウィンドウで開いていることにする。
export async function saveSpace(ctx: Context, name: string) {
  const groups = await chrome.tabGroups.query({ windowId: ctx.self.windowId });
  const space = snapshotSpace(name, ctx.windowTabs, groups);
  if (space.tabs.length === 0) throw new Error(t("spaceNoTabs"));
  await sendSpaceMessage({ type: "save-space", space, windowId: ctx.self.windowId });
  await ctx.leave();
}

// 今のウィンドウの固定していないタブを閉じ、スペースのタブを開く。固定したタブはそのまま残す。
// 同じスペースをほかのウィンドウで開いているときは、開かずにエラーにする。
export async function openSpace(ctx: Context, space: Space) {
  const [windows, openWindows] = await Promise.all([loadSpaceWindows(), chrome.windows.getAll()]);
  const openWindowIds = openWindows.flatMap((win) => (win.id === undefined ? [] : [win.id]));
  if (isOpenElsewhere(windows, space.name, ctx.self.windowId, openWindowIds)) throw new Error(t("spaceOpenElsewhere", space.name));
  const windowId = ctx.self.windowId;
  // 並び順を保つため、1 つずつ開く。
  const opened: { id: number; group?: number }[] = [];
  for (const tab of space.tabs) {
    const created = await chrome.tabs.create({ windowId, url: tab.url, active: false });
    if (created.id !== undefined) opened.push({ id: created.id, group: tab.group });
  }
  for (const [index, group] of space.groups.entries()) {
    const [first, ...rest] = opened.filter((tab) => tab.group === index).map((tab) => tab.id);
    if (first === undefined) continue;
    const groupId = await chrome.tabs.group({ tabIds: [first, ...rest], createProperties: { windowId } });
    await chrome.tabGroups.update(groupId, group);
  }
  await sendSpaceMessage({ type: "open-space", name: space.name, windowId });
  // 新しいタブへ移るとパレットは閉じる（palette.ts の closeWhenLeft）ので、先にほかのタブを閉じる。
  const closing = ctx.windowTabs.filter((tab) => !tab.pinned).map((tab) => tab.id);
  const others = closing.filter((id) => id !== ctx.self.id);
  if (others.length > 0) await chrome.tabs.remove(others);
  // 重ねたページのタブ（ctx.self）も入れ替えるときは、閉じるとパレットも消えるので、最後に閉じる。
  if (closing.includes(ctx.self.id)) await chrome.tabs.remove(ctx.self.id);
  else await ctx.leave(opened[0]?.id);
}

// 「タブをスペースとして保存」コマンドから入る。入力した文字がスペースの名前になる。
export const saveSpaceScope = (ctx: Context): Scope => ({
  keyword: "",
  get title() {
    return t("spaceSaveTitle");
  },
  search: async (query): Promise<Item[]> => {
    const spaces = await loadSpaces();
    const tabCount = countSavableTabs(ctx.windowTabs);
    const rows = saveSpaceRows(query, spaces, tabCount, t);
    if (rows.length === 0) {
      return [{ kind: "spaceSave", key: "spaceSave:empty", title: t("spaceNameHint"), subtitle: t("spaceTabCount", tabCount), run: () => {} }];
    }
    return rows.map(({ key, title, subtitle, name }) => ({ kind: "spaceSave", key, title, subtitle, run: (runCtx: Context) => saveSpace(runCtx, name) }));
  },
});
