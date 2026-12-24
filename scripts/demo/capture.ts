// 実物の拡張機能を操作して、画面とタブの状態を .work/<lang>/ に保存する。
// 引数は en か ja。画面の言語、ブックマークの名前、キャプションをそろえる。
import { chromium, type Page } from "playwright-core";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const here = import.meta.dirname;
const root = resolve(here, "../..");
const arg = process.argv[2] ?? "en";
if (arg !== "en" && arg !== "ja") throw new Error(`en か ja を指定してください: ${arg}`);
const lang = arg;
const work = join(here, ".work", lang);
const raw = join(work, "raw");
const profile = mkdtempSync(join(tmpdir(), "command-palette-demo-"));

// macOS の Chrome は --lang を無視してシステムの言語で文言を選ぶ。
// 拡張機能をコピーして、録る言語の _locales だけを残し、それを既定の言語にする。
const ext = mkdtempSync(join(tmpdir(), "command-palette-demo-ext-"));
// 読み込むのはビルドしたもの。先にリポジトリの直下で npm run build を走らせておく
cpSync(join(root, "build", "extension"), ext, { recursive: true });
for (const locale of ["en", "ja"]) if (locale !== lang) rmSync(join(ext, "_locales", locale), { recursive: true });
const manifest = JSON.parse(readFileSync(join(ext, "manifest.json"), "utf8"));
writeFileSync(join(ext, "manifest.json"), JSON.stringify({ ...manifest, default_locale: lang }, null, 2));
rmSync(raw, { recursive: true, force: true });
mkdirSync(raw, { recursive: true });

// 意味の近いタブの例にするページ。どの言語も同じ内容にする。実在のサイトは題名が変わるので、その場で作って返す。
const TRAVEL = {
  en: { query: "travel", sight: "10 best places to visit in Kyoto", flight: "Cheap flights to Osaka" },
  ja: { query: "旅行", sight: "京都の観光スポット 10 選", flight: "大阪行きの航空券を比較" },
}[lang];
const TRAVEL_PAGES: Record<string, { title: string; color: string; letter: string }> = {
  "guide.example": { title: TRAVEL.sight, color: "#15803d", letter: "G" },
  "air.example": { title: TRAVEL.flight, color: "#0284c7", letter: "A" },
};

const OPEN_TABS = [
  "https://github.com/takasa5/chrome-command-palette",
  "https://guide.example/",
  "https://air.example/",
  lang === "ja" ? "https://developer.mozilla.org/ja/" : "https://developer.mozilla.org/en-US/",
];
// 仕事 / フロントエンド / ライブラリ のように階層をたどれるようにする。
const NAMES = {
  en: { work: "Work", frontend: "Frontend", libraries: "Libraries", backend: "Backend", infra: "Infrastructure" },
  ja: { work: "仕事", frontend: "フロントエンド", libraries: "ライブラリ", backend: "バックエンド", infra: "インフラ" },
}[lang];
// 値が文字列ならブックマーク、オブジェクトならフォルダ。
interface BookmarkTree {
  [title: string]: string | BookmarkTree;
}
const BOOKMARK_TREE: BookmarkTree = {
  [NAMES.work]: {
    [NAMES.frontend]: {
      [NAMES.libraries]: { React: "https://github.com/facebook/react", "Next.js": "https://github.com/vercel/next.js", Playwright: "https://github.com/microsoft/playwright" },
      "MDN Web Docs": OPEN_TABS[3],
      "Can I use": "https://caniuse.com/",
    },
    [NAMES.backend]: { "Node.js": "https://github.com/nodejs/node", Express: "https://github.com/expressjs/express" },
    [NAMES.infra]: { Kubernetes: "https://github.com/kubernetes/kubernetes" },
  },
};
const collectUrls = (tree: BookmarkTree): string[] => Object.values(tree).flatMap((v) => (typeof v === "string" ? [v] : collectUrls(v)));

const ctx = await chromium.launchPersistentContext(profile, {
  // 既定の headless shell は拡張機能を読み込めない。
  channel: "chromium",
  headless: true,
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, `--lang=${lang}`],
  viewport: { width: 720, height: 470 },
  deviceScaleFactor: 2,
  colorScheme: "dark",
  locale: lang === "ja" ? "ja-JP" : "en-US",
});
const sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent("serviceworker"));
const extId = new URL(sw.url()).host;

