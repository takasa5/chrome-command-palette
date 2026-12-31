import { availableCommands as filterCommands, COMMANDS, runCommand, type Context } from "./commands.ts";
import { hasId, requireId, type TabWithId } from "./ids.ts";
import { present } from "./present.ts";
import { withDefaults } from "./settings.ts";
import { shownUrl } from "./tab-url.ts";
import { t } from "./i18n.ts";
import { findFavoriteTab, getFavorites, type Favorite } from "./favorites.ts";
import { commandItem, flattenBookmarks, isSameOrigin, matchHistory, normalize, prepareQuery, rankCommands, rankFolderContents, rankResults, recentlyClosedTabs, removeResult, sameSessions, stripUrl, withGroupTitles, withHistorySearchText, withSearchText, type FlatBookmark, type Item, type ItemKind, type ItemOf, type Scope, type SearchableHistory, type SearchableTab } from "./search.ts";
import { getHighlightEnabled, highlightRow, type TextPart } from "./highlight.ts";
import { addFuzzyPages, findFuzzyPages, fuzzyCandidates, type FuzzySources } from "./fuzzy.ts";
import { loadDeviceTabs, sameDeviceTabs, type DeviceTab } from "./device-tabs.ts";
import { mergeBufferedKeys } from "./overlay.ts";
import { backgroundKeyLabel, backgroundUrl, isBackgroundOpenKey, showsBackgroundHint } from "./background-open.ts";
import { incognitoKeyLabel, incognitoUrl, isIncognitoModifier, isIncognitoOpenKey } from "./incognito-open.ts";
import { deletableKind, deleteHint, isUndoKey, restoreDetails, showsDeleteHint } from "./delete-result.ts";
import { isPaletteTab, paletteUrlOf } from "./palette-url.ts";
import { isMacPlatform, quickPickIndex, quickPickLabel, showsQuickPick } from "./quick-pick.ts";
import { getEngines, siteSearchScope } from "./site-search.ts";
import { filterSources, getSourceSettings, showsSource } from "./sources.ts";
import { oneAtATime } from "./one-at-a-time.ts";
import { syncTheme } from "./theme.ts";
import { USAGE_STORAGE_KEY, sortByUsage, usageKey, type Usage } from "./usage.ts";
import { byId, errorMessage } from "./dom.ts";
import { deleteSpace, loadSpaces, openSpace, spaceItems, type Space } from "./spaces.ts";
import { predictNext } from "./predict.ts";
import { addSimilarPages, getSimilarTabsEnabled, SIMILAR_KINDS, similarCandidates, similarPageSearch, type SimilarFound } from "./similar-tabs.ts";

const DEBOUNCE_MS = 80;
const RECENT_TAB_COUNT = 5;
const BROWSER_RESULT_LIMIT = 30;
// パレットを開いたときに読んでおく最近の履歴の件数。6 万件の履歴でも 100ms ほどで読める。
const RECENT_HISTORY_LIMIT = 5000;
const KIND_LABELS: Record<ItemKind, string> = {
  command: "kindCommand",
  favorite: "kindFavorite",
  tab: "kindTab",
  folder: "kindFolder",
  bookmark: "kindBookmark",
  closedTab: "kindClosedTab",
  history: "kindHistory",
  url: "kindUrl",
  search: "kindSearch",
  siteSearch: "kindSiteSearch",
  readingList: "kindReadingList",
  deviceTab: "kindDeviceTab",
  tabGroup: "kindTabGroup",
  window: "kindWindow",
  space: "kindSpace",
  spaceSave: "kindSpace",
};

const input = byId("query", HTMLInputElement);
const typedText = byId("typed", HTMLElement);
const predictionText = byId("prediction", HTMLElement);
const list = byId("results", HTMLElement);
const toast = byId("toast", HTMLElement);
const breadcrumb = byId("breadcrumb", HTMLElement);
// 候補の行に出す Alt+数字の書き方を、Mac とそれ以外で変える。
const mac = isMacPlatform((navigator as Navigator & { userAgentData?: { platform: string } }).userAgentData?.platform ?? navigator.platform);
// タブや履歴に残るパレットの URL。ページに重ねた iframe の中でも拡張機能の ID になるよう、location ではなく runtime.id から作る。
const paletteUrl = paletteUrlOf(chrome.runtime.id);
const params = new URLSearchParams(location.search);
// ページの上に重ねて開いたときは、新規タブではなく、そのページのタブ（hostTabId）の中の iframe で動く。
const overlayToken = params.get("overlay");
const overlay = overlayToken !== null;
let hostTabId: number | null = null;

// コマンドに渡す操作。タブの状態と合わせた ctx は、refreshTabs で作る。
const actions = {
  isPalette: (tab: chrome.tabs.Tab) => isPaletteTab(tab, paletteUrl),
  navigate,
  pageTabId,
  leave,
  openTab,
  enterScope,
};
// init の最初の refreshTabs で作る。それまでは ctx を使う処理を動かさない。
let ctx: Context;

// 重ねたときは見ているページを残し、隣に新しいタブを開く。
async function navigate(url: string) {
  if (!overlay) return chrome.tabs.update(ctx.self.id, { url });
  await chrome.tabs.create({ url, windowId: ctx.self.windowId, index: ctx.self.index + 1 });
  await closeOverlay();
}

// ページを読み込むタブ。新規タブならパレット自身、重ねたときは隣の空のタブ。
async function pageTabId() {
  if (!overlay) return ctx.self.id;
  const tab = await chrome.tabs.create({ url: "about:blank", windowId: ctx.self.windowId, index: ctx.self.index + 1 });
  return tab.id;
}

function closeOverlay(): Promise<void> {
  return chrome.tabs.sendMessage(present(hostTabId, "重ねたページのタブ"), { type: "close-palette" }, { frameId: 0 }).catch(() => {});
}

