import assert from "node:assert/strict";
import { after, afterEach, before, describe, test } from "node:test";
import type { Page } from "playwright-core";
import type { Browser } from "../support/browser.ts";
import { failed, HOST_ORIGIN, launch, pageUrl, pressToClose, pressToCloseOverlay, saveScreenshot } from "../support/browser.ts";

describe("例ベース", () => {
  describe("ページに重ねて開く", () => {
    const HOST = HOST_ORIGIN;

    let browser: Browser;
    let page: Page;
    before(async () => (browser = await launch()));
    after(() => browser.close());
    afterEach(async (t) => {
      if (failed(t)) await saveScreenshot(page, "example", t.name);
    });

    const overlayOpen = (page: Page) => page.evaluate(() => document.querySelector("command-palette-overlay") !== null);

    test("重ねたパレットで検索し、Enter でタブへ移る", async () => {
      // 入力しなければ直近の Beta Board が先頭に来るので、検索が効いたかで区別できる。
      await browser.openPage("Alpha Notes");
      await browser.openPage("Beta Board");
      page = await browser.openPage("Host Page", HOST);
      await browser.openOverlay(page);
      const frame = await browser.overlayFrame(page);
      await frame.locator("#results li").first().waitFor();

      await page.keyboard.type("alpha");
      await frame.locator('#results li[aria-selected="true"] .title', { hasText: "Alpha Notes" }).waitFor();
      await pressToCloseOverlay(page, "Enter");

      assert.equal((await browser.activeTab()).title, "Alpha Notes");
    });

    test("ページを開くと見ていたページは残し、隣のタブで開く", async () => {
      const url = pageUrl("Release Notes", "https://docs.example.test");
      await browser.sw.evaluate((url) => chrome.history.addUrl({ url }), url);
      page = await browser.openPage("Reading Page", HOST);
      await browser.openOverlay(page);
      const frame = await browser.overlayFrame(page);
      await frame.locator("#results li").first().waitFor();

      await page.keyboard.type("release");
      await frame.locator('#results li[aria-selected="true"] .kind', { hasText: "履歴" }).waitFor();
      await pressToCloseOverlay(page, "Enter");

      assert.equal(await overlayOpen(page), false);
      assert.equal(page.url(), pageUrl("Reading Page", HOST));
      // 拡張機能が開いたタブは Playwright に遅れて届くことがあるので、page イベントは待たず、chrome.tabs で隣のタブを確かめる。
      const nextTab = async () => {
        const tabs = await browser.tabs();
        return tabs[tabs.findIndex((tab) => tab.url === page.url()) + 1];
      };
      const until = Date.now() + 10000;
      while ((await nextTab())?.url !== url && Date.now() < until) await page.waitForTimeout(50);
      assert.equal((await nextTab())?.url, url);
    });

    test("タブを閉じるコマンドは重ねたページを閉じる", async () => {
      await browser.openPage("Keep Page");
      page = await browser.openPage("Close Me", HOST);
      await browser.openOverlay(page);
      const frame = await browser.overlayFrame(page);
      await frame.locator("#results li").first().waitFor();

      await page.keyboard.type("close tab");
      await frame.locator('#results li[aria-selected="true"] .title', { hasText: /^(Close Tab|タブを閉じる)$/ }).waitFor();
      await pressToClose(page, "Enter");

      const titles = (await browser.tabs()).map((tab) => tab.title);
      assert.ok(titles.includes("Keep Page"));
    });

    test("アドレスバーにフォーカスがあるときは重ねずに隣のタブで開き、Esc で元のページへ戻る", async () => {
      const host = await browser.openPage("Address Bar Page", HOST);
      page = await browser.openPaletteFromAddressBar(host);

      assert.equal(await overlayOpen(host), false);
      const tabs = await browser.tabs();
      const opened = tabs.findIndex((tab) => tab.active);
      assert.equal(tabs[opened]?.url, page.url());
      assert.equal(tabs[opened - 1]?.title, "Address Bar Page");

      await pressToClose(page, "Escape");
      assert.equal((await browser.activeTab()).title, "Address Bar Page");
    });
  });
});
