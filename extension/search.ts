// 検索とランキング。Chrome API に依存しない純粋関数だけを置く。
// 候補の文言は、呼び出し側から受け取る t（キーと置き換える値から文言を返す関数）で作る。

import { itemUsageBonus, sortByUsage } from "./usage.ts";

const KIND_BONUS = { command: 3, favorite: 3, tab: 2, folder: 2, bookmark: 1, closedTab: 0, history: 0 };
// 最近閉じたタブは、ほかの候補を押しのけないよう、履歴と同じく点数を下げる。
const CLOSED_TAB_FACTOR = 0.9;
const SCORE_URL_ITEM = 85;
const SCORE_API_FLOOR = 10;
const MAX_RESULTS = 30;

// 全角半角と大文字小文字をそろえ、カタカナはひらがなにして「しーくれっと」でも引けるようにする。
export function normalize(text) {
  return (text ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60))
    .trim();
}

function isWordStart(text, index) {
  return index === 0 || !/[\p{L}\p{N}]/u.test(text[index - 1]);
}

function isSubsequence(query, text) {
  let i = 0;
  for (const c of text) {
    if (c === query[i]) i++;
    if (i === query.length) return true;
  }
  return false;
}

function scoreToken(token, text, fuzzy) {
  if (!text) return 0;
  const first = text.indexOf(token);
  if (first === 0) return 80;
  if (first > 0) {
    for (let i = first; i !== -1; i = text.indexOf(token, i + 1)) {
      if (isWordStart(text, i)) return 60;
    }
    return 40;
  }
  return fuzzy && token.length >= 2 && isSubsequence(token, text) ? 30 : 0;
}

// 入力を正規化して語に分ける。候補ごとに同じ入力を正規化し直さないよう、rankResults で 1 回だけ作る。
function prepareQuery(query) {
  const text = normalize(query);
  return { text, tokens: text.split(/\s+/) };
}

// fields は正規化済みの { text, weight } の配列。
function scoreNormalized(query, fields, fuzzy = false) {
  const q = query.text;
  if (!q) return 0;
  let whole = 0;
  for (const f of fields) {
    if (f.text === q) whole = Math.max(whole, 100 * f.weight);
    else if (f.text.startsWith(q)) whole = Math.max(whole, 90 * f.weight);
  }
  let sum = 0;
  for (const token of query.tokens) {
    let best = 0;
    for (const f of fields) best = Math.max(best, scoreToken(token, f.text, fuzzy) * f.weight);
    if (best === 0) return whole;
    sum += best;
  }
  return Math.max(whole, sum / query.tokens.length);
}

function normalizeFields(fields) {
  return fields.map((f) => ({ text: normalize(f.text), weight: f.weight ?? 1 }));
}

// fields は { text, weight } の配列。トークンがどれか 1 つでも当たらなければ 0 を返す。
export function scoreFields(query, fields, { fuzzy = false } = {}) {
  return scoreNormalized(prepareQuery(query), normalizeFields(fields), fuzzy);
}

export function stripUrl(url) {
  return (url ?? "").replace(/^[a-z-]+:\/\/(www\.)?/i, "");
}

// file: や data: はオリジンが null になるので、URL の一致で比べる。
export function isSameOrigin(a, b) {
  if (a === b) return true;
  if (!URL.canParse(a) || !URL.canParse(b)) return false;
  const origin = new URL(a).origin;
  return origin !== "null" && origin === new URL(b).origin;
}

function pageFields(item) {
  return [
    { text: item.title, weight: 1 },
    { text: stripUrl(item.url), weight: 0.7 },
  ];
}

// タブやブックマークの、検索に使う欄を正規化した値。page はタイトルと URL、extra はフォルダ名やグループ名。
// 打鍵ごとに同じ文字列を正規化し直さないよう、flattenBookmarks と withSearchText で候補に持たせておく。
function makeSearchText(item, extra) {
  return { page: normalizeFields(pageFields(item)), extra };
}