let allTabs: FuzzySources["tabs"] = [];
let results: Item[] = [];
// results を出したときの入力。絞り込みの結果を待つ間に入力が変わっても、出ている行の強調を変えないために覚える。
let resultsQuery = prepareQuery("");
let selectedKey: string | null = null;
let selectionMoved = false;
let searchSeq = 0;
let busy = false;
// 開いているフォルダの階層。query は入る前の入力で、戻るときに復元する。
let folderStack: { folder: FlatBookmark; query: string }[] = [];
let activeScope: Scope | null = null;
// 入力の続きの予測（predict.ts）と、日本語入力で変換している途中か。
let prediction = "";
let composing = false;
// キーワードを入力して Tab を押すと入れる、候補の絞り込み先。
let scopes: ReturnType<typeof siteSearchScope>[] = [];
let favorites: Favorite[] = [];
// 保存したスペース（spaces.ts）。検索で一番上に、何も入力していないときは最近のタブより上に出す。
let spaces: Space[] = [];
// 設定でオフにできるコマンドの、オンかオフか（enabledBy のキーごと）。
let commandSettings: Record<string, boolean> = {};
// 候補に出す種類の、オンかオフか（sources.ts）。
let sourceSettings: Record<string, boolean> = {};
// 入力に当たった部分に色を付ける設定（highlight.ts）。
let highlightEnabled = true;
// 意味の近いタブと履歴を出す設定と、最後に見つけたもの。
// 打鍵ごとに行が消えて出るちらつきを防ぐため、次の結果が届くまで前のものを使う。
let similarTabsEnabled = false;
let similarPages: SimilarFound = { tabs: [], history: [] };
const searchSimilarPages = similarPageSearch(() => new Worker("semantic-worker.js", { type: "module" }));
// 最後に見つけた、打ち間違いや略し打ちで当たったページの行の key。意味の近いページと同じく、次の結果が出るまで前のものを使う。
let fuzzyKeys: string[] = [];
// パレットで候補を選んだ記録。よく選ぶ候補を上に出すのに使う。
let usage: Usage = {};
const scopeIcons = new WeakMap<Scope, HTMLElement>();
// パレットで履歴から消した URL。消す前に始まった検索の結果に、消したページが戻ってこないようにする。
// 消したあとにまた訪れたページは履歴に戻るので、onVisited で外す。
const deletedUrls = new Set<string>();
// パレットでブックマークから消したもの。消した順に積み、Ctrl+Z で新しいほうから元の場所に作り直す。
// 開いているフォルダの中身は入ったときのまま使い回すので、消した ID を覚えて候補に戻さない。
const deletedBookmarks: chrome.bookmarks.BookmarkTreeNode[] = [];
const deletedBookmarkIds = new Set<string | undefined>();
// 平らにしたブックマーク。打鍵ごとに読み直して正規化し直さないよう、ブックマークが変わるまで使い回す。
let bookmarksPromise: Promise<FlatBookmark[]> | null = null;
// 履歴の検索は 1 本ずつ流し、古い入力の分は捨てる。
const searchHistory = oneAtATime();
// 最後に検索した履歴。タブの変化で同じ入力のまま出し直すときに使う。
let historyCache: { query: string; pages: SearchableHistory[] } | null = null;
// 開いたときに読んだ最近の履歴。読み終えるまでは空で、検索の結果だけを出す。
let recentHistory: SearchableHistory[] = [];
// 最後に読んだブックマークと閉じたタブ。打鍵と同時に描けるよう、読み直す間も前の値を使う。
let loadedBookmarks: FlatBookmark[] = [];
let recentlyClosed: chrome.sessions.Session[] = [];
let deviceTabs: DeviceTab[] = [];

// パレットのタブを閉じて focusTabId のタブへ戻る。
// ウィンドウ最後のタブなら、閉じるとウィンドウごと消えるので開いたままにする。
// 重ねたときはタブを閉じず、パレットだけを閉じる。
async function leave(focusTabId: number | null | undefined = ctx.target?.id) {
  if (overlay) {
    if (focusTabId && focusTabId !== hostTabId) await chrome.tabs.update(focusTabId, { active: true });
    await closeOverlay();
    return;
  }
  const tabs = await chrome.tabs.query({ windowId: ctx.self.windowId });
  if (tabs.length <= 1) {
    input.value = "";
    folderStack = [];
    activeScope = null;
    await refreshTabs();
    void update();
    return;
  }
  if (focusTabId) await chrome.tabs.update(focusTabId, { active: true });
  await chrome.tabs.remove(ctx.self.id);
}

// 新しいタブで開いたときはパレット自身のタブ。拡張機能のページなので、getCurrent は必ずタブを返す。
async function currentTab() {
  const tab = overlay ? await chrome.tabs.get(present(hostTabId, "重ねたページのタブ")) : await chrome.tabs.getCurrent();
  return requireId(present(tab, "パレットのタブ"));
}

// 重ねたときは、見ているページが操作の対象になる。
async function refreshTabs() {
  const self = await currentTab();
  // タブグループの名前でも検索できるよう、タブに名前を持たせる。
  const [tabs, groups] = await Promise.all([chrome.tabs.query({}), chrome.tabGroups.query({})]);
  // 検索に使う欄は、打鍵ごとに正規化し直さないよう、ここで正規化しておく。
  allTabs = withSearchText(withGroupTitles(tabs.filter(hasId), groups).filter((tab) => !actions.isPalette(tab)));
  const windowTabs = allTabs.filter((tab) => tab.windowId === self.windowId);
  const recent = windowTabs.filter((tab) => tab.id !== self.id).sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0));
  ctx = {
    ...actions,
    self,
    windowTabs,
    target: overlay ? self : (recent[0] ?? null),
    nextTarget: overlay ? (recent[0] ?? null) : (recent[1] ?? null),
  };
}

// 候補に出すタブ。今いるタブは選んでも意味がないので出さない。
function otherTabs() {
  return allTabs.filter((tab) => tab.id !== ctx.self.id);
}

// 設定画面で編集されたときに追いつけるよう、サイト内検索と一緒に読み直す。
async function refreshScopes() {
  const settingKeys = COMMANDS.flatMap((command) => command.enabledBy ?? []);
  [scopes, favorites, commandSettings, sourceSettings, spaces, similarTabsEnabled, highlightEnabled] = await Promise.all([
    getEngines().then((engines) => engines.map((engine) => siteSearchScope(engine, t))),
    getFavorites(),
    chrome.storage.sync.get(settingKeys).then((stored) => withDefaults(stored, Object.fromEntries(settingKeys.map((key) => [key, true])))),
    getSourceSettings(),
    loadSpaces(),
    getSimilarTabsEnabled(),
    getHighlightEnabled(),
  ]);
  // キーワードを打ち終える前に読み込んでおき、ヒントと同時に出せるようにする。
  scopes.forEach((scope) => scopeIcon(scope, scope.findVisitedPage));
}

async function refreshUsage() {
  const { [USAGE_STORAGE_KEY]: stored } = (await chrome.storage.local.get(USAGE_STORAGE_KEY)) as { [USAGE_STORAGE_KEY]?: Usage };
  usage = stored ?? {};
}

// 記録の書き換えは background.ts にまとめ、別のパレットや履歴の削除と書き込みがぶつからないようにする。
async function rememberUsage(item: Item) {
  const key = usageKey(item);
  if (!key) return;
  try {
    usage = (await chrome.runtime.sendMessage({ type: "record-usage", key })) ?? usage;
  } catch {
    // 記録できなくても、選んだ候補は開く。
  }
}

function availableCommands() {
  return filterCommands(COMMANDS, { target: ctx.target, settings: commandSettings });
}

