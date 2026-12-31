// 拡張機能を読み込んだ Chromium を起動し、パレットを操作するための共通処理。
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import type { Frame, Locator, Page, Route } from "playwright-core";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

// npm run build で作った拡張機能（npm run e2e は先にビルドする）
const ext = resolve(import.meta.dirname, "..", "..", "build", "extension");
// E2E_CHANNEL=msedge のように指定すると、Chromium 以外のブラウザでも同じ流れが動くか確かめられる。
const channel = process.env.E2E_CHANNEL || "chromium";
// E2E_EXECUTABLE_PATH を指定すると、playwright-core が求める版の代わりにそのブラウザを使う。
// ブラウザをダウンロードできない環境で、入っている Chromium を使うためのもの。
const executablePath = process.env.E2E_EXECUTABLE_PATH || undefined;
// 失敗した画面はブラウザごとに分けて残す。手元で Chromium と Edge を続けて流したとき、同じテストが両方で落ちても上書きしない。
const output = join(import.meta.dirname, "..", ".output", channel);

// パレットを重ねる先のページの origin。
export const HOST_ORIGIN = "https://host.test";

// activeTab の権限はショートカットを押したときにしか付かず、拡張機能は host_permissions を持たない。
// 重ねて開けるよう、拡張機能を写して HOST_ORIGIN の host_permissions を足したものを読み込む。
function prepareExtension(dir: string) {
  cpSync(ext, dir, { recursive: true });
  const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
  manifest.host_permissions = [`${HOST_ORIGIN}/*`];
  writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest, null, 2));
}

// 外部サイトにはつながず、どの URL にもタイトルだけのページを返す。
// URL の title がそのままページのタイトルになる。
function fakePage(route: Route) {
  const title = new URL(route.request().url()).searchParams.get("title") ?? "page";
  const escaped = title.replace(/[&<>]/g, (c) => `&#${c.charCodeAt(0)};`);
  return route.fulfill({ contentType: "text/html; charset=utf-8", body: `<!doctype html><title>${escaped}</title><h1>${escaped}</h1>` });
}

export const pageUrl = (title: string, origin = "https://example.test") => `${origin}/?title=${encodeURIComponent(title)}`;

