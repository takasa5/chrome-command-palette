// generated/paths.json の操作列を実物のパレットで再生する（グラフベーステスト）。
// 1 操作ごとに、画面がモデルの状態と一致すること、コンソールにエラーが出ていないことを確かめる。
// E2E_PATHS にファイルを渡すと、その操作列を使う（npm run e2e:walk が乱数で作ったもの）。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, describe, test } from "node:test";
import { HOST_ORIGIN, launch, pageUrl, saveScreenshot } from "../support/browser.ts";
import { ACTIONS as LABELS, describeState } from "./scripts/labels.ts";
import type { Action, ModelState } from "./scripts/labels.ts";
import type { Browser, Palette } from "../support/browser.ts";
import type { Page } from "playwright-core";

const paths: (ModelState & { action: Action })[][] = JSON.parse(readFileSync(process.env.E2E_PATHS ?? new URL("./generated/paths.json", import.meta.url), "utf8"));

// モデルの前提にするブラウザの中身。閉じた状態では、毎回このタブだけが残る。
const ALPHA = pageUrl("Alpha Notes");
// 重ねる先のページ。
const HOST = pageUrl("Host Page", HOST_ORIGIN);
// 履歴から開いたページは、次の経路の前に閉じると「閉じたタブ」の候補になり、履歴の候補には出なくなる。
// 選ぶたびに、まだ開いていない履歴のページを足し、そのページだけに当たる語で選ぶ。
let historyCount = 0;
const SITE = { keyword: "gh", name: "GitHub", url: "https://github.com/search?q=%s" };
const FOLDERS = { Work: { Docs: { Specs: { Guide: pageUrl("Guide", "https://docs.example.test") } } } };
// グループに入れるときに付ける名前。
const GROUP = "Work";
// フォルダに入るときに打つ文字。名前を打つと直下のフォルダが出るので、Docs には親の work で入る。
const FOLDER_QUERIES: Record<string, string> = { Docs: "work", Specs: "specs" };

let browser: Browser;
let host: Page;
// 今開いているパレット。新しいタブならそのページ、重ねたときは iframe と、キーを受けるページ。
let palette: Palette | null = null;
const errors: string[] = [];

before(async () => {
  browser = await launch();
  browser.ctx.on("console", (message) => {
    if (message.type() === "error") errors.push(`${message.text()} (${message.location().url})`);
  });
  browser.ctx.on("weberror", (error) => errors.push(error.error().message));
  await browser.sw.evaluate(
    async ({ folders, site }) => {
      // フォルダは入れ子のオブジェクト、リンクは URL の文字列。
      type Nodes = { [title: string]: string | Nodes };
      const add = async (parentId: string, nodes: Nodes) => {
        for (const [title, value] of Object.entries(nodes)) {
          if (typeof value === "string") await chrome.bookmarks.create({ parentId, title, url: value });
          else await add((await chrome.bookmarks.create({ parentId, title })).id, value);
        }
      };
      await add("1", folders);
      await chrome.storage.sync.set({ siteSearchEngines: [site] });
    },
    { folders: FOLDERS, site: SITE },
  );
  await browser.openPage("Alpha Notes");
  host = await browser.openPage("Host Page", HOST_ORIGIN);
});
after(() => browser.close());

const overlayOpen = () => host.evaluate(() => document.querySelector("command-palette-overlay") !== null);

// パレットを閉じるキーは keydown だけを送り、その応答も待たない。パレットは keydown の処理の途中で閉じるよう頼むので、
// 応答より先にタブや iframe が消えると、keydown も keyup も返ってこなかったり失敗したりする。
// 閉じたかどうかは expectState が確かめる。押したままのキーは、閉じたのを確かめてから残っているページで離す。
let heldKey: { page: Page; key: string } | null = null;
function closeWith(key: string) {
  const { page } = palette!;
  page.keyboard.down(key).catch(() => {});
  heldKey = { page, key };
}

// 閉じた状態を毎回同じにする。用意したタブだけを残し、重ねる先のページを前に出す。
async function resetBrowser() {
  if (heldKey && !heldKey.page.isClosed()) await heldKey.page.keyboard.up(heldKey.key);
  heldKey = null;
  // Playwright がまだ見つけていないタブも閉じるよう、chrome.tabs で片付ける。
  // グループに入れたタブもグループから外す。
  await browser.sw.evaluate(async (keep) => {
    const tabs = await chrome.tabs.query({});
    await chrome.tabs.remove(tabs.filter((tab) => !keep.includes((tab.url || tab.pendingUrl)!)).map((tab) => tab.id!));
    const grouped = tabs.filter((tab) => keep.includes((tab.url || tab.pendingUrl)!) && tab.groupId !== -1).map((tab) => tab.id!);
    if (grouped.length > 0) await chrome.tabs.ungroup(grouped as [number, ...number[]]);
  }, [ALPHA, HOST]);
  if (await overlayOpen()) await host.reload();
  await host.bringToFront();
  palette = null;
}