// 何も入力せずに Tab を押すと入る。キーワードがないので scopes には入れない。
const commandScope: Scope = {
  keyword: "",
  title: t("commandScopeTitle"),
  search: async (query) => rankCommands(query, availableCommands(), { t, usage }),
};

function emptyQueryResults(): Item[] {
  const { tabs, commands } = filterSources({ tabs: otherTabs(), commands: availableCommands() }, sourceSettings);
  const recent = tabs.sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0)).slice(0, RECENT_TAB_COUNT);
  return [
    ...sortByUsage(spaceItems("", spaces, t), usage, Date.now()),
    ...recent.map((tab): Item => ({ kind: "tab", key: `tab:${tab.id}`, title: tab.title || tab.url || "", subtitle: stripUrl(tab.url), url: tab.url, tab })),
    ...sortByUsage(
      commands.filter((command) => command.featured).map((command) => commandItem(command, t)),
      usage,
      Date.now(),
    ),
  ];
}

function faviconUrl(pageUrl: string) {
  const url = new URL(chrome.runtime.getURL("/_favicon/"));
  url.searchParams.set("pageUrl", pageUrl);
  url.searchParams.set("size", "32");
  return url.toString();
}

function renderFavicon(pageUrl: string) {
  const img = document.createElement("img");
  img.className = "icon";
  img.alt = "";
  img.src = faviconUrl(pageUrl);
  return img;
}

const KIND_ICONS: Partial<Record<ItemKind, string>> = { command: "⌘", folder: "📁", url: "↗", search: "⌕", siteSearch: "⌕", readingList: "📖", deviceTab: "📱", tabGroup: "▣", window: "▢", space: "◫", spaceSave: "◫" };

function renderIcon(item: Item) {
  if (item.url && item.kind !== "url" && item.kind !== "siteSearch") return renderFavicon(item.url);
  const span = document.createElement("span");
  span.className = "icon";
  span.textContent = KIND_ICONS[item.kind] ?? null;
  return span;
}

function isOtherWindowTab(item: Item): item is ItemOf<"tab"> {
  return item.kind === "tab" && item.tab.windowId !== ctx.self.windowId;
}

function kindLabel(item: Item) {
  if (item.kind === "history" && item.similar) return t("kindSimilarHistory");
  if (!isOtherWindowTab(item)) return t(item.similar ? "kindSimilarTab" : KIND_LABELS[item.kind]);
  if (item.key !== selectedKey) return t(item.similar ? "kindSimilarTab" : "kindOtherWindowTab");
  return t("otherWindowHint", t(item.tab.pinned ? "otherWindowOpenHere" : "otherWindowMoveHere"));
}

// 行は key ごとに要素を覚えて使い回す。描き直すたびに作ると、favicon の読み込み直しでちらつき、矢印キーでも全部作り直すことになる。
// row.item は描いたときの候補で、クリックは row.item を見るので、古い候補で実行されない。
interface Row {
  li: HTMLLIElement;
  item: Item | null;
  icon: HTMLElement | null;
  iconSource: string | null;
  title: HTMLElement;
  subtitle: HTMLElement;
  kind: HTMLElement;
  shortcut: HTMLElement;
  deleteKey: HTMLElement;
}

let rowsByKey = new Map<string, Row>();
// いま並んでいるすべての行。同じ key の行も含む（rowsByKey は key ごとに 1 つだけ）。
let renderedRows: Row[] = [];

function createRow(): Row {
  const li = document.createElement("li");
  li.role = "option";
  const text = document.createElement("span");
  text.className = "text";
  const title = document.createElement("span");
  title.className = "title";
  const subtitle = document.createElement("span");
  subtitle.className = "subtitle";
  text.append(title, subtitle);
  const kind = document.createElement("span");
  kind.className = "kind";
  const shortcut = document.createElement("kbd");
  shortcut.className = "shortcut";
  // 読み上げでは li の aria-keyshortcuts で伝えるので、文字としては読ませない。
  shortcut.ariaHidden = "true";
  // 消せる（タブは閉じられる）候補を選んでいる行に、Shift を押している間だけ種類のラベルの右に出す。文言は updateRow で候補に合わせる。
  const deleteKey = document.createElement("kbd");
  deleteKey.className = "delete-key";
  deleteKey.ariaHidden = "true";
  // バックグラウンドで開ける候補を選んでいる行に、Cmd（Mac 以外は Ctrl）を押している間だけ種類のラベルの右に出す。
  const backgroundKey = document.createElement("kbd");
  backgroundKey.className = "background-key";
  backgroundKey.ariaHidden = "true";
  backgroundKey.textContent = t("backgroundHint", backgroundKeyLabel(mac));
  // シークレットウィンドウで開ける候補を選んでいる行に、Cmd+Shift（Mac 以外は Ctrl+Shift）を押している間だけ種類のラベルの右に出す。
  const incognitoKey = document.createElement("kbd");
  incognitoKey.className = "incognito-key";
  incognitoKey.ariaHidden = "true";
  incognitoKey.textContent = t("incognitoHint", incognitoKeyLabel(mac));
  li.append(text, kind, shortcut, deleteKey, backgroundKey, incognitoKey);

  const row: Row = { li, item: null, icon: null, iconSource: null, title, subtitle, kind, shortcut, deleteKey };
  li.addEventListener("click", (event) => {
    if (isIncognitoModifier(event, mac)) void openInIncognito(row.item);
    else void execute(row.item, { moveHere: event.shiftKey });
  });
  return row;
}

function setText(element: HTMLElement, value: string) {
  if (element.textContent !== value) element.textContent = value;
}

// 入力に当たった部分を mark で包んで書く。打鍵ごとに作り直さないよう、文字も当たった部分も同じならそのままにする。
function setParts(element: HTMLElement, parts: TextPart[]) {
  const nodes = [...element.childNodes];
  const same = nodes.length === parts.length && parts.every(({ text, hit }, i) => nodes[i].textContent === text && nodes[i] instanceof HTMLElement === hit);
  if (same) return;
  element.replaceChildren(
    ...parts.map(({ text, hit }) => {
      if (!hit) return text;
      const mark = document.createElement("mark");
      mark.textContent = text;
      return mark;
    }),
  );
}

