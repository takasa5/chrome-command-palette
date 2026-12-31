import assert from "node:assert/strict";
import { after, afterEach, before, describe, test } from "node:test";
import type { Page } from "playwright-core";
import type { Browser } from "../support/browser.ts";
import { failed, launch, saveScreenshot } from "../support/browser.ts";

describe("例ベース", () => {
  describe("入力の続きの予測", () => {
    let browser: Browser;
    let page: Page;
    before(async () => {
      browser = await launch();
      await browser.openPage("Zebra Crossing Rules");
    });
    after(() => browser.close());
    afterEach(async (t) => {
      if (failed(t)) await saveScreenshot(page, "example", t.name);
    });

    const prediction = (text: string) => page.locator("#prediction", { hasText: new RegExp(`^${text}$`) }).waitFor({ state: text ? "visible" : "attached" });
    const query = () => page.locator("#query").inputValue();

    test("続きが見え、Tab と → で入力に足せる。カーソルが途中にあるときは足さない", async () => {
      page = await browser.openPalette();
      await page.keyboard.type("zebra");
      await prediction(" crossing");
      assert.equal(await query(), "zebra", "確定する前の予測が入力に入っている");

      await page.keyboard.press("ArrowLeft");
      await prediction("");
      await page.keyboard.press("Tab");
      await page.keyboard.press("ArrowRight");
      assert.equal(await query(), "zebra");

      await prediction(" crossing");
      await page.keyboard.press("Tab");
      assert.equal(await query(), "zebra crossing");
      await prediction(" rules");
      await page.keyboard.press("ArrowRight");
      assert.equal(await query(), "zebra crossing rules");
      await page.locator('#results li[aria-selected="true"] .title', { hasText: "Zebra Crossing Rules" }).waitFor();
    });
  });
});