const selected = () => palette!.frame.locator('#results li[aria-selected="true"]');

async function clearQuery() {
  if (!(await palette!.frame.locator("#query").inputValue())) return;
  await palette!.keyboard.press("ControlOrMeta+a");
  await palette!.keyboard.press("Backspace");
}

// 入力を打ち直し、目当ての候補が選ばれてから Enter を押す。closes なら、Enter でパレットが閉じる。
async function pick(text: string, { title, kind, closes = false }: { title?: string; kind?: string; closes?: boolean }) {
  await clearQuery();
  await palette!.keyboard.type(text);
  const row = selected();
  if (title) await row.locator(".title", { hasText: new RegExp(`^${title}$`) }).waitFor();
  if (kind) await row.locator(".kind", { hasText: kind }).waitFor();
  if (closes) await closeWith("Enter");
  else await palette!.keyboard.press("Enter");
}

// モデルの操作名ごとの、実物での操作。next は操作の後のモデルの状態。
const ACTIONS: Record<Action, (next: ModelState) => unknown> = {
  init: async () => {},
  openNewTab: async () => {
    const page = await browser.openPalette();
    palette = { frame: page, page, keyboard: page.keyboard };
  },
  openOverlay: async () => {
    await browser.openOverlay(host);
    const frame = await browser.overlayFrame(host);
    await frame.locator("#results li").first().waitFor();
    palette = { frame, page: host, keyboard: host.keyboard };
  },
  openFromAddressBar: async () => {
    const page = await browser.openPaletteFromAddressBar(host);
    palette = { frame: page, page, keyboard: page.keyboard };
  },
  clearQuery,
  enterFolder: (next) => pick(FOLDER_QUERIES[next.folders.at(-1)!], { title: next.folders.at(-1) }),
  exitFolder: () => palette!.keyboard.press("Backspace"),
  enterCommandScope: () => palette!.keyboard.press("Tab"),
  enterSiteScope: async () => {
    await clearQuery();
    await palette!.keyboard.type(SITE.keyword);
    await palette!.frame.locator("#breadcrumb", { hasText: `Tab で ${SITE.name} を検索` }).waitFor();
    await palette!.keyboard.press("Tab");
  },
  enterGroupScope: () => pick("group tab", { title: "Group Tab" }),
  exitScope: () => palette!.keyboard.press("Backspace"),
  // 押しても何も変わらないこと。画面がモデルの状態（押す前と同じ）のままかを expectState が確かめる。
  ignoredBackspace: () => palette!.keyboard.press("Backspace"),
  ignoredTab: () => palette!.keyboard.press("Tab"),
  escape: () => closeWith("Escape"),
  switchTab: () => pick("alpha", { title: "Alpha Notes", closes: true }),
  openHistory: async () => {
    const slug = `release-${String(++historyCount).padStart(4, "0")}`;
    await browser.sw.evaluate((url) => chrome.history.addUrl({ url }), pageUrl("Release Notes", `https://${slug}.docs.example.test`));
    await pick(slug, { kind: "履歴", closes: true });
  },
  openBookmark: () => pick("guide", { title: "Guide", closes: true }),
  // パレットが残ることは expectState が確かめる。ここでは、ブックマークのページが今のウィンドウにバックグラウンドで開いたことを確かめる。
  openBookmarkInBackground: async () => {
    const before = (await browser.sw.evaluate((url) => chrome.tabs.query({ url }), FOLDERS.Work.Docs.Specs.Guide)).length;
    await clearQuery();
    await palette!.keyboard.type("guide");
    await selected().locator(".title", { hasText: /^Guide$/ }).waitFor();
    await palette!.keyboard.press("ControlOrMeta+Enter");
    await eventually(async () => {
      const tabs = await browser.sw.evaluate((url) => chrome.tabs.query({ url }), FOLDERS.Work.Docs.Specs.Guide);
      assert.equal(tabs.length, before + 1, "ブックマークのページが開いていない");
      assert.ok(tabs.every((tab) => !tab.active), "ブックマークのページが前に出ている");
      const self = await browser.activeTab();
      assert.equal(tabs.at(-1)?.windowId, self.windowId, "今のウィンドウに開いていない");
    });
  },
  runSiteSearch: async () => {
    await palette!.keyboard.type("playwright");
    await selected().locator(".title", { hasText: "「playwright」を検索" }).waitFor();
    await closeWith("Enter");
  },
  // 対象のタブ（新しいタブでも重ねたときも、重ねる先のページ）が、付けた名前のグループに入ることまで確かめる。
  // パレット自身のタブを入れてしまうと、閉じたときにグループごと消えるので、ここで確かめないと気付けない。
  groupTab: async () => {
    await palette!.keyboard.type(GROUP);
    await selected().locator(".title", { hasText: `「${GROUP}」グループを作る` }).waitFor();
    await closeWith("Enter");
    await eventually(async () => {
      const titles = await browser.sw.evaluate(async (url) => {
        const tabs = await chrome.tabs.query({ url });
        return Promise.all(tabs.map(async (tab) => (tab.groupId === -1 ? null : (await chrome.tabGroups.get(tab.groupId!)).title)));
      }, HOST);
      assert.deepEqual(titles, [GROUP], "重ねる先のページが名前を付けたグループに入っていない");
    });
  },
};