// 変わった部分だけを書き換える。文言、種類のラベル、選択の印、favicon の元（URL か種類）が変わったときだけ作り直す。
// index は上から何番目か。Alt+数字で実行できる行に、押すキーを出す。
function updateRow(row: Row, item: Item, index: number) {
  row.item = item;
  row.li.dataset.key = item.key;
  row.li.setAttribute("aria-selected", String(item.key === selectedKey));
  const { title, subtitle } = highlightRow(item, resultsQuery, highlightEnabled);
  setParts(row.title, title);
  setParts(row.subtitle, subtitle);
  setText(row.kind, kindLabel(item));
  const shortcut = quickPickLabel(index, mac);
  setText(row.shortcut, shortcut);
  row.li.classList.toggle("quick-pickable", shortcut !== "");
  const deleteKind = deletableKind(item);
  const deletable = deleteKind !== null;
  row.li.classList.toggle("deletable", deletable);
  if (deleteKind) setText(row.deleteKey, deleteHint(deleteKind, mac, t));
  const openable = backgroundUrlOf(item) !== null;
  row.li.classList.toggle("background-openable", openable);
  const incognito = incognitoUrl(item) !== null;
  row.li.classList.toggle("incognito-openable", incognito);
  const keyshortcuts = [
    shortcut && `Alt+${index + 1}`,
    deletable && "Shift+Delete",
    openable && (mac ? "Meta+Enter" : "Control+Enter"),
    incognito && (mac ? "Meta+Shift+Enter" : "Control+Shift+Enter"),
  ]
    .filter(Boolean)
    .join(" ");
  if (keyshortcuts) row.li.setAttribute("aria-keyshortcuts", keyshortcuts);
  else row.li.removeAttribute("aria-keyshortcuts");

  const iconSource = item.url && item.kind !== "url" && item.kind !== "siteSearch" ? `favicon:${item.url}` : `kind:${item.kind}`;
  if (iconSource !== row.iconSource) {
    const icon = renderIcon(item);
    if (row.icon) row.icon.replaceWith(icon);
    else row.li.prepend(icon);
    row.icon = icon;
    row.iconSource = iconSource;
  }
}

// 足元にメッセージを出す。notice は失敗ではない知らせで、エラーの色にしない。
function showToast(text: string, { notice = false } = {}) {
  toast.textContent = text;
  toast.classList.toggle("notice", notice);
}

function scrollToSelected() {
  list.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
}

function render() {
  results = results.filter((item) => !(item.kind === "bookmark" && deletedBookmarkIds.has(item.bookmarkId)));
  // 矢印キーで選んだ行だけを維持し、それ以外は常に最上位の候補を選ぶ。
  if (!selectionMoved || !results.some((item) => item.key === selectedKey)) selectedKey = results[0]?.key ?? null;
  const next = new Map<string, Row>();
  renderedRows = results.map((item, index) => {
    // 同じ key が 2 回出ても、要素を 2 つに分けて両方を描く。
    const row = (!next.has(item.key) && rowsByKey.get(item.key)) || createRow();
    updateRow(row, item, index);
    if (!next.has(item.key)) next.set(item.key, row);
    return row;
  });
  rowsByKey = next;
  list.replaceChildren(...renderedRows.map((row) => row.li));
  scrollToSelected();
}

// 矢印キーで選択が動いたときは、並びも候補も変わらないので、選択の印と種類のラベルだけを書き換える。
function renderSelection() {
  renderedRows.forEach((row, index) => {
    if (row.item) updateRow(row, row.item, index);
  });
  scrollToSelected();
}

// 文字の位置がずれないように枠を先に作り、同じ要素を使い回して読み込み直しのちらつきも防ぐ。
function scopeIcon(scope: Scope, findVisitedPage: () => Promise<string | null>) {
  const cached = scopeIcons.get(scope);
  if (cached) return cached;
  const slot = document.createElement("span");
  slot.className = "icon";
  scopeIcons.set(scope, slot);
  void findVisitedPage().then((pageUrl) => slot.replaceChildren(pageUrl ? renderFavicon(pageUrl) : "⌕"));
  return slot;
}

function renderBreadcrumb() {
  const scope = activeScope ?? scopeForInput();
  const text = activeScope?.title ?? scope?.hint ?? folderStack.map(({ folder }) => folder.title).join(" / ");
  const findVisitedPage = scope?.findVisitedPage;
  breadcrumb.replaceChildren(...(scope && findVisitedPage ? [scopeIcon(scope, findVisitedPage)] : []), text);
  breadcrumb.hidden = !text;
}

function selectedItem() {
  return results.find((item) => item.key === selectedKey);
}

function moveSelection(delta: number) {
  if (results.length === 0) return;
  const index = results.findIndex((item) => item.key === selectedKey);
  selectedKey = results[(index + delta + results.length) % results.length].key;
  selectionMoved = true;
  renderSelection();
}

// keepSelection は、入力ではなくタブの変化で出し直すとき。矢印キーで選んだ行とメッセージを残す。
async function update({ keepSelection = false } = {}) {
  const query = input.value;
  const seq = ++searchSeq;
  if (!keepSelection) {
    showToast("");
    selectionMoved = false;
  }
  renderBreadcrumb();
  updatePrediction();
  if (activeScope) {
    const scoped = await activeScope.search(query);
    if (seq !== searchSeq) return;
    results = scoped;
    resultsQuery = prepareQuery(query);
    render();
    return;
  }
  resultsQuery = prepareQuery(query);
  const openFolder = folderStack.at(-1);
  if (openFolder) {
    results = rankFolderContents(query, openFolder.folder, { t, usage });
    render();
    return;
  }
  if (!query.trim()) {
    fuzzyKeys = [];
    similarPages = { tabs: [], history: [] };
    results = emptyQueryResults();
    render();
    return;
  }
  // 手元にある候補（コマンド、タブ、読んでおいたブックマークと閉じたタブ、最近の履歴）は打鍵と同時に描く。
  // 打鍵ごとにブックマークや履歴の行がいったん消えて、すぐ戻るちらつきを防ぐ。Enter を素早く押しても待たされない。
  // 同じ入力の検索結果が手元にあれば、それも入れる。タブの変化で出し直すときに、選んだ履歴の行が消えないようにする。
  const cached = cachedHistory(query);
  const shown = { bookmarks: loadedBookmarks, sessions: recentlyClosed, deviceTabs };
  results = rankLocal(query, cached);
  render();

  await new Promise((resolve) => setTimeout(resolve, DEBOUNCE_MS));
  if (seq !== searchSeq) return;
  // 設定で出さない種類は、読み出しもしない。
  const [bookmarks, sessions, devices] = await Promise.all([
    showsSource(sourceSettings, "bookmarks") ? loadBookmarks() : loadedBookmarks,
    showsSource(sourceSettings, "closedTabs") ? chrome.sessions.getRecentlyClosed() : recentlyClosed,
    showsSource(sourceSettings, "deviceTabs") ? loadDeviceTabs().catch(() => deviceTabs) : deviceTabs,
  ]);
  if (seq !== searchSeq) return;
  // 読み直して変わったときだけ描き直す。
  if (bookmarks !== shown.bookmarks || !sameSessions(sessions, shown.sessions) || !sameDeviceTabs(devices, shown.deviceTabs)) {
    loadedBookmarks = bookmarks;
    recentlyClosed = sessions;
    deviceTabs = devices;
    results = rankLocal(query, cached);
    render();
  }
  if (showsSource(sourceSettings, "history") && !(await updateHistory(query, seq))) return;
  if (!(await updateFuzzyPages(query, seq))) return;
  await updateSimilarPages(query, seq);
}

