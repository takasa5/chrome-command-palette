import assert from "node:assert/strict";
import { after, afterEach, before, describe, test } from "node:test";
import type { Page } from "playwright-core";
import type { Browser } from "../support/browser.ts";
import { failed, HOST_ORIGIN, launch, pageUrl, pressToClose, pressToCloseOverlay, saveScreenshot } from "../support/browser.ts";

describe("例ベース", () => {
  describe("タブを別のウィンドウへ移す", () => {
    let browser: Browser;
    let page: Page;
    before(async () => (browser = await launch()));
    after(() => browser.close());
    afterEach(async (t) => {
      if (failed(t)) await saveScreenshot(page, "example", t.name);
      // 次のテストが前のテストのウィンドウを移し先に数えないよう、最初のウィンドウだけを残す。
      await browser.sw.evaluate(async () => {
        const [first, ...rest] = await chrome.windows.getAll({ windowTypes: ["normal"] });
        for (const win of rest) if (win.id !== first.id) await chrome.windows.remove(win.id!);
      });
    });

    // 移したタブのウィンドウ、末尾か（ピンはピンの中の末尾か）、ピン、アクティブか、前面のウィンドウ。
    const placeOf = (tabId: number) =>
      browser.sw.evaluate(async (tabId) => {
        const tab = await chrome.tabs.get(tabId);
        const tabs = await chrome.tabs.query({ windowId: tab.windowId, pinned: tab.pinned });
        const focused = await chrome.windows.getLastFocused();
        return { windowId: tab.windowId, last: tab.index === Math.max(...tabs.map((other) => other.index)), pinned: tab.pinned, active: tab.active, focusedWindowId: focused.id };
      }, tabId);

    // 別のウィンドウへ移すとピンが外れる。ブラウザでしか確かめられない。
    test("新しいタブのパレットで、移し先が 1 つなら一覧を出さずに末尾へ移し、ピンを保って移し先を前面に出す", async () => {
      const ids = await browser.sw.evaluate(
        async ({ target, other }) => {
          const [self] = await chrome.windows.getAll({ windowTypes: ["normal"] });
          const tab = await chrome.tabs.create({ windowId: self.id, url: target, pinned: true });
          const win = (await chrome.windows.create({ url: other, focused: false }))!;
          await chrome.windows.update(self.id!, { focused: true });
          return { selfWindowId: self.id!, tabId: tab.id!, otherWindowId: win.id! };
        },
        { target: pageUrl("Pinned Target"), other: pageUrl("Other Window") },
      );

      page = await browser.openPalette(ids.selfWindowId);
      await page.keyboard.type("move tab to another window");
      await page.locator('#results li[aria-selected="true"] .title', { hasText: "Move Tab to Another Window" }).waitFor();
      await pressToClose(page, "Enter");

      assert.deepEqual(await placeOf(ids.tabId), { windowId: ids.otherWindowId, last: true, pinned: true, active: true, focusedWindowId: ids.otherWindowId });
    });

    test("重ねたパレットで、移し先が 2 つ以上なら一覧から選んだウィンドウへ移す", async () => {
      // 拡張機能が開いたタブの最初の読み込みは route に届かずタイトルが付かないことがあるので、Playwright で開いてからウィンドウへ移す。
      await browser.openPage("First Window");
      await browser.openPage("Second Window");
      page = await browser.openPage("Overlay Target", HOST_ORIGIN);
      const ids = await browser.sw.evaluate(async () => {
        // Playwright が開いたページがどのウィンドウに入るかはブラウザによって違う（Edge では最初のウィンドウとは限らない）ので、全部から探す。
        const tabs = await chrome.tabs.query({});
        const target = tabs.find((tab) => tab.title === "Overlay Target")!;
        const one = (await chrome.windows.create({ tabId: tabs.find((tab) => tab.title === "First Window")!.id, focused: false }))!;
        await chrome.windows.create({ tabId: tabs.find((tab) => tab.title === "Second Window")!.id, focused: false });
        await chrome.tabs.update(target.id!, { active: true });
        await chrome.windows.update(target.windowId, { focused: true });
        return { tabId: target.id!, firstWindowId: one.id! };
      });
      await browser.openOverlay(page);
      const frame = await browser.overlayFrame(page);
      await frame.locator("#results li").first().waitFor();

      await page.keyboard.type("move tab to another window");
      await frame.locator('#results li[aria-selected="true"] .title', { hasText: "Move Tab to Another Window" }).waitFor();
      await page.keyboard.press("Enter");
      await frame.locator("#results li .title", { hasText: "Second Window" }).waitFor();
      await frame.locator("#results li .title", { hasText: "First Window" }).waitFor();
      await page.keyboard.type("first");
      await frame.locator('#results li[aria-selected="true"] .title', { hasText: "First Window" }).waitFor();
      assert.equal(await frame.locator("#results li").count(), 1);
      await pressToCloseOverlay(page, "Enter");

      assert.deepEqual(await placeOf(ids.tabId), { windowId: ids.firstWindowId, last: true, pinned: false, active: true, focusedWindowId: ids.firstWindowId });
    });
  });
});