// モデルの状態から、画面に出るはずの入力欄と、上のパンくずの表示。開いている間は、いつも入力欄にフォーカスがある。
function expectedScreen({ folders, scope, query }: ModelState) {
  let breadcrumb = folders.join(" / ");
  if (scope === "commands") breadcrumb = "コマンド";
  else if (scope === SITE.keyword) breadcrumb = `${SITE.name} を検索`;
  else if (scope === "group") breadcrumb = "新しいグループの名前";
  else if (query === SITE.keyword) breadcrumb = `Tab で ${SITE.name} を検索`;
  return { query, breadcrumb, focused: true };
}

const screen = () =>
  palette!.frame.evaluate(() => {
    // 絞り込みのアイコンを除いた文字だけを比べる。
    const breadcrumb = document.getElementById("breadcrumb")!;
    const text = [...breadcrumb.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE).map((node) => node.textContent).join("");
    const input = document.getElementById("query") as HTMLInputElement;
    return { query: input.value, breadcrumb: breadcrumb.hidden ? "" : text, focused: document.hasFocus() && document.activeElement === input };
  });

async function eventually<T>(check: () => Promise<T>, timeout = 5000): Promise<T> {
  const until = Date.now() + timeout;
  for (;;) {
    try {
      return await check();
    } catch (error) {
      if (Date.now() > until) throw error;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
}

async function expectState(state: ModelState) {
  if (state.mode === "closed") {
    await eventually(async () => {
      const tabs = await browser.sw.evaluate(() => chrome.tabs.query({}));
      assert.deepEqual(tabs.map((tab) => tab.url || tab.pendingUrl).filter((url) => url!.includes("palette.html")), [], "パレットのタブが残っている");
      assert.equal(await overlayOpen(), false, "重ねたパレットが残っている");
    });
    await resetBrowser();
  } else {
    await eventually(async () => assert.deepEqual(await screen(), expectedScreen(state)));
  }
  assert.deepEqual(errors, [], "コンソールにエラーが出た");
}

// 1 操作が止まったときに、経路全体の時間切れではなく、どの操作で止まったかが分かるようにする。
const STEP_TIMEOUT = 15000;

// 結果は「グラフベース › 経路 › 操作」の入れ子で出す。操作の行は「操作 → 操作の後のモデルの状態」。
describe("グラフベース", () => {
  paths.forEach((steps, index) => {
    const name = `経路 ${index + 1}`;
    test(`${name}（${steps.length - 1} 操作）`, async (t) => {
      await resetBrowser();
      errors.length = 0;
      for (const [i, { action, ...state }] of steps.entries()) {
        let done = false;
        await t.test(`${i}. ${LABELS[action]} → ${describeState(state)}`, { timeout: STEP_TIMEOUT }, async () => {
          await ACTIONS[action](state);
          await expectState(state);
          done = true;
        });
        // 失敗したら残りの操作は前提が崩れているので進めない。
        if (!done) {
          await saveScreenshot(palette?.page ?? host, "graph", `${name}-${i}`);
          return;
        }
      }
      // 開いたまま終わった経路は閉じて、次の経路に持ち越さない。
      if (palette) closeWith("Escape");
    });
  });
});