function cachedHistory(query: string) {
  return historyCache?.query === query ? historyCache.pages : [];
}

// 履歴を検索して候補を出し直す。待つ間に入力が変わっていたら、何もせずに false を返す。
async function updateHistory(query: string, seq: number) {
  const history = await searchHistory(
    () => chrome.history.search({ text: query.trim(), startTime: 0, maxResults: BROWSER_RESULT_LIMIT }),
    () => seq === searchSeq,
  );
  if (history === null || seq !== searchSeq) return false;
  historyCache = { query, pages: withHistorySearchText(history) };
  results = rankLocal(query, history);
  render();
  return true;
}

// 打ち間違いや略し打ち、意味の近さで探すページ。設定で出さない種類は含めない。
function fuzzySources(): FuzzySources {
  return {
    tabs: showsSource(sourceSettings, "tabs") ? otherTabs() : [],
    bookmarks: showsSource(sourceSettings, "bookmarks") ? loadedBookmarks : [],
    history: showsSource(sourceSettings, "history") ? visibleHistory(recentHistory) : [],
  };
}

// 打ち間違いや略し打ちは全部のページと比べるので、直接当たった候補を描いたあとに、それが少ないときだけ探して下に足す。
// 探す間に入力が変わっていたら、何もせずに false を返す。
async function updateFuzzyPages(query: string, seq: number) {
  const found = await findFuzzyPages(
    normalize(query),
    fuzzyCandidates(results, fuzzySources()),
    () => seq === searchSeq,
    () => new Promise((resolve) => setTimeout(resolve)),
  );
  if (found === null || seq !== searchSeq) return false;
  if (found.join() === fuzzyKeys.join()) return true;
  fuzzyKeys = found;
  results = rankLocal(query, cachedHistory(query));
  render();
  return true;
}

// ほかの候補が出そろってから、少なければ意味の近いページを探して下に足す。
// 履歴はタブより件数が多く、最初は時間がかかるので、タブを先に出す。
async function updateSimilarPages(query: string, seq: number) {
  if (!similarTabsEnabled) return;
  const candidates = similarCandidates(results, fuzzySources());
  for (const kind of SIMILAR_KINDS) {
    const found = await searchSimilarPages(kind, query, candidates[kind]);
    if (seq !== searchSeq) return;
    if (JSON.stringify(found) === JSON.stringify(similarPages[kind])) continue;
    similarPages = { ...similarPages, [kind]: found };
    results = rankLocal(query, cachedHistory(query));
    render();
  }
}

// 手元にある候補で並べる。history は chrome.history.search の結果で、絞り込まずにそのまま足す。
// 最近の履歴と、前の入力の検索結果は、手元で絞り込んで足す。打ち足したときに、前の入力で出た古いページが消えないようにする。
// 先に出した行は、検索の結果が届いても消さない（同じページは rankResults が 1 つにまとめる）。
function rankLocal(query: string, history: chrome.history.HistoryItem[] = []) {
  const sources = filterSources({ t, commands: availableCommands(), favorites, tabs: otherTabs(), usage }, sourceSettings);
  const showsHistory = showsSource(sourceSettings, "history");
  const known = showsHistory ? matchHistory(query, [...(historyCache?.pages ?? []), ...recentHistory], BROWSER_RESULT_LIMIT) : [];
  const ranked = rankResults(query, {
    ...sources,
    bookmarks: showsSource(sourceSettings, "bookmarks") ? loadedBookmarks : [],
    // パレット自身も「閉じたタブ」に記録される。新しいタブで開いても redirect.ts で移るので、拡張機能の URL で記録される。
    closedTabs: showsSource(sourceSettings, "closedTabs") ? recentlyClosedTabs(recentlyClosed, ctx.isPalette) : [],
    deviceTabs: showsSource(sourceSettings, "deviceTabs") ? deviceTabs : [],
    history: showsHistory ? visibleHistory([...known, ...history]) : [],
    spaces: spaceItems(query, spaces, t),
  });
  const added = addFuzzyPages(ranked, fuzzySources(), fuzzyKeys);
  return similarTabsEnabled ? addSimilarPages(added, fuzzySources(), similarPages) : added;
}

// 読めなかったときは、検索の結果だけを出す。
async function loadRecentHistory() {
  const pages = await chrome.history.search({ text: "", startTime: 0, maxResults: RECENT_HISTORY_LIMIT }).catch(() => []);
  recentHistory = withHistorySearchText(pages);
}

function visibleHistory<T extends chrome.history.HistoryItem>(history: T[]) {
  return history.filter((page) => page.url !== undefined && !page.url.startsWith(paletteUrl) && !deletedUrls.has(page.url));
}

// 入力の続きを予測し直す。フォルダと絞り込みの中では予測しない。Tab でサイト内検索に入れる入力では、Tab の働きが 2 つにならないよう出さない。
function updatePrediction() {
  if (activeScope || folderStack.length > 0 || scopeForInput()) prediction = "";
  else {
    const { bookmarks, history } = fuzzySources();
    prediction = predictNext(input.value, {
      favorites,
      spaces,
      ...filterSources({ tabs: otherTabs(), commands: availableCommands(), deviceTabs }, sourceSettings),
      bookmarks,
      history,
    });
  }
  renderPrediction();
}

// 予測は入力の末尾に続けて見せるので、変換の途中、カーソルが末尾にないとき、入力が欄からはみ出しているときは隠す。
function renderPrediction() {
  const atEnd = input.selectionStart === input.value.length;
  const shown = prediction !== "" && !composing && atEnd && input.scrollWidth <= input.clientWidth;
  setText(typedText, input.value);
  setText(predictionText, shown ? prediction : "");
}

// 見えている予測を入力に足す。
function acceptPrediction() {
  input.value += predictionText.textContent;
  void update();
}

function scopeForInput(): Scope | null {
  if (activeScope || folderStack.length > 0) return null;
  return scopes.find((scope) => scope.keyword === normalize(input.value)) ?? null;
}

function scopeForTab(): Scope | null {
  if (activeScope || folderStack.length > 0) return null;
  return input.value.trim() ? scopeForInput() : commandScope;
}

function enterScope(scope: Scope) {
  activeScope = scope;
  input.value = "";
  void update();
}