export async function launch() {
  const profile = mkdtempSync(join(tmpdir(), "command-palette-e2e-"));
  const extDir = mkdtempSync(join(tmpdir(), "command-palette-e2e-ext-"));
  prepareExtension(extDir);
  const ctx = await chromium.launchPersistentContext(profile, {
    // 既定の headless shell は拡張機能を読み込めない。
    ...(executablePath ? { executablePath } : { channel }),
    headless: true,
    // 画面の文言はブラウザの言語で変わる。テストは日本語の文言で確かめるので、日本語に固定する。
    locale: "ja-JP",
    args: [
      "--lang=ja",
      `--disable-extensions-except=${extDir}`,
      `--load-extension=${extDir}`,
      // 拡張機能が開いたタブの最初の読み込みは route に届かないことがあるので、名前解決を止めて外へ出られなくする。
      "--host-resolver-rules=MAP * ~NOTFOUND",
    ],
  });
  await ctx.route(/^https?:/, fakePage);
  const sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent("serviceworker"));

  const extId = new URL(sw.url()).host;

  // before になかったパレットのタブが現れ、候補が出るのを待つ。
  async function waitForPalette(before: Set<Page>) {
    const until = Date.now() + 10000;
    let page: Page | undefined;
    while (!(page = ctx.pages().find((p) => !before.has(p) && p.url().includes("palette.html?focus")))) {
      if (Date.now() > until) throw new Error("新しいタブにパレットが開かない");
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    await page.waitForSelector("#results li");
    return page;
  }

  // Cmd+Shift+S と同じ処理を起こす。ブラウザのショートカットは Playwright から押せないので、onCommand を直接起こす。
  async function pressShortcut(page: Page) {
    await page.bringToFront();
    await sw.evaluate(async () => {
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      // dispatch は型にない、イベントを起こすための Chrome の内部のメソッド。
      (chrome.commands.onCommand as unknown as { dispatch: (command: string, tab?: chrome.tabs.Tab) => void }).dispatch("open-palette", tab);
    });
  }

  return {
    ctx,
    sw,
    extensionUrl: (path: string) => `chrome-extension://${extId}/${path}`,
    async openPage(title: string, origin?: string) {
      const page = await ctx.newPage();
      await page.goto(pageUrl(title, origin));
      return page;
    },
    // Cmd+T と同じく新しいタブを開き、パレットが表示されるのを待つ。
    // 前に開いたタブが Playwright に遅れて届くことがあるので、次に届いたページではなく、新しく現れたパレットのページを探す。
    // windowId を渡すと、そのウィンドウに開く。
    async openPalette(windowId?: number) {
      const before = new Set(ctx.pages());
      await sw.evaluate((windowId) => chrome.tabs.create(windowId === undefined ? {} : { windowId }), windowId);
      return waitForPalette(before);
    },
    // Cmd+Shift+S と同じく page の上にパレットを重ねる。
    // page は HOST_ORIGIN に置く（prepareExtension を参照）。
    async openOverlay(page: Page) {
      await pressShortcut(page);
      await page.waitForSelector("command-palette-overlay", { state: "attached" });
    },
    // アドレスバーにフォーカスがあるときに Cmd+Shift+S を押したのと同じく、新しいタブにパレットを開く。
    // Playwright はページにいつもフォーカスがあるように見せるので、拡張機能から見える document.hasFocus だけを差し替える。
    // 同じページでそのあと重ねて開けるよう、開いたら元に戻す。
    async openPaletteFromAddressBar(page: Page) {
      await page.bringToFront();
      const tabId = await sw.evaluate(async () => {
        const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
        await chrome.scripting.executeScript({ target: { tabId: tab!.id! }, func: () => void (document.hasFocus = () => false) });
        return tab!.id!;
      });
      const before = new Set(ctx.pages());
      try {
        await pressShortcut(page);
        return await waitForPalette(before);
      } finally {
        await sw.evaluate((tabId) => chrome.scripting.executeScript({ target: { tabId }, func: () => void Reflect.deleteProperty(document, "hasFocus") }), tabId);
      }
    },
    // 重ねたパレットの iframe。閉じた Shadow DOM の中にあるので、フレームの一覧から探す。
    overlayFrame: (page: Page): Promise<Frame> => findFrame(page, (f) => f.url().includes("palette.html?overlay"), "重ねたパレットの iframe が現れない"),
    tabs: () => sw.evaluate(() => chrome.tabs.query({ lastFocusedWindow: true })),
    activeTab: () => sw.evaluate(async () => (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0]),
    // タブの URL が入る（complete なら読み込みも終わる）まで待つ。windowId を省くとすべてのウィンドウ。
    // Service Worker の中で待つと期限がなくテスト全体の時間切れまで止まるので、ここで期限つきに待つ。
    tabsLoaded: (windowId?: number, { complete = false } = {}) =>
      eventually(async () => {
        const tabs = await sw.evaluate((windowId) => chrome.tabs.query(windowId === undefined ? {} : { windowId }), windowId);
        assert.deepEqual(
          tabs.filter((tab) => !tab.url || (complete && tab.status !== "complete")).map((tab) => [tab.id, tab.url, tab.status]),
          [],
          "読み込みが終わらないタブがある",
        );
      }, 10000),
    // ctx.close() だけではブラウザは閉じても一時フォルダが残るので、必ずこれで閉じる。
    async close() {
      await ctx.close();
      rmSync(profile, { recursive: true, force: true });
      rmSync(extDir, { recursive: true, force: true });
    },
    // await using で受けると、スコープを抜けるときに close する。
    async [Symbol.asyncDispose]() {
      await this.close();
    },
  };
}

