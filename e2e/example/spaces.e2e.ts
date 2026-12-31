import assert from "node:assert/strict";
import { after, afterEach, before, describe, test } from "node:test";
import type { Page } from "playwright-core";
import type { Browser } from "../support/browser.ts";
import { HOST_ORIGIN, failed, launch, pageUrl, pressToClose, saveScreenshot } from "../support/browser.ts";

const urls = {
  pin: pageUrl("Pinned", "https://pin.example.test"),
  a: pageUrl("Alpha", "https://a.example.test"),
  b: pageUrl("Beta", "https://b.example.test"),
  c: pageUrl("Gamma", "https://c.example.test"),
  other: pageUrl("Other", "https://other.example.test"),
};

describe("例ベース", () => {
  describe("スペース", () => {
    let browser: Browser;
    let page: Page;
    before(async () => (browser = await launch()));
    after(() => browser.close());
    afterEach(async (t) => {
      if (failed(t) && page && !page.isClosed()) await saveScreenshot(page, "example", t.name);
    });

    // ウィンドウ内のタブの読み書きとグループは、ブラウザでしか確かめられない。開き方（新しいタブ、重ねる）で閉じ方が分かれる。
    test("保存したスペースを開くと、固定したタブを残して今のウィンドウのタブと入れ替え、グループも戻す", async () => {
      const windowId = await browser.sw.evaluate(async (urls) => {
        const [win] = await chrome.windows.getAll({ windowTypes: ["normal"] });
        const [blank] = await chrome.tabs.query({ windowId: win.id });
        await chrome.tabs.create({ windowId: win.id, url: urls.pin, pinned: true });
        const a = await chrome.tabs.create({ windowId: win.id, url: urls.a });
        const b = await chrome.tabs.create({ windowId: win.id, url: urls.b });
        await chrome.tabs.create({ windowId: win.id, url: urls.c });
        await chrome.tabs.remove(blank.id!);
        const groupId = await chrome.tabs.group({ tabIds: [a.id!, b.id!], createProperties: { windowId: win.id } });
        await chrome.tabGroups.update(groupId, { title: "Work", color: "green" });
        while ((await chrome.tabs.query({})).some((tab) => !tab.url)) await new Promise((resolve) => setTimeout(resolve, 50));
        return win.id!;
      }, urls);

      // 保存する。
      page = await browser.openPalette(windowId);
      await page.keyboard.type("save tabs as space");
      await page.locator('#results li[aria-selected="true"] .title', { hasText: "Save Tabs as Space" }).waitFor();
      await page.keyboard.press("Enter");
      await page.locator("#breadcrumb", { hasText: "タブをスペースとして保存" }).waitFor();
      await page.keyboard.type("仕事");
      await page.locator('#results li[aria-selected="true"] .title', { hasText: "「仕事」として保存" }).waitFor();
      await pressToClose(page, "Enter");
      // 拡張機能が開いたタブは route に届かず、タイトルがホスト名になることがある（support/browser.ts）ので、タイトルは比べない。
      type Saved = { name: string; tabs: { url: string; group?: number }[]; groups: unknown[] };
      const [saved, ...rest] = await browser.sw.evaluate(async () => (await chrome.storage.local.get("spaces")).spaces as Saved[]);
      assert.equal(rest.length, 0);
      assert.equal(saved.name, "仕事");
      assert.deepEqual(
        saved.tabs.map((tab) => [tab.url, tab.group]),
        [
          [urls.a, 0],
          [urls.b, 0],
          [urls.c, undefined],
        ],
      );
      assert.deepEqual(saved.groups, [{ title: "Work", color: "green", collapsed: false }]);

      // 別のタブにしてから、ページに重ねたパレットで開く。重ねたページのタブも閉じる。
      const host = await browser.openPage("Host", HOST_ORIGIN);
      await browser.sw.evaluate(async (urls) => {
        const tabs = await chrome.tabs.query({ lastFocusedWindow: true });
        await chrome.tabs.remove(tabs.filter((tab) => !tab.pinned && !tab.url?.startsWith("https://host")).map((tab) => tab.id!));
        await chrome.tabs.create({ url: urls.other, active: false });
      }, urls);
      await browser.openOverlay(host);
      const frame = await browser.overlayFrame(host);
      await host.keyboard.type("仕事");
      await frame.locator('#results li[aria-selected="true"] .title', { hasText: "仕事" }).waitFor();
      await pressToClose(host, "Enter");

      const result = await browser.sw.evaluate(async (windowId) => {
        while ((await chrome.tabs.query({ windowId })).some((tab) => !tab.url)) await new Promise((resolve) => setTimeout(resolve, 50));
        return { tabs: await chrome.tabs.query({ windowId }), groups: await chrome.tabGroups.query({ windowId }) };
      }, windowId);
      assert.deepEqual(
        result.tabs.map((tab) => [tab.url, tab.pinned]),
        [
          [urls.pin, true],
          [urls.a, false],
          [urls.b, false],
          [urls.c, false],
        ],
      );
      assert.deepEqual(
        result.groups.map((group) => [group.title, group.color]),
        [["Work", "green"]],
      );
      const grouped = result.tabs.filter((tab) => tab.groupId === result.groups[0].id).map((tab) => tab.url);
      assert.deepEqual(grouped, [urls.a, urls.b]);
    });

    // 片方のウィンドウだけで開いた、閉じた、移った変更を合わせる。タブとグループの動き方は、ブラウザでしか確かめられない。
    test("同じスペースを開いた 2 つのウィンドウを Sync で揃え、変わっていないタブは読み込み直さず、スペースも上書きする", async () => {
      // 前のテストに頼らないよう、スペースを保存し直し、どのウィンドウでも開いていないことにしてから、新しい 2 つのウィンドウで開く。
      const [windowId, otherWindowId] = await browser.sw.evaluate(async ({ a, b, c, other }) => {
        await chrome.storage.local.set({
          spaces: [{ name: "仕事", tabs: [{ url: a, title: "Alpha", group: 0 }, { url: b, title: "Beta", group: 0 }, { url: c, title: "Gamma" }], groups: [{ title: "Work", color: "green", collapsed: false }] }],
        });
        await chrome.storage.session.remove("spaceWindows");
        return [(await chrome.windows.create({ url: other }))!.id!, (await chrome.windows.create({ url: other }))!.id!];
      }, urls);
      for (const id of [windowId, otherWindowId]) {
        page = await browser.openPalette(id);
        await page.keyboard.type("仕事");
        await page.locator('#results li[aria-selected="true"] .title', { hasText: "仕事" }).waitFor();
        await pressToClose(page, "Enter");
      }
      const read = (id: number) =>
        browser.sw.evaluate(async (windowId) => {
          while ((await chrome.tabs.query({ windowId })).some((tab) => !tab.url || tab.status !== "complete")) await new Promise((resolve) => setTimeout(resolve, 50));
          const groups = await chrome.tabGroups.query({ windowId });
          const tabs = (await chrome.tabs.query({ windowId })).filter((tab) => !tab.pinned);
          return { ids: tabs.map((tab) => tab.id!), tabs: tabs.map((tab) => [tab.url, groups.find((group) => group.id === tab.groupId)?.title]) };
        }, id);
      const [self, other] = [await read(otherWindowId), await read(windowId)];
      assert.deepEqual(self.tabs, [[urls.a, "Work"], [urls.b, "Work"], [urls.c, undefined]]);
      assert.deepEqual(other.tabs, self.tabs);

      // 今のウィンドウでは c を閉じて x をグループの中に開く。もう一方では a から y へ移り、z を開く。
      const [x, y, z] = ["x", "y", "z"].map((name) => pageUrl(name, `https://${name}.example.test`));
      await browser.sw.evaluate(
        async ({ self, other, x, y, z, windowId, otherWindowId }) => {
          await chrome.tabs.remove(self[2]);
          const added = await chrome.tabs.create({ windowId: otherWindowId, url: x, active: false });
          await chrome.tabs.group({ tabIds: [added.id!], groupId: (await chrome.tabs.get(self[0])).groupId });
          await chrome.tabs.update(other[0], { url: y });
          await chrome.tabs.create({ windowId, url: z, active: false });
        },
        { self: self.ids, other: other.ids, x, y, z, windowId, otherWindowId },
      );
      await Promise.all([read(windowId), read(otherWindowId)]);

      page = await browser.openPalette(otherWindowId);
      await page.keyboard.type("sync space");
      await page.locator('#results li[aria-selected="true"] .title', { hasText: "Sync Space Across Windows" }).waitFor();
      await pressToClose(page, "Enter");

      const expected = [[y, "Work"], [urls.b, "Work"], [x, "Work"], [z, undefined]];
      const [selfAfter, otherAfter] = [await read(otherWindowId), await read(windowId)];
      assert.deepEqual(selfAfter.tabs, expected);
      assert.deepEqual(otherAfter.tabs, expected);
      // 残ったタブは、開き直さずに同じタブのまま使う。
      assert.deepEqual(selfAfter.ids.slice(0, 2), self.ids.slice(0, 2));
      assert.deepEqual(otherAfter.ids.slice(0, 2), other.ids.slice(0, 2));
      const saved = await browser.sw.evaluate(async () => (await chrome.storage.local.get("spaces")).spaces as { tabs: { url: string }[] }[]);
      assert.deepEqual(
        saved[0].tabs.map((tab) => tab.url),
        [y, urls.b, x, z],
      );
    });
  });
});
