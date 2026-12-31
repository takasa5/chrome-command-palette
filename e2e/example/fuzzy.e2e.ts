import assert from "node:assert/strict";
import { after, afterEach, before, describe, test } from "node:test";
import type { Page } from "playwright-core";
import type { Browser } from "../support/browser.ts";
import { failed, launch, pressToClose, saveScreenshot } from "../support/browser.ts";

const TITLE = "GitHub - Pull requests";

describe("例ベース", () => {
  describe("打ち間違い", () => {
    let browser: Browser;
    let page: Page;
    before(async () => {
      browser = await launch();
      await browser.openPage(TITLE);
      await browser.openPage("料理のレシピ");
    });
    after(() => browser.close());
    afterEach(async (t) => {
      if (failed(t)) await saveScreenshot(page, "example", t.name);
    });

    test("打ち間違えても Web 検索の行の下にタブが出て、選ぶとそのタブへ移る", async () => {
      page = await browser.openPalette();
      await page.keyboard.type("gihtub");
      // 意味の近いタブとして出た行と取り違えないよう、種類も見る。
      const row = page.locator("#results li", { hasText: TITLE }).filter({ has: page.locator(".kind", { hasText: /^タブ$/ }) });
      await row.waitFor();
      // Enter ですぐ Web 検索できるよう、最初に選ばれているのは検索の行のまま。
      assert.equal(await page.locator('#results li[aria-selected="true"] .title').textContent(), "「gihtub」を検索");

      // 候補の数より多く押しても選ばれなければ、時間切れを待たずに落とす。
      const rows = await page.locator("#results li").count();
      for (let i = 0; (await row.getAttribute("aria-selected")) !== "true"; i++) {
        assert.ok(i < rows, "打ち間違いで出たタブの行を選べない");
        await page.keyboard.press("ArrowDown");
      }
      await pressToClose(page, "Enter");
      assert.equal((await browser.activeTab()).title, TITLE);
    });
  });
});
