// キーワード + Tab で入るサイト内検索。
// 拡張機能の API ではブラウザのカスタム検索を読み取れないので、設定画面で登録してもらう。

import { hasUrl, isSameOrigin, normalize, type Item, type Scope, type Translate } from "./search.ts";

export interface SiteSearchEngine {
  keyword: string;
  name: string;
  url: string;
}

const VISITED_PAGE_LIMIT = 100;

export function buildSearchUrl(template: string, query: string) {
  return template.replaceAll("%s", () => encodeURIComponent(query.trim()));
}

function urlError(template: string, t: Translate) {
  if (!template.includes("%s")) return t("siteSearchNoPlaceholder");
  // %s のままだと URL として読めない位置もあるので、置き換えてから確かめる。
  // javascript: などは開くとページ内でスクリプトが動くので、http と https だけを許す。
  const url = buildSearchUrl(template, "test");
  if (!URL.canParse(url) || !/^https?:$/.test(new URL(url).protocol)) return t("siteSearchBadScheme");
  return null;
}

// 1 行に「キーワード 名前 URL」。名前には空白を含められる。
// 不正な行は engines に入れず、行番号付きの理由を errors に返す。重複は先の行を残す。
// t は文言を作る関数（i18n.ts の t）。
export function parseEngines(text: string, t: Translate, reservedKeywords: string[] = []) {
  const engines: SiteSearchEngine[] = [];
  const errors: string[] = [];
  const used = new Set(reservedKeywords);
  text.split("\n").forEach((line, index) => {
    const fail = (message: string) => errors.push(t("lineError", index + 1, message));
    if (!line.trim()) return;
    const [keyword, ...rest] = line.trim().split(/\s+/);
    if (rest.length < 2) return fail(t("siteSearchMissingFields"));
    const url = rest[rest.length - 1];
    const error = urlError(url, t);
    if (error) return fail(error);
    // パレットは正規化した入力と比べるので、同じ形で持つ。
    const normalized = normalize(keyword);
    if (used.has(normalized)) return fail(t("siteSearchDuplicateKeyword", normalized));
    used.add(normalized);
    engines.push({ keyword: normalized, name: rest.slice(0, -1).join(" "), url });
  });
  return { engines, errors };
}

export function formatEngines(engines: SiteSearchEngine[]) {
  return engines.map(({ keyword, name, url }) => `${keyword} ${name} ${url}`).join("\n");
}

function firstPathSegment(url: string) {
  return new URL(url).pathname.split("/")[1];
}

// favicon は開いたことのある URL でしか引けないので、同じサイトの訪問済みページを探す。
// www.google.com/maps のように 1 つのオリジンに複数のサービスがあるので、パスの先頭が同じページを優先する。
export function pickVisitedPage(pages: { url?: string }[], searchUrl: string) {
  const sameOrigin = pages.filter(hasUrl).filter((page) => isSameOrigin(page.url, searchUrl));
  return (sameOrigin.find((page) => firstPathSegment(page.url) === firstPathSegment(searchUrl)) ?? sameOrigin[0])?.url ?? null;
}

async function findVisitedPage(url: string) {
  const pages = await chrome.history.search({ text: new URL(url).hostname, startTime: 0, maxResults: VISITED_PAGE_LIMIT });
  return pickVisitedPage(pages, url);
}

export async function getEngines() {
  const { siteSearchEngines = [] } = (await chrome.storage.sync.get("siteSearchEngines")) as { siteSearchEngines?: SiteSearchEngine[] };
  return siteSearchEngines;
}

export function siteSearchScope({ keyword, name, url }: SiteSearchEngine, t: Translate): Scope & { hint: string; findVisitedPage: () => Promise<string | null> } {
  return {
    keyword,
    title: t("siteSearchTitle", name),
    hint: t("siteSearchHint", name),
    findVisitedPage: () => findVisitedPage(buildSearchUrl(url, "test")),
    search: async (query): Promise<Item[]> => {
      if (!query.trim()) return [];
      return [{ kind: "siteSearch", key: `site-search:${keyword}`, title: t("searchFor", query.trim()), subtitle: name, url: buildSearchUrl(url, query) }];
    },
  };
}