function searchText(item) {
  return item.searchText ?? makeSearchText(item, normalizeFields([...folderFields(item), ...groupFields(item)]));
}

// タブに searchText を持たせる。
export function withSearchText(tabs) {
  return tabs.map((tab) => ({ ...tab, searchText: makeSearchText(tab, normalizeFields(groupFields(tab))) }));
}

function folderFields(bookmark) {
  return (bookmark.folders ?? []).map((text) => ({ text, weight: 0.8 }));
}

// ブックマークツリーを平らにし、リンクとフォルダに親フォルダ名を持たせる。
// ルートと「ブックマーク バー」などの標準フォルダは、全リンクに当たってしまうので含めない。
// 親フォルダ名は、正規化したもの（normalizedFolders）も一緒に渡し、フォルダごとに 1 回だけ正規化する。
export function flattenBookmarks(nodes, depth = 0, folders = [], normalizedFolders = normalizeFields(folderFields({ folders }))) {
  return nodes.flatMap((node) => {
    const own = () => ({ ...node, folders, searchText: makeSearchText(node, normalizedFolders) });
    if (node.url) return [own()];
    if (depth < 2) return flattenBookmarks(node.children ?? [], depth + 1, folders, normalizedFolders);
    const childFolders = [...normalizedFolders, { text: normalize(node.title), weight: 0.8 }];
    return [own(), ...flattenBookmarks(node.children ?? [], depth + 1, [...folders, node.title], childFolders)];
  });
}

function countLinks(folder) {
  return (folder.children ?? []).reduce((count, node) => count + (node.url ? 1 : countLinks(node)), 0);
}

// タブに、入っているタブグループの名前（groupTitle）を持たせる。名前のないグループや、グループに入っていないタブには付けない。
export function withGroupTitles(tabs, groups) {
  const titles = new Map(groups.filter((group) => group.title).map((group) => [group.id, group.title]));
  return tabs.map((tab) => (titles.has(tab.groupId) ? { ...tab, groupTitle: titles.get(tab.groupId) } : tab));
}

function groupFields(tab) {
  return tab.groupTitle ? [{ text: tab.groupTitle, weight: 0.8 }] : [];
}

// ページ（タイトルと URL）での点数と、フォルダ名やグループ名も含めた点数を返す。
// フォルダ名などがなければ同じ点数なので、1 回だけ数える。
function pageAndExtraScores(query, item) {
  const { page, extra } = searchText(item);
  const pageScore = scoreNormalized(query, page);
  const score = extra.length > 0 ? scoreNormalized(query, [...page, ...extra]) : pageScore;
  return { pageScore, score };
}

// タブグループの名前でも引けるようにする。グループ名で当たった候補は、理由が分かるようにグループ名を併記する。
function tabItem(query, tab) {
  const { pageScore, score } = pageAndExtraScores(query, tab);
  const subtitle = score > pageScore ? `${tab.groupTitle} · ${stripUrl(tab.url)}` : stripUrl(tab.url);
  return { kind: "tab", key: `tab:${tab.id}`, title: tab.title || tab.url, subtitle, url: tab.url, tab, score };
}

function bookmarkItem(query, bookmark) {
  const { pageScore, score } = pageAndExtraScores(query, bookmark);
  // フォルダ名で当たった候補は、理由が分かるようにフォルダを併記する。
  const subtitle = score > pageScore ? `${bookmark.folders.join(" / ")} · ${stripUrl(bookmark.url)}` : stripUrl(bookmark.url);
  return { kind: "bookmark", key: `bookmark:${bookmark.id}`, title: bookmark.title || bookmark.url, subtitle, url: bookmark.url, bookmarkId: bookmark.id, score };
}

// フォルダの行の点数。親フォルダの名前だけで数える。
function parentFolderScore(query, folder) {
  const parent = searchText(folder).extra.at(-1);
  return parent ? scoreNormalized(query, [parent]) : 0;
}

export function linkCountLabel(count, t) {
  return count === 1 ? t("folderLinkCountOne") : t("folderLinkCount", count);
}