function exitScope() {
  if (!activeScope) return;
  input.value = activeScope.keyword;
  activeScope = null;
  void update();
}

function enterFolder(folder: FlatBookmark) {
  folderStack.push({ folder, query: input.value });
  input.value = "";
  void update();
}

function exitFolder() {
  const left = folderStack.pop();
  if (!left) return;
  input.value = left.query;
  void update();
}

async function openTab(tab: TabWithId) {
  await chrome.tabs.update(tab.id, { active: true });
  // leave で元のタブへ戻るとパレットが閉じるので、別ウィンドウへのフォーカスは先に済ませる。
  if (tab.windowId !== ctx.self.windowId) await chrome.windows.update(tab.windowId, { focused: true });
  await leave(tab.windowId === ctx.self.windowId ? tab.id : ctx.target?.id);
}

// パレットの位置へ移すので、パレットを閉じた後もその位置に残る。
// ピンのタブは移動せず、このウィンドウで開く。同じオリジンのピンがあれば増やさず、そこで開く。
// 元のピンはオリジンのトップへ戻し、同じ動画が 2 つのウィンドウで再生されないようにする。
async function showInPinHere(tab: chrome.tabs.Tab & { url: string }) {
  const pins = ctx.windowTabs.filter((other) => other.pinned && other.url !== undefined && isSameOrigin(other.url, tab.url));
  const samePage = pins.find((pin) => pin.url === tab.url);
  if (samePage) return samePage;
  if (pins.length > 0) return chrome.tabs.update(pins[0].id, { url: tab.url });
  return chrome.tabs.create({ url: tab.url, windowId: ctx.self.windowId, pinned: true, active: false });
}

async function openPinnedHere(tab: TabWithId, url: string) {
  const here = present(await showInPinHere({ ...tab, url }), "ピンのタブ");
  const { origin } = new URL(url);
  if (origin !== "null") await chrome.tabs.update(tab.id, { url: origin });
  await leave(here.id);
}

async function moveTabHere(tab: TabWithId) {
  const url = shownUrl(tab);
  if (tab.pinned && url) return openPinnedHere(tab, url);
  // 新規タブならパレットの位置、重ねたときは見ているページの隣へ移す。
  await chrome.tabs.move(tab.id, { windowId: ctx.self.windowId, index: ctx.self.index + (overlay ? 1 : 0) });
  await leave(tab.id);
}

// 閉じたタブは元のウィンドウの位置に戻り、そのタブへ移るので、パレットは閉じるだけにする。
async function restoreClosedTab(item: ItemOf<"closedTab">) {
  await chrome.sessions.restore(item.sessionId);
  await leave(null);
}

async function search(text: string) {
  await chrome.search.query({ text, tabId: await pageTabId() });
  if (overlay) await closeOverlay();
}

function runItem(item: Item, { moveHere }: { moveHere: boolean }) {
  switch (item.kind) {
    case "command":
      // 対象のタブが要るコマンドは、対象のタブがあるときだけ候補に出る（availableCommands）。
      return runCommand(item.command, ctx);
    case "favorite": {
      const tab = findFavoriteTab(allTabs, item.favorite, ctx.self.windowId);
      return tab ? openTab(tab) : ctx.navigate(item.url);
    }
    case "tab":
      return moveHere && isOtherWindowTab(item) ? moveTabHere(item.tab) : openTab(item.tab);
    case "closedTab":
      return restoreClosedTab(item);
    case "folder":
      return enterFolder(item.folder);
    case "deviceTab":
      // 検索結果の行（rankResults）には run がなく、専用のスコープの行にだけある。
      return "run" in item ? item.run(ctx) : ctx.navigate(item.url);
    case "space":
      return openSpace(ctx, item.space);
    case "readingList":
    case "tabGroup":
    case "window":
    case "spaceSave":
      return item.run(ctx);
    case "search":
      return search(item.text);
    default:
      return ctx.navigate(item.url);
  }
}

async function execute(item: Item | null | undefined, { moveHere = false } = {}) {
  if (busy || !item) return;
  busy = true;
  try {
    await refreshTabs();
    // 候補を出し直す前に閉じられたタブは、エラーにせず候補から外す。
    if (item.kind === "tab" && !allTabs.some((tab) => tab.id === item.tab.id)) {
      await update({ keepSelection: true });
      return;
    }
    await rememberUsage(item);
    await runItem(item, { moveHere });
  } catch (error) {
    showToast(errorMessage(error));
  } finally {
    busy = false;
  }
}

// バックグラウンドで開く URL。お気に入りのサイトがもうタブで開いているなら、タブの候補と同じく開かない。
function backgroundUrlOf(item: Item) {
  if (item.kind === "favorite" && findFavoriteTab(allTabs, item.favorite, ctx.self.windowId)) return null;
  return backgroundUrl(item);
}

// 選んだ候補のページを、今のウィンドウの新しいタブにバックグラウンドで開く。パレットは閉じず、入力と選択もそのままにする。
// 開けない候補（タブやコマンドなど）では何もしない。
async function openInBackground(item: Item | undefined) {
  if (busy || !item) return;
  busy = true;
  try {
    await refreshTabs();
    const url = backgroundUrlOf(item);
    if (!url) return;
    await rememberUsage(item);
    await chrome.tabs.create({ url, windowId: ctx.self.windowId, active: false });
    showToast(t("openedInBackground"), { notice: true });
  } catch (error) {
    showToast(errorMessage(error));
  } finally {
    busy = false;
  }
}

// 選んだ候補のページをシークレットウィンドウで開き、パレットを閉じる。開けない候補（コマンドや chrome:// のページなど）では何もしない。
// シークレットウィンドウのタブは、拡張機能にシークレットでの実行を許していないと見えないので、開いたあとは追わない。
async function openInIncognito(item: Item | null | undefined) {
  const url = incognitoUrl(item);
  if (busy || !item || !url) return;
  busy = true;
  try {
    await rememberUsage(item);
    await chrome.windows.create({ url, incognito: true });
    await leave(null);
  } catch (error) {
    showToast(errorMessage(error));
  } finally {
    busy = false;
  }
}

// 候補を消す操作（action）をして、成功したら候補から外して次の行を選ぶ。パレットは閉じない。
// 失敗したときはメッセージを出し、候補は残す。消したものを覚えておく処理は、外して描き直す前に効くよう action の中で行う。
async function removeResultAfter(item: Item, action: () => Promise<unknown>) {
  try {
    await action();
  } catch (error) {
    showToast(errorMessage(error));
    return false;
  }
  ({ results, selectedKey } = removeResult(results, item.key, selectedKey));
  render();
  return true;
}

// 履歴の候補を履歴から消す。
function deleteFromHistory(item: ItemOf<"history">) {
  return removeResultAfter(item, async () => {
    await chrome.history.deleteUrl({ url: item.url });
    deletedUrls.add(item.url);
  });
}

