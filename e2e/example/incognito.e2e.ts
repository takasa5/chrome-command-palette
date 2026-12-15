import assert from "node:assert/strict";
import { after, afterEach, before, describe, test } from "node:test";
import type { Page } from "playwright-core";
import type { Browser } from "../support/browser.ts";
import { failed, launch, pressToClose, saveScreenshot } from "../support/browser.ts";

describe("例ベース", () => {
  describe("シークレットウィンドウで開く", () => {
    let browser: Browser;
    let page: Page;
    before(async () => (browser = await launch()));
    after(() => browser.close());
    afterEach(async (t) => {
      if (failed(t)) await saveScreenshot(page, "example", t.name);
    });

    // 開いているページと、そのブラウザコンテキスト。シークレットウィンドウのタブは、シークレットでの実行を許していない拡張機能からは見えないので、CDP で探す。
    async function pages() {
      const session = await browser.ctx.browser()!.newBrowserCDPSession();
      const { targetInfos } = await session.send("Target.getTargets");
      await session.detach();
      return targetInfos.filter((target) => target.type === "page").map(({ url, browserContextId }) => ({ url, browserContextId }));
    }

    // 普通のウィンドウとは別のコンテキスト（シークレット）に開くことは、ブラウザでしか確かめられない。
    test("Ctrl+Shift+Enter で、選んだタブのページをシークレットウィンドウに開き、パレットを閉じる", async () => {
      const target = await browser.openPage("Zebra Target");
      const url = target.url();
      const [normal] = (await pages()).filter((p) => p.url === url);

      page = await browser.openPalette();
      await page.keyboard.type("Zebra Target");
      await page.locator('#results li[aria-selected="true"] .title', { hasText: "Zebra Target" }).waitFor();
      await page.keyboard.down("Control");
      await page.keyboard.down("Shift");
      await pressToClose(page, "Enter");

      let opened: { url: string; browserContextId?: string }[] = [];
      for (const until = Date.now() + 5000; Date.now() < until && opened.length === 0; await new Promise((r) => setTimeout(r, 100))) {
        opened = (await pages()).filter((p) => p.url === url && p.browserContextId !== normal.browserContextId);
      }
      assert.equal(opened.length, 1);
      // 元のタブは閉じずに残す。
      assert.equal(target.isClosed(), false);
    });
  });
});
