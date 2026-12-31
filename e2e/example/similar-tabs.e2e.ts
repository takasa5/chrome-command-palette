import assert from "node:assert/strict";
import { after, afterEach, before, describe, test } from "node:test";
import type { Frame, Page } from "playwright-core";
import type { Browser } from "../support/browser.ts";
import { absenceWait, failed, HOST_ORIGIN, launch, pressToClose, saveScreenshot } from "../support/browser.ts";

// 入力の「税金」はどのタイトルにも含まれないので、モデルが動いて初めて出る。
const TITLE = "確定申告書等作成コーナー - 国税庁";
// 開いて閉じ、履歴にだけ残すページ。
const VISITED = "ふるさと納税の寄付の控除";

describe("例ベース", () => {
  describe("意味の近いタブと履歴", () => {
    let browser: Browser;
    let page: Page;
    before(async () => {
      browser = await launch();
      await browser.openPage(TITLE);
      await browser.openPage("子犬のしつけ方");
      await (await browser.openPage(VISITED)).close();
    });
    after(() => browser.close());
    afterEach(async (t) => {
      if (failed(t)) await saveScreenshot(page, "example", t.name);
    });

    const similarRow = (target: Page | Frame, kind = "意味の近いタブ") => target.locator("#results li").filter({ has: target.locator(".kind", { hasText: kind }) });

    test("入力の語を含まないタブが候補の下に出て、選ぶとそのタブへ移る", async () => {
      page = await browser.openPalette();
      await page.keyboard.type("税金");
      await similarRow(page).waitFor();
      assert.deepEqual(await similarRow(page).locator(".title").allTextContents(), [TITLE]);
      // 普段の候補が上に残り、最初に選ばれている行も変わらない。
      assert.equal(await page.locator("#results li").first().getAttribute("aria-selected"), "true");
      // 開いているタブと同じページは、履歴の行には出ない。
      await similarRow(page, "意味の近い履歴").waitFor();
      assert.deepEqual(await page.locator("#results li .title").allTextContents().then((titles) => titles.slice(-2)), [TITLE, VISITED]);

      await page.keyboard.press("ArrowUp");
      await page.keyboard.press("ArrowUp");
      await pressToClose(page, "Enter");
      assert.equal((await browser.activeTab()).title, TITLE);
    });

    test("閉じて履歴にだけ残っているページを選ぶと、そのページを開く", async () => {
      page = await browser.openPalette();
      await page.keyboard.type("税金");
      await similarRow(page, "意味の近い履歴").click();
      await page.waitForURL((url) => url.protocol.startsWith("http"));
      assert.equal(await page.title(), VISITED);
      await page.close();
    });

    // ページに重ねたパレットは iframe の中で動くので、Worker とモデルを読めるかを別に確かめる。
    test("ページに重ねたパレットにも出る", async () => {
      page = await browser.openPage("Host Page", HOST_ORIGIN);
      await browser.openOverlay(page);
      const frame = await browser.overlayFrame(page);
      await frame.locator("#results li").first().waitFor();
      await page.keyboard.type("税金");
      await similarRow(frame).waitFor();
      assert.deepEqual(await similarRow(frame).locator(".title").allTextContents(), [TITLE]);
    });

    test("設定でオフにすると出ない", async () => {
      // オンのときに出るまでの時間を測る。オフでは、それより十分長く待っても出ないことを確かめる。
      page = await browser.openPalette();
      const started = Date.now();
      await page.keyboard.type("税金");
      await similarRow(page).waitFor();
      const shownIn = Date.now() - started;
      await page.close();

      page = await browser.ctx.newPage();
      await page.goto(browser.extensionUrl("options.html"));
      // 図が描かれるのは、設定を読み終えたあと。その前に押すと、読んだ値で元に戻る。
      await page.locator(".similar-preview.on").waitFor();
      await page.getByRole("switch", { name: "意味の近いタブや履歴も探す" }).click();
      await page.locator('[data-saved="similar-tabs"]:not(:empty)').waitFor();

      try {
        page = await browser.openPalette();
        await page.keyboard.type("税金");
        await page.waitForTimeout(absenceWait(shownIn, 1500));
        assert.equal(await similarRow(page).count(), 0);
        assert.equal(await similarRow(page, "意味の近い履歴").count(), 0);
      } finally {
        // あとに足すテストがオフのまま始まらないよう、元に戻す。
        await browser.sw.evaluate(() => chrome.storage.sync.set({ similarTabs: true }));
      }
    });
  });
});