// ブックマークの候補をブックマークから消す。
// 元の場所と中身を覚えておき、パレットを開いている間は Ctrl+Z で作り直せるようにする。
async function deleteBookmark(item: ItemOf<"bookmark">) {
  const removed = await removeResultAfter(item, async () => {
    // 候補はパレットを開いたときに読んだものなので、位置は消す直前のものを使う。
    const [node] = await chrome.bookmarks.get(item.bookmarkId);
    await chrome.bookmarks.remove(node.id);
    deletedBookmarks.push(node);
    deletedBookmarkIds.add(item.bookmarkId);
  });
  if (removed) showToast(t("bookmarkDeleted"), { notice: true });
}

// タブの候補のタブを閉じる。
// 閉じたタブは「閉じたタブを開き直す」で戻せるので、Ctrl+Z では戻さない。
function closeTabResult(item: ItemOf<"tab">) {
  return removeResultAfter(item, () => chrome.tabs.remove(item.tab.id));
}

// スペースの候補を消す。
function deleteSpaceResult(item: ItemOf<"space">) {
  return removeResultAfter(item, async () => {
    await deleteSpace(item.space.name);
    spaces = spaces.filter((space) => space.name !== item.space.name);
  });
}

// 最後に消したブックマークを元の場所に作り直す。ID は新しくなる。
async function restoreBookmark() {
  const node = deletedBookmarks.pop();
  if (!node?.parentId) return;
  try {
    const siblings = await chrome.bookmarks.getChildren(node.parentId);
    await chrome.bookmarks.create(restoreDetails(node, siblings.length));
  } catch (error) {
    showToast(errorMessage(error));
    return;
  }
  showToast(t("bookmarkRestored"), { notice: true });
  // フォルダの中ではブックマークの変化で出し直さないので、開いているフォルダを読み直して戻したものを出す。
  if (folderStack.length > 0) await refreshFolders();
}

// 開いているフォルダの中身を読み直し、候補を出し直す。外へ戻ったときも古い中身を使わないよう、階層をすべて読み直す。
async function refreshFolders() {
  // 読み直す間にフォルダを出入りしても、書き戻すのは読んだときの階層の項目だけにする。
  const entries = [...folderStack];
  try {
    const folders = await Promise.all(entries.map(async ({ folder }) => (await chrome.bookmarks.getSubTree(folder.id))[0]));
    folders.forEach((folder, index) => (entries[index].folder = { ...entries[index].folder, children: folder.children }));
  } catch {
    // フォルダごと消されていたら、そのままにする。
    return;
  }
  void update({ keepSelection: true });
}

// 消せる候補（deletableKind）のときだけ呼ぶ。
function deleteSelected(item: Item) {
  if (item.kind === "history") return deleteFromHistory(item);
  if (item.kind === "bookmark") return deleteBookmark(item);
  if (item.kind === "tab") return closeTabResult(item);
  if (item.kind === "space") return deleteSpaceResult(item);
}

// 修飾キーを押していない →。選択を伸ばす、行末へ移るなどの操作は、入力欄の既定の動きのままにする。
function isAcceptKey(event: KeyboardEvent) {
  return event.key === "ArrowRight" && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey;
}

function handleKeydown(event: KeyboardEvent) {
  // 日本語入力の確定 Enter でコマンドを実行しない。
  if (event.isComposing || event.keyCode === 229) return;
  const ctrl = event.ctrlKey && !event.metaKey;
  const quickPick = quickPickIndex(event);
  if (quickPick !== null) {
    // 候補が足りなくても、Mac の Option+数字で記号が入力欄に入らないよう、既定の動きは止める。
    event.preventDefault();
    void execute(results[quickPick], { moveHere: event.shiftKey });
    return;
  }
  if (event.key === "ArrowDown" || (ctrl && event.key === "n")) {
    event.preventDefault();
    moveSelection(1);
  } else if (event.key === "ArrowUp" || (ctrl && event.key === "p")) {
    event.preventDefault();
    moveSelection(-1);
  } else if (isIncognitoOpenKey(event, mac)) {
    event.preventDefault();
    void openInIncognito(selectedItem());
  } else if (isBackgroundOpenKey(event, mac)) {
    event.preventDefault();
    void openInBackground(selectedItem());
  } else if (event.key === "Enter") {
    event.preventDefault();
    void execute(selectedItem(), { moveHere: event.shiftKey });
  } else if (event.key === "Tab") {
    // 入るところがなくても、入力欄からフォーカスを外さない。
    event.preventDefault();
    const scope = event.shiftKey ? null : scopeForTab();
    if (scope) enterScope(scope);
    else if (!event.shiftKey && predictionText.textContent) acceptPrediction();
  } else if (isAcceptKey(event) && predictionText.textContent) {
    event.preventDefault();
    acceptPrediction();
  } else if (event.key === "Backspace" && !input.value && activeScope) {
    event.preventDefault();
    exitScope();
  } else if (event.key === "Backspace" && !input.value && folderStack.length > 0) {
    event.preventDefault();
    exitFolder();
  } else if (event.key === "Delete" && event.shiftKey && deletableKind(selectedItem())) {
    // 消せない候補では、入力欄の既定の動き（切り取りなど）のままにする。
    event.preventDefault();
    void deleteSelected(present(selectedItem(), "選んだ候補"));
  } else if (isUndoKey(event) && deletedBookmarks.length > 0) {
    // 戻すブックマークがないときは、入力欄の既定の動き（入力の取り消し）のままにする。
    event.preventDefault();
    void restoreBookmark();
  } else if (event.key === "Escape") {
    event.preventDefault();
    void leave();
  }
}

async function reactivate() {
  input.focus();
  await Promise.all([refreshTabs(), refreshScopes(), refreshUsage()]);
  if (!input.value.trim()) void update();
}

// 同じウィンドウで別のタブへ移ったら閉じて、放置したパレットが増えないようにする。
async function closeWhenLeft({ tabId, windowId }: { tabId: number; windowId: number }) {
  // タブが別ウィンドウへ移されていることがあるので、最新の状態で判定する。
  const self = await currentTab();
  if (windowId !== self.windowId || tabId === self.id) return;
  if (overlay) return closeOverlay();
  // leave が同時に閉じていることがあるので、失敗は無視する。
  await chrome.tabs.remove(self.id).catch(() => {});
}

