// 打っている間に、ブックマークと履歴の行がいったん消えてまた出る（ちらつく）回数を数える。
// 拡張機能を読み込んだ Chromium にブックマークと履歴を入れ、パレットで「github」を一定の間隔で打つ。
// 使い方: npm run build のあと node scripts/bench/flicker.ts
import { launch } from "../../e2e/support/browser.ts";

const QUERY = "github";
const INTERVAL_MS = 150;

const browser = await launch();
try {
  await browser.sw.evaluate(async () => {
    for (let i = 0; i < 3; i++) await chrome.bookmarks.create({ title: `github bookmark ${i}`, url: `https://bookmark.test/github/${i}` });
    for (let i = 0; i < 3; i++) await chrome.history.addUrl({ url: `https://github.history.test/${i}` });
  });
  const page = await browser.openPalette();
  await page.waitForTimeout(500);
  const result = await page.evaluate(
    async ({ query, interval }) => {
      const input = document.querySelector<HTMLInputElement>("#query")!;
      const list = document.querySelector<HTMLElement>("#results")!;
      const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
      // 描くたびに、ブックマークと履歴の行が何行あるかを記録する。
      const counts: number[] = [];
      const count = () => [...list.children].filter((li) => /bookmark\.test|history\.test/.test(li.textContent ?? "")).length;
      new MutationObserver(() => counts.push(count())).observe(list, { childList: true });
      for (let i = 1; i <= query.length; i++) {
        input.value = query.slice(0, i);
        input.dispatchEvent(new Event("input", { bubbles: true }));
        await sleep(interval);
      }
      await sleep(500);
      // 一度出た行が減った回数。
      let drops = 0;
      for (let i = 1; i < counts.length; i++) if (counts[i] < counts[i - 1]) drops++;
      return { counts, drops };
    },
    { query: QUERY, interval: INTERVAL_MS },
  );
  console.log(`描いた回数 ${result.counts.length}、ブックマークと履歴の行が減った回数 ${result.drops}`);
  console.log(`描くたびの行数: ${result.counts.join(" ")}`);
} finally {
  await browser.ctx.close();
}
