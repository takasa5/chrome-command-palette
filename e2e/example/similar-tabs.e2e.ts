import assert from "node:assert/strict";
import { after, afterEach, before, describe, test } from "node:test";
import type { Frame, Page } from "playwright-core";
import type { Browser } from "../support/browser.ts";
import { failed, HOST_ORIGIN, launch, pressToClose, saveScreenshot } from "../support/browser.ts";

// 入力の「税金」はどのタイトルにも含まれないので、モデルが動いて初めて出る。
const TITLE = "確定申告書等作成コーナー - 国税庁";

describe("例ベース", () => {
  describe("意味の近いタブ", () => {
    let browser: Browser;
    let page: Page;
    before(async () => {
      browser = await launch();
      await browser.openPage(TITLE);
      await browser.openPage("子犬のしつけ方");
    });
    after(() => browser.close());
    afterEach(async (t) => {
      if (failed(t)) await saveScreenshot(page, "example", t.name);
    });

    const similarRow = (target: Page | Frame) => target.locator("#results li").filter({ has: target.locator(".kind", { hasText: "意味の近いタブ" }) });

    test("入力の語を含まないタブが候補の下に出て、選ぶとそのタブへ移る", async () => {
      page = await browser.openPalette();
      await page.keyboard.type("税金");
      await similarRow(page).waitFor();
      assert.deepEqual(await similarRow(page).locator(".title").allTextContents(), [TITLE]);
      // 普段の候補が上に残り、最初に選ばれている行も変わらない。
      assert.equal(await page.locator("#results li").first().getAttribute("aria-selected"), "true");
      assert.equal(await page.locator("#results li").last().locator(".title").textContent(), TITLE);

      await page.keyboard.press("ArrowUp");
      await pressToClose(page, "Enter");
      assert.equal((await browser.activeTab()).title, TITLE);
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
      page = await browser.ctx.newPage();
      await page.goto(browser.extensionUrl("options.html"));
      // 図が描かれるのは、設定を読み終えたあと。その前に押すと、読んだ値で元に戻る。
      await page.locator(".similar-preview.on").waitFor();
      await page.getByRole("switch", { name: "意味の近いタブも探す" }).click();
      await page.locator('[data-saved="similar-tabs"]:not(:empty)').waitFor();

      page = await browser.openPalette();
      await page.keyboard.type("税金");
      // オンなら 0.2 秒ほどで出る。
      await page.waitForTimeout(1500);
      assert.equal(await similarRow(page).count(), 0);
    });
  });
});
