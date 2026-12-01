// パレットを開いてから最初の候補が描かれるまでの時間を測る。
// ページに重ねる場合は、ショートカット（onCommand）を起こしてから、新しいタブの場合は palette.html?focus を開いてから測る。
// 重ねたパレットは palette-ready を送ってから最初の候補を描くので、ためたキーを渡すまでの時間とほぼ同じになる。
//
// 使い方: node scripts/bench/startup.js [拡張機能のディレクトリ ...]
//   ディレクトリを省くと extension/ を測る。複数渡すと同じブラウザに全部読み込み、1 回ずつ交互に測る。
//   ブラウザの起動ごとに数 ms〜十数 ms ずれるので、直す前と後を比べるときは両方を一度に渡す。
//   例: git worktree add /tmp/main main && node scripts/bench/startup.js /tmp/main/extension extension
// 「（iframe の中）」「（タブの中）」は、パレットのページを読み込み始めてから最初の候補が描かれるまで。
// 環境変数: ROUNDS（回数。既定は 30）、CHROME_PATH（Playwright が入れたものと別の Chromium を使うとき）
import { chromium } from "playwright-core";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";

const dirs = (process.argv.length > 2 ? process.argv.slice(2) : [join(import.meta.dirname, "..", "..", "extension")]).map((dir) => resolve(dir));
const ROUNDS = Number(process.env.ROUNDS ?? 30);
const WARMUP = 3;
const HOST_ORIGIN = "https://host.test";
const TAB_COUNT = 100;
const ENGINES = [
  { keyword: "gh", name: "GitHub", url: "https://github.com/search?q=%s" },
  { keyword: "mdn", name: "MDN", url: "https://developer.mozilla.org/search?q=%s" },
  { keyword: "yt", name: "YouTube", url: "https://www.youtube.com/results?search_query=%s" },
  { keyword: "wp", name: "Wikipedia", url: "https://ja.wikipedia.org/w/index.php?search=%s" },
  { keyword: "npm", name: "npm", url: "https://www.npmjs.com/search?q=%s" },
];

// 重ねて開けるよう、HOST_ORIGIN の host_permissions を足した写しを読み込む（e2e/support/browser.js と同じ）。
// どの service worker がどのディレクトリのものか分かるよう、名前を番号にする。
function prepareExtension(src, index) {
  const dir = mkdtempSync(join(tmpdir(), "command-palette-bench-ext-"));
  cpSync(src, dir, { recursive: true });
  const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
  manifest.name = `bench-${index}`;
  manifest.host_permissions = [`${HOST_ORIGIN}/*`];
  writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest, null, 2));
  return dir;
}

// 外部サイトにはつながず、どの URL にもタイトルだけのページを返す。
function fakePage(route) {
  return route.fulfill({ contentType: "text/html; charset=utf-8", body: "<!doctype html><title>page</title><h1>page</h1>" });
}

// 拡張機能には手を入れず、最初の候補が描かれた時刻を外から記録する。
function recordFirstRow() {
  if (!location.pathname.endsWith("/palette.html")) return;
  const observer = new MutationObserver(() => {
    if (!document.querySelector("#results li")) return;
    window.__firstRowAt = performance.timeOrigin + performance.now();
    // ページを読み込み始めてからの時間。iframe やタブを作るまでのばらつきを含まない。
    window.__firstRowInPage = performance.now();
    observer.disconnect();
  });
  observer.observe(document, { childList: true, subtree: true });
}