// パレットを開いている間に開いたり閉じたりしたタブを、候補に反映する。
// 読み込み中のタブは何度も変わるので、まとめて読み直す。
let tabsChangedTimer: ReturnType<typeof setTimeout> | undefined;
function onTabsChanged() {
  clearTimeout(tabsChangedTimer);
  tabsChangedTimer = setTimeout(async () => {
    await refreshTabs();
    // タブが候補に出るのは、フォルダや絞り込みに入っていないときだけ。
    if (!activeScope && folderStack.length === 0) void update({ keepSelection: true });
  }, DEBOUNCE_MS);
}

function loadBookmarks() {
  if (!bookmarksPromise) {
    const loading = chrome.bookmarks.getTree().then((tree) => flattenBookmarks(tree));
    // 読めなかったときは、次の検索で読み直す。読んでいる間に変わって捨てたあとなら、新しいほうは残す。
    loading.catch(() => {
      if (bookmarksPromise === loading) bookmarksPromise = null;
    });
    // 読み終えたら、打鍵と同時に描くときにも使う。読んでいる間に変わって捨てたあとなら、古いほうは使わない。
    loading.then((bookmarks) => {
      if (bookmarksPromise === loading) loadedBookmarks = bookmarks;
    }, () => {});
    bookmarksPromise = loading;
  }
  return bookmarksPromise;
}

// パレットを開いている間に変わったブックマークを、検索結果に反映する。
// 次の検索で読み直すよう、すぐに捨てる。インポートなどでまとめて変わることがあるので、出し直しはまとめて行う。
let bookmarksChangedTimer: ReturnType<typeof setTimeout> | undefined;
function onBookmarksChanged() {
  bookmarksPromise = null;
  clearTimeout(bookmarksChangedTimer);
  bookmarksChangedTimer = setTimeout(() => {
    if (!activeScope && folderStack.length === 0 && input.value.trim()) void update({ keepSelection: true });
  }, DEBOUNCE_MS);
}

function watchBookmarks() {
  for (const event of ["onCreated", "onRemoved", "onChanged", "onMoved", "onChildrenReordered", "onImportEnded"] as const) {
    chrome.bookmarks[event].addListener(onBookmarksChanged);
  }
}

function watchTabs() {
  chrome.tabs.onCreated.addListener(onTabsChanged);
  chrome.tabs.onRemoved.addListener(onTabsChanged);
  chrome.tabs.onAttached.addListener(onTabsChanged);
  chrome.tabs.onUpdated.addListener((_tabId, change) => {
    if ("title" in change || "url" in change || "pinned" in change || "groupId" in change) onTabsChanged();
  });
  // グループの名前を変えたときも、グループ名での検索に反映する。
  chrome.tabGroups.onUpdated.addListener(onTabsChanged);
}

// background.ts が渡した合言葉から、重ねたページのタブを受け取る。合言葉は一度しか使えない。
async function claimHostTab() {
  const key = `overlay:${overlayToken}`;
  const { [key]: tabId } = await chrome.storage.session.get(key);
  // eslint-disable-next-line local/storage-read-write -- 合言葉ごとのキーで、書くのは開く前の background.ts だけ。読んだ値から書く値を作らないので、上書きの競合は起きない
  await chrome.storage.session.remove(key);
  return typeof tabId === "number" ? tabId : null;
}

// 読み込むまでに打った文字をページから受け取る。受け取ると、ページはパレットへフォーカスを移す。
async function takeBufferedKeys() {
  const keys: string[] | undefined = await chrome.tabs.sendMessage(present(hostTabId, "重ねたページのタブ"), { type: "palette-ready" }, { frameId: 0 });
  // ページはキーを返す前にパレットへフォーカスを移すので、返事を待つ間に打った文字が入力欄に入っていることがある。
  const { value, search, submit } = mergeBufferedKeys(keys ?? [], input.value);
  input.value = value;
  if (search) void update();
  if (submit) void execute(selectedItem());
}

async function init() {
  // ページに重ねたときは、theme-init.ts が URL のテーマを当てる。iframe の color-scheme と揃えるため、開いている間は変えない。
  if (!overlay) void syncTheme();
  if (overlay) {
    hostTabId = await claimHostTab();
    if (!hostTabId) return;
    // パレットの外（暗くした部分）をクリックしたら閉じる。
    document.addEventListener("mousedown", (event) => {
      if (!(event.target instanceof Element && event.target.closest(".palette"))) void leave();
    });
  }
  await Promise.all([refreshTabs(), refreshScopes(), refreshUsage()]);
  // 最初の 1 文字を打つまでにブックマークを読み、平らにしておく。
  if (showsSource(sourceSettings, "bookmarks")) void loadBookmarks();
  if (showsSource(sourceSettings, "history")) void loadRecentHistory();
  if (showsSource(sourceSettings, "closedTabs")) chrome.sessions.getRecentlyClosed().then((sessions) => (recentlyClosed = sessions), () => {});
  if (showsSource(sourceSettings, "deviceTabs")) loadDeviceTabs().then((tabs) => (deviceTabs = tabs), () => {});
  chrome.tabs.onActivated.addListener((activeInfo) => void closeWhenLeft(activeInfo));
  watchTabs();
  watchBookmarks();
  chrome.history.onVisited.addListener(({ url }) => {
    if (url) deletedUrls.delete(url);
  });
  input.addEventListener("input", () => void update());
  input.addEventListener("keydown", handleKeydown);
  for (const type of ["compositionstart", "compositionend"] as const) {
    input.addEventListener(type, () => {
      composing = type === "compositionstart";
      renderPrediction();
    });
  }
  document.addEventListener("selectionchange", renderPrediction);
  // Alt を押している間だけ行に Alt+数字を、Shift を押している間だけ選んだ行に Shift+Delete を、
  // Cmd（Mac 以外は Ctrl）を押している間だけ選んだ行にバックグラウンドで開くキーを、
  // Cmd+Shift（Mac 以外は Ctrl+Shift）を押している間だけ選んだ行にシークレットウィンドウで開くキーを出す。
  // 離したときの keyup はフォーカスが外れていると届かないので、blur でも消す。
  for (const type of ["keydown", "keyup"] as const) {
    window.addEventListener(type, (event) => {
      document.body.classList.toggle("quick-pick", showsQuickPick(event));
      document.body.classList.toggle("delete-hint", showsDeleteHint(event));
      document.body.classList.toggle("background-hint", showsBackgroundHint(event, mac));
      document.body.classList.toggle("incognito-hint", isIncognitoModifier(event, mac));
    });
  }
  window.addEventListener("blur", () => document.body.classList.remove("quick-pick", "delete-hint", "background-hint", "incognito-hint"));
  window.addEventListener("focus", () => void reactivate());
  input.focus();
  if (overlay) await takeBufferedKeys();
  else void update();
}

// 他のサイトに埋め込まれたときは動かない。重ねるときも合言葉がなければ動かない。
const embedded = window.top !== window;
if (overlay ? embedded : params.has("focus") && !embedded) void init();
