import { getNewWindowPins } from "./commands.ts";
import { defaultFavorites, formatFavorites, getFavorites, parseFavorites, type Favorite } from "./favorites.ts";
import { getHighlightEnabled } from "./highlight.ts";
import { isJapanese, t } from "./i18n.ts";
import { favoritePreview, formatHours, siteSearchPreview, staleTabsPreview } from "./options-preview.ts";
import { createSavedNotice } from "./saved-notice.ts";
import { formatEngines, getEngines, parseEngines, type SiteSearchEngine } from "./site-search.ts";
import { getSimilarTabsEnabled } from "./similar-tabs.ts";
import { getSourceSettings } from "./sources.ts";
import { getStaleSettings } from "./stale-tabs.ts";
import { getTheme, syncTheme } from "./theme.ts";
import { byId, bySelector, child, dataOf, errorMessage } from "./dom.ts";
import { present } from "./present.ts";

const theme = byId("theme", HTMLSelectElement);
const input = byId("stale-hours", HTMLInputElement);
const staleEnabled = byId("stale-enabled", HTMLInputElement);
const stalePinned = byId("stale-pinned", HTMLInputElement);
const staleGrouped = byId("stale-grouped", HTMLInputElement);
const newWindowPins = byId("new-window-pins", HTMLInputElement);
const highlight = byId("highlight", HTMLInputElement);
const similarTabs = byId("similar-tabs", HTMLInputElement);
const siteSearch = byId("site-search", HTMLTextAreaElement);
const siteSearchErrors = byId("site-search-errors", HTMLElement);
const favorites = byId("favorites", HTMLTextAreaElement);
const favoritesErrors = byId("favorites-errors", HTMLElement);
const resetFavorites = byId("reset-favorites", HTMLElement);
const staleHoursError = byId("stale-hours-error", HTMLElement);
const swatches = [...document.querySelectorAll<HTMLElement>("[data-theme-value]")];
const stalePreview = bySelector(".stale-preview", HTMLElement);
const pinsPreview = bySelector(".pins-preview", HTMLElement);
const highlightPreview = bySelector(".highlight-preview", HTMLElement);
const similarPreview = bySelector(".similar-preview", HTMLElement);
const favoritesPreview = bySelector(".favorites-preview", HTMLElement);
const siteSearchPreviewBox = bySelector(".site-search-preview", HTMLElement);
const sourceSwitches = [...document.querySelectorAll<HTMLInputElement>("#sources [data-source]")];
const sourceRows = [...document.querySelectorAll<HTMLElement>(".sources-preview [data-source]")];

// 各項目の「保存しました」。data-saved の値で引く。
const savedNotices = Object.fromEntries(
  [...document.querySelectorAll<HTMLElement>("[data-saved]")].map((element) => [
    dataOf(element, "saved"),
    createSavedNotice({
      show: () => (element.textContent = t("saved")),
      hide: () => (element.textContent = ""),
      setTimer: (callback, ms) => window.setTimeout(callback, ms),
      clearTimer: (timer) => window.clearTimeout(timer),
    }),
  ]),
);

// 保存が終わってから、その項目に「保存しました」を出す。失敗したら出さず、エラーはそのまま呼んだ側に返す。
// エラーを出す場所がない項目（テーマ、スイッチ）は、呼んだ側で catch してコンソールに出す。
async function saved(key: string, write: Promise<unknown>) {
  await write;
  savedNotices[key].notify();
}

// エラーを出す場所がある項目の保存。失敗したら errorElement に理由を出す。保存できたかを返す。
// write が同期で投げたときも同じく扱うよう、関数で受け取って try の中で呼ぶ。
async function savedOrShowError(key: string, write: () => Promise<unknown>, errorElement: HTMLElement) {
  try {
    await saved(key, write());
    return true;
  } catch (error) {
    errorElement.textContent = t("saveFailed", errorMessage(error));
    return false;
  }
}

// 各項目の右の図を、今の設定に合わせて描き直す。保存とは別に、入力のたびに呼ぶ。
function drawTheme() {
  for (const swatch of swatches) swatch.setAttribute("aria-pressed", String(swatch.dataset.themeValue === theme.value));
}

