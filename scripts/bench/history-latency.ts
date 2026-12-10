// 履歴が多いときに、打ち終えてからブックマークと履歴の行が出るまでの時間を測る。
// 拡張機能を読み込んだ Chromium に履歴を N 件入れ、パレットで「github」を一定の間隔で打つ。
// 使い方: npm run build のあと node scripts/bench/history-latency.ts（件数は HISTORY_COUNT=60000 のように変えられる）
import { launch } from "../../e2e/support/browser.ts";

const HISTORY_COUNT = Number(process.env.HISTORY_COUNT ?? 20000);
const QUERY = "github";
const INTERVALS = [120, 200];
const WORDS = ["github", "react", "docs", "google", "issue", "pull", "api", "guide", "release", "notes", "typescript", "blog", "wiki", "news", "mail"];

const browser = await launch();
try {
  await browser.sw.evaluate(
    async ({ count, words }) => {
      const chunk = 500;
      for (let i = 0; i < count; i += chunk) {
        await Promise.all(
          Array.from({ length: Math.min(chunk, count - i) }, (_, j) => {
            const k = i + j;
            return chrome.history.addUrl({ url: `https://${words[k % words.length]}.example/${words[(k * 7) % words.length]}/${k}` });
          }),
        );
      }
      await chrome.bookmarks.create({ title: "github bookmark", url: "https://bookmark.test/github" });
    },
    { count: HISTORY_COUNT, words: WORDS },
  );
  // 入れた直後の最初の検索は極端に遅いので、測る前に一度流しておく。
  const single = await browser.sw.evaluate(async (query) => {
    await chrome.history.search({ text: "warmup", startTime: 0, maxResults: 30 });
    const t0 = performance.now();
    await chrome.history.search({ text: query, startTime: 0, maxResults: 30 });
    return Math.round(performance.now() - t0);
  }, QUERY);
  console.log(`履歴 ${HISTORY_COUNT} 件、chrome.history.search 1 回: ${single}ms`);

  const page = await browser.openPalette();
  await page.waitForTimeout(500);
  for (const interval of INTERVALS) {
    const result = await page.evaluate(
      async ({ query, interval }) => {
        const input = document.querySelector<HTMLInputElement>("#query")!;
        const list = document.querySelector<HTMLElement>("#results")!;
        const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
        input.value = "";
        input.dispatchEvent(new Event("input", { bubbles: true }));
        await sleep(1000);
        for (let i = 1; i <= query.length; i++) {
          input.value = query.slice(0, i);
          input.dispatchEvent(new Event("input", { bubbles: true }));
          if (i < query.length) await sleep(interval);
        }
        const t0 = performance.now();
        let bookmark = -1;
        while (!list.textContent!.includes("github.example") && performance.now() - t0 < 10000) {
          if (bookmark < 0 && list.textContent!.includes("bookmark.test")) bookmark = Math.round(performance.now() - t0);
          await sleep(5);
        }
        const history = Math.round(performance.now() - t0);
        return { bookmark: bookmark < 0 ? history : bookmark, history };
      },
      { query: QUERY, interval },
    );
    console.log(`${interval}ms 間隔で打ったとき、最後の打鍵から: ブックマーク ${result.bookmark}ms、履歴 ${result.history}ms`);
  }
} finally {
  await browser.ctx.close();
}
