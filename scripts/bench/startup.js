// パレットを開いてから最初の候補が描かれるまでの時間を測る。
// ページに重ねる場合は、ショートカット（onCommand）を起こしてから、新しいタブの場合は palette.html?focus を開いてから測る。
// 重ねたパレットは palette-ready を送ってから最初の候補を描くので、ためたキーを渡すまでの時間とほぼ同じになる。
// 使い方: node scripts/bench/startup.js [拡張機能のディレクトリ（既定は extension/）] [回数（既定は 30）]
import { chromium } from "playwright-core";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const ext = resolve(process.argv[2] ?? join(import.meta.dirname, "..", "..", "extension"));
const ROUNDS = Number(process.argv[3] ?? 30);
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
function prepareExtension(dir) {
  cpSync(ext, dir, { recursive: true });
  const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
  manifest.host_permissions = [`${HOST_ORIGIN}/*`];
  writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest, null, 2));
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
    observer.disconnect();
  });
  observer.observe(document, { childList: true, subtree: true });
}

function median(values) {
  const sorted = values.toSorted((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

async function waitFor(fn) {
  const until = Date.now() + 10000;
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() > until) throw new Error("時間内に終わらない");
    await new Promise((r) => setTimeout(r, 5));
  }
}

async function measure(ctx, sw, host, extId) {
  const now = () => sw.evaluate(() => performance.timeOrigin + performance.now());
  const overlay = [];
  const newTab = [];
  // 最初の数回は読み込みのキャッシュが温まっていないので捨てる。
  for (let i = 0; i < ROUNDS + 3; i++) {
    await host.bringToFront();
    const start = await sw.evaluate(async () => {
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      const start = performance.timeOrigin + performance.now();
      chrome.commands.onCommand.dispatch("open-palette", tab);
      return start;
    });
    const frame = await waitFor(() => host.frames().find((f) => f.url().includes("palette.html?overlay")));
    const end = await waitFor(() => frame.evaluate(() => window.__firstRowAt).catch(() => null));
    if (i >= 3) overlay.push(end - start);
    await sw.evaluate(async () => {
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      chrome.commands.onCommand.dispatch("open-palette", tab);
    });
    await host.waitForFunction(() => document.querySelector("command-palette-overlay") === null);
    await waitFor(() => !host.frames().some((f) => f.url().includes("palette.html?overlay")));

    const opened = ctx.waitForEvent("page");
    const start2 = await now();
    await sw.evaluate((url) => chrome.tabs.create({ url }), `chrome-extension://${extId}/palette.html?focus`);
    const page = await opened;
    const end2 = await waitFor(() => page.evaluate(() => window.__firstRowAt).catch(() => null));
    if (i >= 3) newTab.push(end2 - start2);
    await page.close();
  }
  return { overlay: median(overlay), newTab: median(newTab) };
}

const profile = mkdtempSync(join(tmpdir(), "command-palette-bench-"));
const extDir = mkdtempSync(join(tmpdir(), "command-palette-bench-ext-"));
prepareExtension(extDir);
const ctx = await chromium.launchPersistentContext(profile, {
  channel: "chromium",
  // Playwright が入れたものと別の Chromium を使うときは CHROME_PATH で指定する。
  executablePath: process.env.CHROME_PATH || undefined,
  headless: true,
  args: [`--disable-extensions-except=${extDir}`, `--load-extension=${extDir}`, "--host-resolver-rules=MAP * ~NOTFOUND"],
});
try {
  await ctx.route(/^https?:/, fakePage);
  await ctx.addInitScript(recordFirstRow);
  const sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent("serviceworker"));
  const extId = new URL(sw.url()).host;
  const host = ctx.pages()[0] ?? (await ctx.newPage());
  await host.goto(`${HOST_ORIGIN}/`);

  const rows = [];
  rows.push({ state: "タブ 1 枚", ...(await measure(ctx, sw, host, extId)) });

  // タブを増やし、サイト内検索を登録して、favicon を探す履歴も入れる。
  await sw.evaluate(
    async ({ count, engines }) => {
      const { id: windowId } = await chrome.windows.getLastFocused();
      for (let i = 0; i < count; i++) await chrome.tabs.create({ url: `https://example.test/${i}`, active: false, windowId });
      for (const { url } of engines) {
        for (let i = 0; i < 20; i++) await chrome.history.addUrl({ url: url.replace("%s", `q${i}`) });
      }
      await chrome.storage.sync.set({ siteSearchEngines: engines });
    },
    { count: TAB_COUNT, engines: ENGINES },
  );
  rows.push({ state: `タブ ${TAB_COUNT} 枚、サイト内検索 ${ENGINES.length} 件`, ...(await measure(ctx, sw, host, extId)) });

  console.log(`${ROUNDS} 回の中央値（ms）`);
  console.table(rows.map(({ state, overlay, newTab }) => ({ 状態: state, ページに重ねる: overlay.toFixed(1), 新しいタブ: newTab.toFixed(1) })));
} finally {
  await ctx.close();
  rmSync(profile, { recursive: true, force: true });
  rmSync(extDir, { recursive: true, force: true });
}