await ctx.route(/^https:\/\/\w+\.example\//, (route) => {
  const url = new URL(route.request().url());
  const { title, color, letter } = TRAVEL_PAGES[url.host];
  if (url.pathname === "/favicon.svg") {
    const body = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="${color}"/><text x="16" y="23" font-family="sans-serif" font-size="19" font-weight="700" fill="#fff" text-anchor="middle">${letter}</text></svg>`;
    return route.fulfill({ contentType: "image/svg+xml", body });
  }
  const card = '<div style="height:110px;border-radius:10px;background:#26272d"></div>';
  const body = `<!doctype html><title>${title}</title><link rel="icon" href="/favicon.svg" type="image/svg+xml">
<body style="margin:0;background:#17181c;color:#f0f0f5;font-family:-apple-system,'Hiragino Sans',sans-serif">
<h1 style="margin:0;padding:72px 40px;background:linear-gradient(120deg,${color},#17181c);font-size:30px">${title}</h1>
<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:16px;padding:28px 40px">${card.repeat(6)}</div>`;
  return route.fulfill({ contentType: "text/html; charset=utf-8", body });
});

const settle = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const blank = ctx.pages()[0];

// favicon は開いたことのあるページでしか引けないので、ブックマーク先も一度開く。
for (const url of collectUrls(BOOKMARK_TREE)) {
  await blank.goto(url, { waitUntil: "load", timeout: 30000 }).catch(() => {});
  await settle(800);
}

const tabs: Page[] = [];
for (const url of OPEN_TABS) {
  const page = await ctx.newPage();
  await page.goto(url, { waitUntil: "load", timeout: 30000 }).catch((e) => console.log("goto", url, e.message));
  await settle(1500);
  tabs.push(page);
}
await blank.close();
for (const page of tabs) {
  await page.bringToFront();
  await settle(150);
}

await sw.evaluate(async ([tree]) => {
  const add = async (parentId: string, nodes: BookmarkTree): Promise<void> => {
    for (const [title, value] of Object.entries(nodes)) {
      if (typeof value === "string") await chrome.bookmarks.create({ parentId, title, url: value });
      else await add((await chrome.bookmarks.create({ parentId, title })).id, value);
    }
  };
  await add("1", tree);
  await chrome.storage.sync.set({ siteSearchEngines: [{ keyword: "gh", name: "GitHub", url: "https://github.com/search?q=%s" }] });
}, [BOOKMARK_TREE]);

// compose.ts が読む 1 コマ分の記録。
export interface Frame extends Meta {
  shot: string;
  dur: number;
  tabs: { id?: number; url?: string; title?: string; active: boolean; index: number }[];
}
interface Meta {
  caption?: string;
  keys?: string[];
  event?: "open" | "switch" | "key";
}
const timeline: Frame[] = [];
let n = 0;

async function snap(page: Page, dur: number, meta: Meta = {}) {
  const shot = `${String(n++).padStart(3, "0")}.png`;
  await page.screenshot({ path: join(raw, shot), caret: "initial" });
  const openTabs = await sw.evaluate(() => chrome.tabs.query({}).then((list) => list.map(({ id, url, pendingUrl, title, active, index }) => ({ id, url: url || pendingUrl, title, active, index }))));
  timeline.push({ shot, dur, tabs: openTabs.sort((a, b) => a.index - b.index), ...meta });
}

async function openPalette() {
  const opened = ctx.waitForEvent("page");
  await sw.evaluate(() => chrome.tabs.create({}));
  const page = await opened;
  await page.waitForURL(/palette\.html\?focus/);
  await page.waitForSelector("#results li");
  await settle(400);
  return page;
}

async function type(page: Page, text: string, meta: Meta) {
  for (const char of text) {
    await page.keyboard.type(char);
    await settle(30);
    await snap(page, 0.07, meta);
  }
  // 履歴とブックマークの検索が返るのを待つ。
  await settle(350);
}

async function clear(page: Page) {
  await page.evaluate(() => (document.getElementById("query") as HTMLInputElement).select());
  await page.keyboard.press("Backspace");
  await settle(200);
}

const CAP = {
  en: {
    open: "Replaces the new tab page",
    tab: "Jump straight to an open tab",
    folder: "Browse bookmarks by folder",
    site: "Keyword + Tab for site search",
    meaning: "Find tabs by meaning, not exact words",
  },
  ja: {
    open: "「新しいタブ」を置き換え",
    tab: "開いているタブへすぐ移動",
    folder: "ブックマークをフォルダ階層でたどる",
    site: "キーワード + Tab でサイト内検索",
    meaning: "うろ覚えでもタブが開ける",
  },
}[lang];

