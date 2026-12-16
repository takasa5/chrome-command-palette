import assert from "node:assert/strict";
import { after, afterEach, before, describe, test } from "node:test";
import type { Page } from "playwright-core";
import type { Browser } from "../support/browser.ts";
import { failed, launch, pageUrl, pressToClose, saveScreenshot } from "../support/browser.ts";

describe("例ベース", () => {
  describe("新しいタブで開く", () => {
    let browser: Browser;
    let page: Page;
    before(async () => (browser = await launch()));
    after(() => browser.close());
    afterEach(async (t) => {
      if (failed(t)) await saveScreenshot(page, "example", t.name);
    });

    test("新しいタブで開くと入力欄にフォーカスがある", async () => {
      page = await browser.openPalette();
      assert.equal(await page.evaluate(() => document.activeElement?.id), "query");
    });

    test("タブを検索して Enter でそのタブへ移る", async () => {
      await browser.openPage("Alpha Notes");
      await browser.openPage("Beta Board");
      page = await browser.openPalette();

      await page.keyboard.type("alpha");
      const selected = page.locator('#results li[aria-selected="true"] .title');
      await selected.filter({ hasText: "Alpha Notes" }).waitFor();
      await pressToClose(page, "Enter");

      const active = await browser.activeTab();
      assert.equal(active.title, "Alpha Notes");
    });

    test("Alt を押している間だけ行にキーを出し、Alt+数字で表示中の候補のその番目を実行する", async () => {
      await browser.openPage("Quick One");
      await browser.openPage("Quick Two");
      page = await browser.openPalette();

      await page.keyboard.type("quick");
      const rows = page.locator("#results li").filter({ has: page.locator(".kind", { hasText: /^タブ$/ }) });
      await rows.nth(1).waitFor();
      const second = page.locator("#results li").nth(1);
      assert.equal(await second.locator(".shortcut").textContent(), "Alt+2");
      const title = await second.locator(".title").textContent();
      assert.equal(await second.locator(".shortcut").isVisible(), false);
      await page.keyboard.down("Alt");
      assert.equal(await second.locator(".shortcut").isVisible(), true);
      await page.keyboard.up("Alt");
      assert.equal(await second.locator(".shortcut").isVisible(), false);
      await page.keyboard.down("Alt");
      await pressToClose(page, "Digit2");

      const active = await browser.activeTab();
      assert.equal(active.title, title);
    });

    // パレットを開いたときのタブ一覧のままだと、閉じたタブを選んで「No tab with id」になる。
    test("パレットを開いたあとに開いたタブは候補に出て、閉じたタブは候補から消える", async () => {
      page = await browser.openPalette();
      await page.keyboard.type("gamma");

      // 拡張機能が開いたタブの最初の読み込みは route に届かず、タイトルがホスト名になるので、URL で探す。
      const url = pageUrl("Gamma Later", "https://gamma.example.test");
      const tabId = await browser.sw.evaluate(async (url) => (await chrome.tabs.create({ url, active: false })).id!, url);
      const row = page.locator("#results li", { hasText: "gamma.example.test" }).filter({ has: page.locator(".kind", { hasText: /^タブ$/ }) });
      await row.waitFor();

      await browser.sw.evaluate((tabId) => chrome.tabs.remove(tabId), tabId);
      await row.waitFor({ state: "detached" });
      assert.equal(await page.inputValue("#query"), "gamma");
    });

    // パレットは平らにしたブックマークを持ち続けるので、変わったら読み直さないと古いまま出る。
    test("パレットを開いたあとに足す、名前を変える、移す、消したブックマークが候補に反映される", async () => {
      const folderId = await browser.sw.evaluate(async () => (await chrome.bookmarks.create({ parentId: "1", title: "Stripes" })).id);
      page = await browser.openPalette();
      await page.keyboard.type("zebra");
      const bookmarkRow = (title: string) => page.locator("#results li", { hasText: title }).filter({ has: page.locator(".kind", { hasText: /^ブックマーク$/ }) });

      const id = await browser.sw.evaluate(async () => (await chrome.bookmarks.create({ parentId: "1", title: "Zebra Docs", url: "https://zebra.example.test/" })).id);
      await bookmarkRow("Zebra Docs").waitFor();

      await browser.sw.evaluate((id) => chrome.bookmarks.update(id, { title: "Zebra Guide" }), id);
      await bookmarkRow("Zebra Guide").waitFor();
      await bookmarkRow("Zebra Docs").waitFor({ state: "detached" });

      // フォルダ名で引けるのは、移した先のフォルダ名を読み直したとき。
      await browser.sw.evaluate(([id, folderId]) => chrome.bookmarks.move(id, { parentId: folderId }), [id, folderId]);
      await page.fill("#query", "stripes");
      await bookmarkRow("Zebra Guide").waitFor();

      await browser.sw.evaluate((id) => chrome.bookmarks.remove(id), id);
      await bookmarkRow("Zebra Guide").waitFor({ state: "detached" });
      assert.equal(await page.inputValue("#query"), "stripes");
    });

    test("履歴を選ぶとパレットのタブでそのページを開く", async () => {
      const url = pageUrl("Release Notes", "https://docs.example.test");
      await browser.sw.evaluate((url) => chrome.history.addUrl({ url }), url);
      page = await browser.openPalette();

      await page.keyboard.type("release");
      await page.locator('#results li[aria-selected="true"] .kind', { hasText: "履歴" }).waitFor();
      await page.keyboard.press("Enter");

      await page.waitForURL(url);
      assert.equal(await page.title(), "Release Notes");
    });

    test("履歴の候補で Shift+Delete を押すと、パレットを閉じずに履歴と候補から消す", async () => {
      const url = pageUrl("Forget Me", "https://forget.example.test");
      await browser.sw.evaluate((url) => chrome.history.addUrl({ url }), url);
      page = await browser.openPalette();

      await page.keyboard.type("forget");
      await page.locator('#results li[aria-selected="true"] .kind', { hasText: "履歴" }).waitFor();
      // 消せることに気づけるよう、Shift を押している間だけ、選んだ行に押すキーを出す。
      const hint = page.locator('#results li[aria-selected="true"] .delete-key');
      assert.equal(await hint.isVisible(), false);
      await page.keyboard.down("Shift");
      assert.equal(await hint.isVisible(), true);
      assert.equal(await hint.textContent(), "Shift+Delete 削除");
      await page.keyboard.up("Shift");
      assert.equal(await hint.isVisible(), false);
      await page.keyboard.press("Shift+Delete");

      await page.locator("#results li .subtitle", { hasText: "forget.example.test" }).waitFor({ state: "detached" });
      assert.equal(await page.inputValue("#query"), "forget");
      assert.equal(await page.locator('#results li[aria-selected="true"]').count(), 1);
      const visits = await browser.sw.evaluate((url) => chrome.history.getVisits({ url }), url);
      assert.equal(visits.length, 0);
    });

    // 閉じるのは選んだタブだけで、パレットや直前に見ていたタブは閉じない。
    test("タブの候補で Shift+Delete を押すと、パレットを閉じずにそのタブを閉じて候補から外す", async () => {
      await browser.openPage("Keep Walrus");
      await browser.openPage("Shut Walrus");
      await browser.openPage("Last Seen");
      page = await browser.openPalette();

      await page.keyboard.type("shut walrus");
      await page.locator('#results li[aria-selected="true"] .title', { hasText: "Shut Walrus" }).waitFor();
      // 履歴やブックマークと違い消すのではないので、ヒントは「閉じる」と出す。
      const hint = page.locator('#results li[aria-selected="true"] .delete-key');
      await page.keyboard.down("Shift");
      assert.equal(await hint.textContent(), "Shift+Delete 閉じる");
      await page.keyboard.up("Shift");
      await page.keyboard.press("Shift+Delete");

      // 閉じたタブは「閉じたタブ」の候補として出ることがあるので、タブの候補で見る。
      const tabRow = page.locator("#results li").filter({ has: page.locator(".title", { hasText: /^Shut Walrus$/ }) }).filter({ has: page.locator(".kind", { hasText: /^タブ$/ }) });
      await tabRow.waitFor({ state: "detached" });
      assert.equal(await page.inputValue("#query"), "shut walrus");
      assert.equal(page.isClosed(), false);
      const titles = (await browser.tabs()).map((tab) => tab.title);
      assert.ok(!titles.includes("Shut Walrus"));
      assert.ok(titles.includes("Keep Walrus"));
      assert.ok(titles.includes("Last Seen"));
    });

    // ブックマークは自分で整理したものなので、消しても Ctrl+Z で元のフォルダの同じ位置に戻せる。
    test("ブックマークの候補で Shift+Delete を押すと消し、Ctrl+Z で元の場所に戻す", async () => {
      const { folderId, id } = await browser.sw.evaluate(async () => {
        const folder = await chrome.bookmarks.create({ parentId: "1", title: "Keepsakes" });
        await chrome.bookmarks.create({ parentId: folder.id, title: "First Keep", url: "https://first.example.test/" });
        const bookmark = await chrome.bookmarks.create({ parentId: folder.id, title: "Walrus Notes", url: "https://walrus.example.test/" });
        await chrome.bookmarks.create({ parentId: folder.id, title: "Last Keep", url: "https://last.example.test/" });
        return { folderId: folder.id, id: bookmark.id };
      });
      const children = () => browser.sw.evaluate(async (folderId) => (await chrome.bookmarks.getChildren(folderId)).map(({ title, url }) => ({ title, url })), folderId);
      const before = await children();
      page = await browser.openPalette();

      await page.keyboard.type("walrus");
      await page.locator('#results li[aria-selected="true"] .title', { hasText: "Walrus Notes" }).waitFor();
      await page.keyboard.press("Shift+Delete");

      await page.locator("#results li", { hasText: "Walrus Notes" }).waitFor({ state: "detached" });
      await page.locator("#toast", { hasText: "Ctrl+Z" }).waitFor();
      assert.equal(await page.inputValue("#query"), "walrus");
      assert.equal(await page.locator('#results li[aria-selected="true"]').count(), 1);
      assert.deepEqual(await browser.sw.evaluate((id) => chrome.bookmarks.get(id).then(() => "found", () => "removed"), id), "removed");

      await page.keyboard.press("Control+z");
      await page.locator("#results li", { hasText: "Walrus Notes" }).waitFor();
      assert.deepEqual(await children(), before);
      assert.equal(await page.inputValue("#query"), "walrus");
    });

    // フォルダの中では入ったときの中身を使い回すので、戻したブックマークは読み直さないと出ない。
    test("フォルダの中で消したブックマークは、Ctrl+Z で戻すとフォルダの候補にも戻る", async () => {
      await browser.sw.evaluate(async () => {
        const shelf = await chrome.bookmarks.create({ parentId: "1", title: "Otter Shelf" });
        const folder = await chrome.bookmarks.create({ parentId: shelf.id, title: "Otter Box" });
        await chrome.bookmarks.create({ parentId: folder.id, title: "Otter Diary", url: "https://otter.example.test/" });
        await chrome.bookmarks.create({ parentId: folder.id, title: "Otter Map", url: "https://otter-map.example.test/" });
      });
      page = await browser.openPalette();

      await page.keyboard.type("otter shelf");
      await page.locator('#results li[aria-selected="true"] .title', { hasText: "Otter Box" }).waitFor();
      await page.keyboard.press("Enter");
      await page.locator('#results li[aria-selected="true"] .title', { hasText: "Otter Diary" }).waitFor();
      await page.keyboard.press("Shift+Delete");
      await page.locator("#results li", { hasText: "Otter Diary" }).waitFor({ state: "detached" });

      await page.keyboard.press("Control+z");
      await page.locator("#results li", { hasText: "Otter Diary" }).waitFor();
      assert.equal(await page.locator("#breadcrumb").innerText(), "Otter Box");
    });

    test("タブを閉じるコマンドは直前に見ていたタブを閉じる", async () => {
      await browser.openPage("Keep Page");
      await browser.openPage("Close Me");
      page = await browser.openPalette();

      await page.keyboard.type("close tab");
      await page.locator('#results li[aria-selected="true"] .title', { hasText: /^(Close Tab|タブを閉じる)$/ }).waitFor();
      await pressToClose(page, "Enter");

      const titles = (await browser.tabs()).map((tab) => tab.title);
      assert.ok(!titles.includes("Close Me"));
      assert.ok(titles.includes("Keep Page"));
    });

    // パレットのタブも「閉じたタブ」に記録されるので、それを飛ばしてページを開き直す。
    // パレットかどうかはタブの URL で見分けるので、拡張機能の URL の扱いが変わると壊れる（use_dynamic_url など）。
    test("閉じたタブを開き直すコマンドは、パレットではなく閉じたページを開き直す", async () => {
      const closedPage = await browser.openPage("Closed Page");
      await browser.sw.evaluate(async (url) => {
        const [tab] = await chrome.tabs.query({ url });
        await chrome.tabs.remove(tab.id!);
      }, closedPage.url());
      page = await browser.openPalette();
      await pressToClose(page, "Escape");

      page = await browser.openPalette();
      await page.keyboard.type("reopen");
      await page.locator('#results li[aria-selected="true"] .title', { hasText: /^(Reopen Closed Tab|閉じたタブを開き直す)$/ }).waitFor();
      await pressToClose(page, "Enter");

      // タイトルではなく URL で確かめる。Edge は開き直したタブを読み込む途中で、一時的にタイトルをホスト名にするため。
      const active = await browser.activeTab();
      assert.equal(active.url, pageUrl("Closed Page"));
    });

    // 同じページは履歴にもあるが、閉じたタブとして出し、選ぶと sessions.restore で元のタブを戻す。
    test("最近閉じたタブを検索して Enter で復元する", async () => {
      const closedPage = await browser.openPage("Recently Closed Notes");
      await browser.sw.evaluate(async (url) => {
        const [tab] = await chrome.tabs.query({ url });
        await chrome.tabs.remove(tab.id!);
      }, closedPage.url());

      page = await browser.openPalette();
      await page.keyboard.type("recently closed");
      await page.locator('#results li[aria-selected="true"] .kind', { hasText: "閉じたタブ" }).waitFor();
      await pressToClose(page, "Enter");

      const active = await browser.activeTab();
      assert.equal(active.url, pageUrl("Recently Closed Notes"));
      const titles = (await browser.tabs()).map((tab) => tab.title);
      assert.ok(!titles.includes("コマンドパレット"));
    });
  });
});