export type Browser = Awaited<ReturnType<typeof launch>>;

// 開いているパレット。新しいタブならそのページ、重ねたときは iframe と、キーを受けるページ。
export interface Palette {
  frame: Page | Frame;
  page: Page;
  keyboard: Page["keyboard"];
}

// 条件に合うフレームが現れるのを待つ。現れなければ、テスト全体の時間切れを待たずに message で落とす。
export async function findFrame(page: Page, match: (frame: Frame) => boolean, message: string, timeout = 10000): Promise<Frame> {
  const until = Date.now() + timeout;
  for (;;) {
    const frame = page.frames().find(match);
    if (frame) return frame;
    if (Date.now() > until) throw new Error(message);
    await page.waitForTimeout(50);
  }
}

// check が通るまで、timeout ミリ秒まで繰り返す。通らなければ最後のエラーで落とす。
export async function eventually<T>(check: () => Promise<T>, timeout = 5000): Promise<T> {
  const until = Date.now() + timeout;
  for (;;) {
    try {
      return await check();
    } catch (error) {
      if (Date.now() > until) throw error;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
}

// 機能が動いているときに、目的のものが画面に表示されるまでにかかった時間。measureShown だけが作る。
// 表示されないことを確認する assertAbsent はこれを必ず受け取るので、先にこの時間を測らないと確認を書けない。
declare const shown: unique symbol;
export type Shown = number & { readonly [shown]: true };

// show（目的のものを表示させる操作をして、表示されるまで待つ処理）にかかった時間を測る。
export async function measureShown(show: () => Promise<unknown>): Promise<Shown> {
  const started = Date.now();
  await show();
  return (Date.now() - started) as Shown;
}

// locators がどれも画面に表示されないことを確認する。待つ時間を固定すると、遅い環境では、バグで表示されるはずのものが
// まだ表示されていないうちに確認が終わり、バグがあるのにテストが通ってしまう。そこで、機能が動いているときに
// 表示されるまでの時間（shownIn）の 5 倍、少なくとも minimum ミリ秒待ってから確認する。
// それより遅れて表示されるバグは見逃す。
export async function assertAbsent(locators: Locator[], shownIn: Shown, minimum = 1000) {
  await locators[0]?.page().waitForTimeout(Math.max(minimum, shownIn * 5));
  for (const locator of locators) assert.equal(await locator.count(), 0, `表示されないはずのものが表示された: ${locator.toString()}`);
}

// afterEach で、終わったテストが失敗したか。Node は t.passed を渡すが、@types/node の型にはまだない。
export const failed = (t: object) => !(t as { passed?: boolean }).passed;

// page を閉じるキーを押す。press は keydown と keyup を続けて送るので、keydown で閉じると keyup が閉じたページに届いて失敗する。
// 押すだけにして、閉じたのを待つ。
export async function pressToClose(page: Page, key: string) {
  const closed = page.waitForEvent("close");
  await page.keyboard.down(key).catch((e: unknown) => {
    if (!page.isClosed()) throw e;
  });
  await closed;
}

// 重ねたパレットを閉じるキーを押す。パレットは keydown の処理の途中で閉じるよう頼むので、
// keydown の応答より先に iframe が外れると、keydown も keyup も返ってこないことがある。
// keydown は応答を待たずに送り、iframe が外れてからページで離す。
export async function pressToCloseOverlay(page: Page, key: string) {
  page.keyboard.down(key).catch(() => {});
  await page.waitForFunction(() => document.querySelector("command-palette-overlay") === null);
  await page.keyboard.up(key);
}

// 失敗したときの画面を e2e/.output/<channel>/<group>/<name>.png に残し、CI の artifact から見られるようにする。
export async function saveScreenshot(page: Page | undefined, group: string, name: string) {
  if (!page || page.isClosed()) return;
  mkdirSync(join(output, group), { recursive: true });
  await page.screenshot({ path: join(output, group, `${name}.png`) });
}
