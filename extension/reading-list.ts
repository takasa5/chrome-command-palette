// Chrome のリーディングリスト。リーディングリストに入れられるのは http と https のページだけ。

import { t } from "./i18n.ts";
import { normalize, scoreFields, stripUrl, type Item } from "./search.ts";

export function canAddToReadingList(url: string | null | undefined) {
  return /^https?:\/\//i.test(url ?? "");
}

// 未読を先に、それぞれ新しく追加した順に並べる。
export function rankReadingList<E extends Pick<chrome.readingList.ReadingListEntry, "title" | "url" | "hasBeenRead" | "creationTime">>(query: string, entries: E[]) {
  const sorted = [...entries].sort((a, b) => Number(a.hasBeenRead) - Number(b.hasBeenRead) || b.creationTime - a.creationTime);
  if (!normalize(query)) return sorted;
  return sorted.filter((entry) => scoreFields(query, [{ text: entry.title }, { text: stripUrl(entry.url), weight: 0.7 }], { fuzzy: true }) > 0);
}

export async function addToReadingList(tab: chrome.tabs.Tab) {
  const url = tab.url;
  if (!canAddToReadingList(url)) throw new Error(t("readingListCannotAdd"));
  const existing = await chrome.readingList.query({ url });
  if (existing.length === 0) {
    await chrome.readingList.addEntry({ title: tab.title || url!, url: url!, hasBeenRead: false });
  }
}

export async function markAsRead(tab: chrome.tabs.Tab) {
  const [entry] = await chrome.readingList.query({ url: tab.url });
  if (!entry) throw new Error(t("readingListNotFound"));
  if (!entry.hasBeenRead) await chrome.readingList.updateEntry({ url: entry.url, hasBeenRead: true });
}

// コマンドから入る。キーワードはないので、Backspace で戻ると入力は空になる。
export const readingListScope = {
  keyword: "",
  get title() {
    return t("readingListTitle");
  },
  search: async (query: string): Promise<Item[]> => {
    const entries = await chrome.readingList.query({});
    if (entries.length === 0) {
      return [{ kind: "readingList", key: "readingList:empty", title: t("readingListEmpty"), subtitle: t("readingListEmptyHint"), run: () => {} }];
    }
    return rankReadingList(query, entries).map((entry) => ({
      kind: "readingList",
      key: `readingList:${entry.url}`,
      title: entry.title || entry.url,
      subtitle: `${t(entry.hasBeenRead ? "readingListRead" : "readingListUnread")} · ${stripUrl(entry.url)}`,
      url: entry.url,
      run: (ctx: { navigate: (url: string) => unknown }) => ctx.navigate(entry.url),
    }));
  },
};
