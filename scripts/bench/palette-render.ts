// パレットの描画の速さを測る。拡張機能を読み込んだ Chromium で、候補が 30 件ほど出る状態を作り、
// 1 文字打ったときと矢印キーを 1 回押したときに、イベントの処理と、そのあとの style・レイアウトの時間を出す。
// 使い方: node scripts/bench/palette-render.ts
import { launch } from "../../e2e/support/browser.ts";

const ROUNDS = 40;
const BOOKMARK_COUNT = 25;
const TAB_COUNT = 10;

const median = (xs: number[]) => {
  const sorted = [...xs].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
};

const browser = await launch();
try {
  await browser.sw.evaluate(async (count) => {
    const folder = await chrome.bookmarks.create({ title: "Bench" });
    for (let i = 0; i < count; i++) {
      await chrome.bookmarks.create({ parentId: folder.id, title: `git bench ${i}`, url: `https://example.test/git/${i}` });
    }
  }, BOOKMARK_COUNT);
  for (let i = 0; i < TAB_COUNT; i++) {
    await browser.sw.evaluate((url) => chrome.tabs.create({ url, active: false }), `https://example.test/tab/${i}?title=git%20tab%20${i}`);
  }

  const page = await browser.openPalette();
  await page.waitForTimeout(300);

  const result = await page.evaluate(
    async ({ rounds }) => {
      const input = document.querySelector<HTMLInputElement>("#query")!;
      const list = document.querySelector<HTMLElement>("#results")!;
      const wait = () => new Promise((resolve) => setTimeout(resolve, 150));
      const timeTyping = [];
      const timeArrow = [];
      let rows = 0;
      for (let i = 0; i < rounds; i++) {
        // 1 文字打つ。sync な部分（コマンドとタブの描画）と、そのあとの style・レイアウトを測る。
        input.value = i % 2 === 0 ? "g" : "gi";
        let t0 = performance.now();
        input.dispatchEvent(new Event("input", { bubbles: true }));
        list.offsetHeight;
        timeTyping.push(performance.now() - t0);
        await wait();
        rows = list.children.length;
        // 矢印キーを 1 回押す。
        t0 = performance.now();
        input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
        list.offsetHeight;
        timeArrow.push(performance.now() - t0);
        await wait();
      }
      return { timeTyping, timeArrow, rows };
    },
    { rounds: ROUNDS },
  );

  const report = {
    rows: result.rows,
    typingMedianMs: Number(median(result.timeTyping).toFixed(2)),
    arrowMedianMs: Number(median(result.timeArrow).toFixed(2)),
  };
  console.log(JSON.stringify(report));
} finally {
  await browser.close();
}