const TAB_COLORS = ["#378add", "#1d9e75", "#d4537e", "#7f77dd"];
// 不正な値は保存しないので、図は保存してある値のまま残し、薄くして「まだ効いていない」ことを示す。
// オフのときは、時間と巻き込む範囲を変えても効かないので、入力欄を無効にし、図も薄くする。
function drawStaleTabs() {
  for (const control of [input, stalePinned, staleGrouped]) control.disabled = !staleEnabled.checked;
  const valid = input.valueAsNumber > 0;
  stalePreview.classList.toggle("sample", !valid || !staleEnabled.checked);
  if (!valid) return;
  const { threshold, tabs } = staleTabsPreview(input.valueAsNumber);
  stalePreview.style.setProperty("--x", String(threshold));
  child(stalePreview, ".stale-label span", HTMLElement).textContent = formatHours(input.valueAsNumber);
  child(stalePreview, ".stale-tabs", HTMLElement).replaceChildren(
    ...tabs.map(({ age, position, stale }, index) => {
      const tab = document.createElement("div");
      tab.className = stale ? "stale-tab stale" : "stale-tab";
      tab.style.setProperty("--x", String(position));
      tab.innerHTML = stale
        ? `<span class="box"><svg class="i"><use href="#i-x" /></svg></span>`
        : `<span class="box"><span class="dot" style="background: ${TAB_COLORS[index % TAB_COLORS.length]}"></span></span>`;
      tab.append(formatHours(age));
      return tab;
    }),
  );
}

// オフにした種類の行を、図から消す。
function drawSources() {
  const shown = Object.fromEntries(sourceSwitches.map((checkbox) => [dataOf(checkbox, "source"), checkbox.checked]));
  for (const row of sourceRows) row.classList.toggle("off", !shown[dataOf(row, "source")]);
}

function drawPins() {
  pinsPreview.classList.toggle("on", newWindowPins.checked);
}

function drawHighlight() {
  highlightPreview.classList.toggle("on", highlight.checked);
}

// オフのときは、意味の近いページの行を図から消す。
function drawSimilarTabs() {
  similarPreview.classList.toggle("on", similarTabs.checked);
}

// 登録がないときは、図を空にせず、見本を薄く出す。
function drawFavorites(list: Favorite[]) {
  const preview = favoritePreview(list);
  // 初期値は空でないので、見本は必ずある。
  const shown = present(preview ?? favoritePreview(defaultFavorites(isJapanese())), "お気に入りの見本");
  favoritesPreview.classList.toggle("sample", !preview);
  child(favoritesPreview, ".query", HTMLElement).textContent = shown.query;
  child(favoritesPreview, ".title", HTMLElement).textContent = shown.title;
}

function drawSiteSearch(engines: SiteSearchEngine[]) {
  const preview = siteSearchPreview(engines);
  // 入力欄の placeholder の例は正しい書式なので、見本は必ずある。
  const shown = present(preview ?? siteSearchPreview(parseEngines(siteSearch.placeholder, t).engines), "サイト内検索の見本");
  siteSearchPreviewBox.classList.toggle("sample", !preview);
  child(siteSearchPreviewBox, ".keyword", HTMLElement).textContent = shown.keyword;
  child(siteSearchPreviewBox, ".chip", HTMLElement).textContent = shown.name;
}

// 読み込みを待つ間に選ばれても保存できるよう、どの await よりも先にリスナーを付ける。
// 保存すると syncTheme が storage の変更を受けて、この画面にも当てる。
let themeChosen = false;
theme.addEventListener("change", () => {
  themeChosen = true;
  drawTheme();
  saved("theme", chrome.storage.sync.set({ theme: theme.value })).catch(console.error);
});
// 見本を押しても、セレクトで選んだのと同じに扱う。
for (const swatch of swatches) {
  swatch.addEventListener("click", () => {
    theme.value = dataOf(swatch, "themeValue");
    theme.dispatchEvent(new Event("change"));
  });
}
void syncTheme();

const savedEngines = await getEngines();
let savedEnginesJson = JSON.stringify(savedEngines);