// 1. いま見ているページから Cmd+T
const startPage = tabs.at(-1)!;
await startPage.bringToFront();
await settle(300);
await snap(startPage, 0.6, { caption: CAP.open });
let palette = await openPalette();
await snap(palette, 1.0, { caption: CAP.open, keys: ["⌘", "T"], event: "open" });

// 2. タブ移動
await type(palette, "github", { caption: CAP.tab });
await snap(palette, 0.6, { caption: CAP.tab });
await palette.keyboard.press("Enter");
await settle(500);
const repo = tabs[0];
await snap(repo, 0.8, { caption: CAP.tab, keys: ["Enter"], event: "switch" });

// 3. フォルダ階層をたどる
palette = await openPalette();
await snap(palette, 0.45, { caption: CAP.folder, keys: ["⌘", "T"], event: "open" });
await type(palette, NAMES.work.toLowerCase(), { caption: CAP.folder });
await snap(palette, 0.8, { caption: CAP.folder });
await palette.keyboard.press("Enter");
await settle(250);
await snap(palette, 0.9, { caption: CAP.folder, keys: ["Enter"], event: "key" });
await palette.keyboard.press("Enter");
await settle(250);
await snap(palette, 1.2, { caption: CAP.folder, keys: ["Enter"], event: "key" });

// 4. サイト内検索。フォルダから出てから入力する。
await palette.keyboard.press("Backspace");
await palette.keyboard.press("Backspace");
await settle(100);
await clear(palette);
await type(palette, "gh", { caption: CAP.site });
await snap(palette, 0.5, { caption: CAP.site });
await palette.keyboard.press("Tab");
await settle(200);
await snap(palette, 0.35, { caption: CAP.site, keys: ["Tab"], event: "key" });
await type(palette, "playwright", { caption: CAP.site });
await snap(palette, 0.5, { caption: CAP.site });
await palette.keyboard.press("Enter");
await palette.waitForURL(/github\.com\/search/);
await palette.waitForLoadState("load");
await settle(2500);
await snap(palette, 1.8, { caption: CAP.site, keys: ["Enter"], event: "switch" });

// 5. 意味の近いタブ。開いてある航空券のタブを、タイトルにない言葉で探す。
palette = await openPalette();
await snap(palette, 0.45, { caption: CAP.meaning, keys: ["⌘", "T"], event: "open" });
await type(palette, TRAVEL.query, { caption: CAP.meaning });
await palette.locator("#results li", { hasText: TRAVEL.flight }).waitFor();
await snap(palette, 1.2, { caption: CAP.meaning });
// 入力に当たった候補の下に出るので、そこまで選択を動かす。
while (!(await palette.locator('#results li[aria-selected="true"]', { hasText: TRAVEL.flight }).count())) {
  await palette.keyboard.press("ArrowDown");
  await settle(100);
  await snap(palette, 0.5, { caption: CAP.meaning, keys: ["↓"], event: "key" });
}
await palette.keyboard.press("Enter");
await settle(500);
await snap(tabs[2], 1.8, { caption: CAP.meaning, keys: ["Enter"], event: "switch" });

// タブ列に出す favicon を拡張機能のページから読む。
const reader = await ctx.newPage();
await reader.goto(`chrome-extension://${extId}/options.html`);
const favicons = await reader.evaluate(async (urls) => {
  const entries = await Promise.all(urls.map(async (url) => {
    const icon = new URL(chrome.runtime.getURL("/_favicon/"));
    icon.searchParams.set("pageUrl", url);
    icon.searchParams.set("size", "32");
    const blob = await (await fetch(icon)).blob();
    const data = await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.readAsDataURL(blob);
    });
    return [url, data];
  }));
  return Object.fromEntries(entries);
}, [...new Set(timeline.flatMap((f) => f.tabs.map((t) => t.url)))].filter((u): u is string => Boolean(u?.startsWith("http"))));

writeFileSync(join(work, "timeline.json"), JSON.stringify({ extId, favicons, frames: timeline }, null, 1));
console.log("frames", timeline.length, "seconds", timeline.reduce((sum, f) => sum + f.dur, 0).toFixed(1));
console.log(timeline.at(-1)!.tabs.map((t) => `${t.title} | ${t.url}`).join("\n"));
await ctx.close();
rmSync(profile, { recursive: true, force: true });
rmSync(ext, { recursive: true, force: true });