function folderItem(folder, score, t) {
  const subtitle = [...folder.folders.slice(-1), linkCountLabel(countLinks(folder), t)].join(" · ");
  return { kind: "folder", key: `folder:${folder.id}`, title: folder.title, subtitle, folder, score };
}

// 一致の点数に、種類のボーナスと、よく選ぶ候補の点数（boost）を足して並べる。
function rankScore(item) {
  return item.score + (KIND_BONUS[item.kind] ?? 0) + (item.boost ?? 0);
}

function byScore(a, b) {
  return rankScore(b) - rankScore(a) || (b.visitCount ?? 0) - (a.visitCount ?? 0);
}

function withUsage(items, usage, now) {
  for (const item of items) item.boost = itemUsageBonus(item, usage, now);
  return items;
}

// フォルダの中に入っているときの結果。入力が空なら直下の項目をフォルダ、リンクの順に返す。
export function rankFolderContents(query, folder, { t, usage = {}, now = Date.now() }) {
  const nodes = flattenBookmarks(folder.children ?? [], 2);
  const q = prepareQuery(query);
  if (!q.text) {
    const direct = nodes.filter((node) => node.folders.length === 0);
    return [
      ...direct.filter((node) => !node.url).map((node) => folderItem(node, 0, t)),
      ...direct.filter((node) => node.url).map((node) => bookmarkItem(q, node)),
    ];
  }
  const items = nodes
    .map((node) => (node.url ? bookmarkItem(q, node) : folderItem(node, scoreNormalized(q, [searchText(node).page[0], ...searchText(node).extra]), t)))
    .filter((item) => item.score > 0);
  return withUsage(items, usage, now).sort(byScore);
}

function commandFields(command) {
  return [
    { text: command.title },
    { text: command.ja },
    ...(command.keywords ?? []).map((text) => ({ text, weight: 0.95 })),
  ];
}

// 説明は表示の言語で出す。日本語の名前（ja）は、どの言語でも検索に使う。
function commandDescription(command, t) {
  return t(`command_${command.id.replaceAll("-", "_")}`);
}

export function commandItem(command, t, score?: number) {
  return { kind: "command", key: `command:${command.id}`, title: command.title, subtitle: commandDescription(command, t), command, score };
}

// コマンドだけに絞っているときの結果。入力が空なら全件を、よく選ぶ順に返す。
export function rankCommands(query, commands, { t, usage = {}, now = Date.now() }) {
  if (!normalize(query)) return sortByUsage(commands.map((command) => commandItem(command, t)), usage, now);
  return rankResults(query, { t, commands, usage, now }).filter((item) => item.kind === "command");
}

