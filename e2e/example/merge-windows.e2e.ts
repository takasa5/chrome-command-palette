import assert from "node:assert/strict";
import { after, afterEach, before, describe, test } from "node:test";
import type { Page } from "playwright-core";
import type { Browser } from "../support/browser.ts";
import { failed, launch, pageUrl, pressToClose, saveScreenshot } from "../support/browser.ts";

describe("例ベース", () => {
  describe("ウィンドウをまとめる", () => {
    let browser: Browser;
    let page: Page;
    before(async () => (browser = await launch()));
    after(() => browser.close());
    afterEach(async (t) => {
      if (failed(t)) await saveScreenshot(page, "example", t.name);
    });

    // 別のウィンドウへ移すとピンが外れ、タブを 1 つずつ移すとグループが外れる。ブラウザでしか確かめられない。
    test("Merge All Windows で他のウィンドウのタブをピンとグループを保って移し、同じピンは重ねない", async () => {
      const urls = {
        mail: pageUrl("Mail", "https://mail.example.test"),
        chat: pageUrl("Chat", "https://chat.example.test"),
        g1: pageUrl("Group One", "https://g1.example.test"),
        g2: pageUrl("Group Two", "https://g2.example.test"),
        plain: pageUrl("Plain", "https://plain.example.test"),
      };
      const selfWindowId = await browser.sw.evaluate(async (urls) => {
        const [self] = await chrome.windows.getAll({ windowTypes: ["normal"] });
        await chrome.tabs.create({ windowId: self.id, url: urls.mail, pinned: true, active: false });
        const other = (await chrome.windows.create({ url: urls.mail, focused: false }))!;
        await chrome.tabs.update(other.tabs![0].id!, { pinned: true });
        await chrome.tabs.create({ windowId: other.id, url: urls.chat, pinned: true });
        const g1 = await chrome.tabs.create({ windowId: other.id, url: urls.g1 });
        const g2 = await chrome.tabs.create({ windowId: other.id, url: urls.g2 });
        await chrome.tabs.create({ windowId: other.id, url: urls.plain });
        const groupId = await chrome.tabs.group({ tabIds: [g1.id!, g2.id!], createProperties: { windowId: other.id } });
        await chrome.tabGroups.update(groupId, { title: "Work" });
        // 比べる URL が入るまで待つ。
        while ((await chrome.tabs.query({})).some((tab) => !tab.url)) await new Promise((resolve) => setTimeout(resolve, 50));
        return self.id;
      }, urls);

      page = await browser.openPalette(selfWindowId);
      await page.keyboard.type("merge all windows");
      await page.locator('#results li[aria-selected="true"] .title', { hasText: "Merge All Windows" }).waitFor();
      await pressToClose(page, "Enter");

      const result = await browser.sw.evaluate(async () => {
        const windows = await chrome.windows.getAll({ populate: true, windowTypes: ["normal"] });
        const groups = await chrome.tabGroups.query({});
        return { windows: windows.map((win) => win.id), tabs: windows.flatMap((win) => win.tabs!), groups };
      });
      assert.deepEqual(result.windows, [selfWindowId]);
      const pinned = result.tabs.filter((tab) => tab.pinned).map((tab) => tab.url);
      assert.deepEqual(pinned, [urls.mail, urls.chat]);
      const grouped = result.tabs.filter((tab) => tab.groupId !== -1).map((tab) => tab.url);
      assert.deepEqual(grouped, [urls.g1, urls.g2]);
      assert.deepEqual(
        result.groups.map((group) => [group.title, group.windowId]),
        [["Work", selfWindowId]],
      );
      assert.ok(result.tabs.some((tab) => tab.url === urls.plain && !tab.pinned));
    });
  });
});