const savedTheme = await getTheme();
if (!themeChosen) theme.value = savedTheme;
const staleSettings = await getStaleSettings();
staleEnabled.checked = staleSettings.staleTabsEnabled;
input.value = String(staleSettings.staleHours);
stalePinned.checked = staleSettings.staleIncludePinned;
staleGrouped.checked = staleSettings.staleIncludeGrouped;
newWindowPins.checked = await getNewWindowPins();
highlight.checked = await getHighlightEnabled();
similarTabs.checked = await getSimilarTabsEnabled();
const sourceSettings = await getSourceSettings();
for (const checkbox of sourceSwitches) checkbox.checked = sourceSettings[dataOf(checkbox, "source")];
siteSearch.value = formatEngines(savedEngines);
favorites.value = formatFavorites(await getFavorites());
drawTheme();
drawStaleTabs();
drawPins();
drawHighlight();
drawSimilarTabs();
drawSources();
drawSiteSearch(savedEngines);

const staleSwitches: [HTMLInputElement, string][] = [
  [staleEnabled, "staleTabsEnabled"],
  [stalePinned, "staleIncludePinned"],
  [staleGrouped, "staleIncludeGrouped"],
];
for (const [checkbox, key] of staleSwitches) {
  checkbox.addEventListener("change", () => {
    drawStaleTabs();
    saved("stale", chrome.storage.sync.set({ [key]: checkbox.checked })).catch(console.error);
  });
}

for (const checkbox of sourceSwitches) {
  checkbox.addEventListener("change", () => {
    drawSources();
    saved("sources", chrome.storage.sync.set({ [dataOf(checkbox, "source")]: checkbox.checked })).catch(console.error);
  });
}

highlight.addEventListener("change", () => {
  drawHighlight();
  saved("highlight", chrome.storage.sync.set({ highlightMatches: highlight.checked })).catch(console.error);
});

similarTabs.addEventListener("change", () => {
  drawSimilarTabs();
  saved("similar-tabs", chrome.storage.sync.set({ similarTabs: similarTabs.checked })).catch(console.error);
});

newWindowPins.addEventListener("change", () => {
  drawPins();
  saved("pins", chrome.storage.sync.set({ newWindowPins: newWindowPins.checked })).catch(console.error);
});

// 1 つでも直すと初期値ではなく、この一覧を保存して使う。空にすればお気に入りはなくなる。
const initialFavorites = parseFavorites(favorites.value, t).favorites;
let savedFavoritesJson = JSON.stringify(initialFavorites);
drawFavorites(initialFavorites);

async function saveFavorites() {
  const parsed = parseFavorites(favorites.value, t);
  favoritesErrors.textContent = parsed.errors.join("\n");
  drawFavorites(parsed.favorites);
  const json = JSON.stringify(parsed.favorites);
  if (json === savedFavoritesJson) return;
  if (await savedOrShowError("favorites", () => chrome.storage.sync.set({ favorites: parsed.favorites }), favoritesErrors)) {
    savedFavoritesJson = json;
  }
}

favorites.addEventListener("input", () => void saveFavorites());

resetFavorites.addEventListener("click", () => void resetToDefaultFavorites());

async function resetToDefaultFavorites() {
  favorites.value = formatFavorites(defaultFavorites(isJapanese()));
  favoritesErrors.textContent = "";
  drawFavorites(defaultFavorites(isJapanese()));
  // 初期値が変わったときに追いつけるよう、保存した一覧を消して初期値に任せる。
  if (await savedOrShowError("favorites", () => chrome.storage.sync.remove("favorites"), favoritesErrors)) {
    savedFavoritesJson = JSON.stringify(defaultFavorites(isJapanese()));
  }
}

siteSearch.addEventListener("input", () => void saveSiteSearch());

async function saveSiteSearch() {
  const { engines, errors } = parseEngines(siteSearch.value, t);
  siteSearchErrors.textContent = errors.join("\n");
  drawSiteSearch(engines);
  // storage.sync は書き込み回数に上限があるので、登録内容が変わったときだけ保存する。
  const json = JSON.stringify(engines);
  if (json === savedEnginesJson) return;
  if (await savedOrShowError("site-search", () => chrome.storage.sync.set({ siteSearchEngines: engines }), siteSearchErrors)) {
    savedEnginesJson = json;
  }
}

input.addEventListener("input", () => {
  // 0 以下だと実行のたびにほとんどのタブが閉じてしまう。
  if (!(input.valueAsNumber > 0)) {
    staleHoursError.textContent = t("staleHoursInvalid");
    drawStaleTabs();
    return;
  }
  staleHoursError.textContent = "";
  drawStaleTabs();
  void savedOrShowError("stale", () => chrome.storage.sync.set({ staleHours: input.valueAsNumber }), staleHoursError);
});