// URL として開けそうな入力を完全な URL にする。そうでなければ null。
export function toUrl(input) {
  const text = input.trim();
  if (!text || /\s/.test(text)) return null;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) return text;
  if (/^(localhost|\d{1,3}(\.\d{1,3}){3})(:\d+)?([/?#].*)?$/i.test(text)) return `http://${text}`;
  if (/^[^\s/@]+\.[a-z]{2,}(:\d+)?([/?#].*)?$/i.test(text)) return `https://${text}`;
  return null;
}

// chrome.sessions.getRecentlyClosed の結果から、候補にする閉じたタブを新しい順に取り出す。
// ウィンドウごと閉じたものは含めない。同じ URL は一番新しいものだけを残す。exclude が true を返すタブ（パレット自身など）も外す。
export function recentlyClosedTabs(sessions, exclude: (tab: chrome.tabs.Tab) => boolean = () => false) {
  const seen = new Set();
  const tabs = [];
  for (const session of sessions ?? []) {
    const tab = session.tab;
    if (!tab?.url || tab.sessionId == null || exclude(tab) || seen.has(tab.url)) continue;
    seen.add(tab.url);
    tabs.push(tab);
  }
  return tabs;
}

// お気に入り > 開いているタブ > ブックマーク > 最近閉じたタブ > 履歴 の順で同じ URL を 1 つにまとめる。
function dedupeByUrl(entries) {
  const order = ["favorite", "tab", "bookmark", "closedTab", "history"];
  const seen = new Set();
  const kept = new Set();
  for (const kind of order) {
    for (const entry of entries) {
      if (entry.kind !== kind) continue;
      if (seen.has(entry.url)) continue;
      seen.add(entry.url);
      kept.add(entry);
    }
  }
  return entries.filter((entry) => !entry.url || kept.has(entry));
}

// 候補から key の行を外す。外した行を選んでいたときは、同じ位置にくる次の行（末尾なら 1 つ上）を選ぶ。
export function removeResult(results, key, selectedKey) {
  const index = results.findIndex((item) => item.key === key);
  if (index === -1) return { results, selectedKey };
  const rest = results.toSpliced(index, 1);
  if (key !== selectedKey) return { results: rest, selectedKey };
  return { results: rest, selectedKey: rest[Math.min(index, rest.length - 1)]?.key ?? null };
}

// 入力に対して表示する結果を、スコアの高い順に返す。
// usage はパレットで選んだ記録（usage.ts）。よく選ぶ候補ほど、同じくらい一致するほかの候補より上に出す。
export function rankResults(query, { t, commands = [], favorites = [], tabs = [], bookmarks = [], closedTabs = [], history = [], usage = {}, now = Date.now() }) {
  const q = prepareQuery(query);
  const entries = [];
  for (const command of commands) {
    const score = scoreNormalized(q, normalizeFields(commandFields(command)), true);
    if (score > 0) entries.push(commandItem(command, t, score));
  }
  for (const favorite of favorites) {
    // 別名も重みを下げず、同じ当たり方のタブやブックマークより上に出す。
    const score = scoreNormalized(q, normalizeFields([{ text: favorite.title }, ...favorite.keywords.map((text) => ({ text }))]));
    if (score > 0) entries.push({ kind: "favorite", key: `favorite:${favorite.url}`, title: favorite.title, subtitle: stripUrl(favorite.url), url: favorite.url, favorite, score });
  }
  for (const tab of tabs) {
    const item = tabItem(q, tab);
    if (item.score > 0) entries.push(item);
  }
  for (const bookmark of bookmarks) {
    // フォルダの行は、親フォルダの名前で当たったときだけ出す（Top と打つと First, Second が並ぶ）。
    const item = bookmark.url ? bookmarkItem(q, bookmark) : folderItem(bookmark, parentFolderScore(q, bookmark), t);
    if (item.score > 0) entries.push(item);
  }
  for (const tab of closedTabs) {
    const score = scoreNormalized(q, normalizeFields(pageFields(tab))) * CLOSED_TAB_FACTOR;
    if (score > 0) entries.push({ kind: "closedTab", key: `closedTab:${tab.sessionId}`, title: tab.title || tab.url, subtitle: stripUrl(tab.url), url: tab.url, sessionId: tab.sessionId, score });
  }
  for (const page of history) {
    const score = Math.max(scoreNormalized(q, normalizeFields(pageFields(page))), SCORE_API_FLOOR) * 0.9;
    entries.push({ kind: "history", key: `history:${page.id}`, title: page.title || page.url, subtitle: stripUrl(page.url), url: page.url, visitCount: page.visitCount ?? 0, score });
  }

  const ranked = withUsage(dedupeByUrl(entries), usage, now)
    .sort(byScore)
    .slice(0, MAX_RESULTS);

  const url = toUrl(query);
  if (url) {
    const item = { kind: "url", key: "url", title: t("openUrl", url), subtitle: "URL", url, score: SCORE_URL_ITEM };
    const index = ranked.findIndex((entry) => rankScore(entry) < SCORE_URL_ITEM);
    ranked.splice(index === -1 ? ranked.length : index, 0, item);
  }
  ranked.push({ kind: "search", key: "search", title: t("searchFor", query.trim()), subtitle: t("defaultSearchEngine"), text: query.trim(), score: 0 });
  return ranked;
}