function median(values) {
  const sorted = values.toSorted((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

// 時間内に済まなければ null を返す。まれに記録が取れない回があるので、その回は数えずに続ける。
async function waitFor(fn, timeout = 5000) {
  const until = Date.now() + timeout;
  for (;;) {
    const value = await fn().catch(() => null);
    if (value) return value;
    if (Date.now() > until) return null;
    await new Promise((r) => setTimeout(r, 5));
  }
}

const now = () => performance.timeOrigin + performance.now();

async function toggleOverlay(sw) {
  return sw.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    const start = performance.timeOrigin + performance.now();
    chrome.commands.onCommand.dispatch("open-palette", tab);
    return start;
  });
}

async function measureOverlay(host, { sw, extId }) {
  await host.bringToFront();
  const start = await toggleOverlay(sw);
  const isFrame = (f) => f.url().startsWith(`chrome-extension://`) && f.url().includes("palette.html?overlay");
  const frame = await waitFor(async () => host.frames().find(isFrame));
  const end = frame && (await waitFor(() => frame.evaluate(() => window.__firstRowAt)));
  const inPage = end && (await frame.evaluate(() => window.__firstRowInPage).catch(() => null));
  // 閉じるのも同じ拡張機能に頼む。開けなかったときは、開きかけたものを閉じる。
  if (await host.evaluate(() => document.querySelector("command-palette-overlay") !== null)) {
    await toggleOverlay(sw);
    await host.waitForFunction(() => document.querySelector("command-palette-overlay") === null);
  }
  await waitFor(async () => !host.frames().some(isFrame));
  return end && inPage ? { total: end - start, inPage } : null;
}

async function measureNewTab(ctx, { sw, extId }) {
  const opened = ctx.waitForEvent("page");
  const start = now();
  await sw.evaluate((url) => chrome.tabs.create({ url }), `chrome-extension://${extId}/palette.html?focus`);
  const page = await opened;
  const end = await waitFor(() => page.evaluate(() => window.__firstRowAt));
  const inPage = end && (await page.evaluate(() => window.__firstRowInPage).catch(() => null));
  await page.close();
  return end && inPage ? { total: end - start, inPage } : null;
}

// 拡張機能を 1 つずつ交互に測り、時間とともに速さが変わっても比べられるようにする。
async function measure(ctx, host, extensions) {
  const samples = extensions.map(() => ({ overlay: [], newTab: [], failed: 0 }));
  for (let i = 0; i < ROUNDS + WARMUP; i++) {
    for (const [index, extension] of extensions.entries()) {
      const overlay = await measureOverlay(host, extension);
      const newTab = await measureNewTab(ctx, extension);
      if (i < WARMUP) continue;
      if (overlay === null || newTab === null) samples[index].failed++;
      if (overlay !== null) samples[index].overlay.push(overlay);
      if (newTab !== null) samples[index].newTab.push(newTab);
    }
  }
  const medians = (values, key) => median(values.map((value) => value[key]));
  return samples.map(({ overlay, newTab, failed }) => ({
    overlay: medians(overlay, "total"),
    overlayInPage: medians(overlay, "inPage"),
    newTab: medians(newTab, "total"),
    newTabInPage: medians(newTab, "inPage"),
    failed,
  }));
}

const profile = mkdtempSync(join(tmpdir(), "command-palette-bench-"));
const extDirs = dirs.map(prepareExtension);
const ctx = await chromium.launchPersistentContext(profile, {
  channel: "chromium",
  executablePath: process.env.CHROME_PATH || undefined,
  headless: true,
  args: [`--disable-extensions-except=${extDirs.join(",")}`, `--load-extension=${extDirs.join(",")}`, "--host-resolver-rules=MAP * ~NOTFOUND"],
});
try {
  await ctx.route(/^https?:/, fakePage);
  await ctx.addInitScript(recordFirstRow);
  while (ctx.serviceWorkers().length < dirs.length) await ctx.waitForEvent("serviceworker");
  const extensions = [];
  for (const sw of ctx.serviceWorkers()) {
    const name = await sw.evaluate(() => chrome.runtime.getManifest().name);
    extensions[Number(name.replace("bench-", ""))] = { sw, extId: new URL(sw.url()).host };
  }
  const host = ctx.pages()[0] ?? (await ctx.newPage());
  await host.goto(`${HOST_ORIGIN}/`);

  const rows = [];
  const record = (state, results) => results.forEach((result, index) => rows.push({ state, dir: dirs[index], ...result }));
  record("タブ 1 枚", await measure(ctx, host, extensions));

  // タブを増やし、サイト内検索を登録して、favicon を探す履歴も入れる。
  await extensions[0].sw.evaluate(
    async ({ count, engines }) => {
      const { id: windowId } = await chrome.windows.getLastFocused();
      for (let i = 0; i < count; i++) await chrome.tabs.create({ url: `https://example.test/${i}`, active: false, windowId });
      for (const { url } of engines) {
        for (let i = 0; i < 20; i++) await chrome.history.addUrl({ url: url.replace("%s", `q${i}`) });
      }
    },
    { count: TAB_COUNT, engines: ENGINES },
  );
  for (const { sw } of extensions) await sw.evaluate((engines) => chrome.storage.sync.set({ siteSearchEngines: engines }), ENGINES);
  record(`タブ ${TAB_COUNT} 枚、サイト内検索 ${ENGINES.length} 件`, await measure(ctx, host, extensions));

  console.log(`${ROUNDS} 回の中央値（ms）`);
  console.table(
    rows.map(({ state, dir, overlay, overlayInPage, newTab, newTabInPage, failed }) => ({
      状態: state,
      拡張機能: relative(process.cwd(), dir) || ".",
      ページに重ねる: overlay?.toFixed(1),
      "（iframe の中）": overlayInPage?.toFixed(1),
      新しいタブ: newTab?.toFixed(1),
      "（タブの中）": newTabInPage?.toFixed(1),
      ...(failed ? { 記録できなかった回: failed } : {}),
    })),
  );
} finally {
  await ctx.close();
  rmSync(profile, { recursive: true, force: true });
  extDirs.forEach((dir) => rmSync(dir, { recursive: true, force: true }));
}
