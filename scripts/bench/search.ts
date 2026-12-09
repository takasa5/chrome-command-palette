// 検索の速さを測る。ダミーのブックマーク、タブ、履歴で、ブックマークを平らにする処理と rankResults の時間を出す。
// 使い方: node scripts/bench/search.ts
import { performance } from "node:perf_hooks";
import { COMMANDS } from "../../extension/commands.ts";
import { flattenBookmarks, rankResults } from "../../extension/search.ts";
import { fakeBookmark, fakeTab } from "../../tests/support/fakes.ts";
import { translator } from "../../tests/support/i18n.ts";

const t = translator("ja");
const QUERIES = ["g", "git", "github react", "ドキュメ"];
const SIZES = [1000, 5000, 20000];
const ROUNDS = 30;

// 毎回同じデータになるよう、種を固定した乱数を使う。
function random(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 2 ** 32;
    return state / 2 ** 32;
  };
}

const WORDS = ["github", "react", "docs", "ドキュメント", "設計", "google", "issue", "pull", "メモ", "api", "guide", "チュートリアル", "release", "notes", "typescript", "ニュース", "blog", "wiki"];
const HOSTS = ["github.com", "developer.mozilla.org", "example.com", "qiita.com", "zenn.dev", "news.ycombinator.com", "docs.google.com", "ja.react.dev"];

type Random = () => number;

function title(rand: Random, count: number) {
  return Array.from({ length: count }, () => WORDS[Math.floor(rand() * WORDS.length)]).join(" ");
}

function url(rand: Random, i: number) {
  return `https://${HOSTS[Math.floor(rand() * HOSTS.length)]}/${title(rand, 2).replaceAll(" ", "/")}/${i}`;
}

// 標準フォルダの下に、深さ 3 までのフォルダを作り、リンクを散らす。
interface Folder {
  id: string;
  title: string;
  children: (Folder | { id: string; title: string; url: string })[];
}

function bookmarkTree(size: number, rand: Random) {
  const folders: Folder[] = [];
  const bar: Folder = { id: "1", title: "Bookmarks bar", children: [] };
  const other: Folder = { id: "2", title: "Other bookmarks", children: [] };
  let id = 10;
  for (const parent of [bar, other]) {
    for (let i = 0; i < 10; i++) {
      const folder: Folder = { id: String(id++), title: title(rand, 1), children: [] };
      parent.children.push(folder);
      folders.push(folder);
      for (let j = 0; j < 5; j++) {
        const sub: Folder = { id: String(id++), title: title(rand, 2), children: [] };
        folder.children.push(sub);
        folders.push(sub);
      }
    }
  }
  const parents = [bar, other, ...folders];
  for (let i = 0; i < size; i++) {
    parents[Math.floor(rand() * parents.length)].children.push({ id: String(id++), title: title(rand, 3), url: url(rand, i) });
  }
  return [fakeBookmark({ id: "0", title: "", children: [bar, other] })];
}

function tabs(count: number, rand: Random) {
  return Array.from({ length: count }, (_, i) => fakeTab({ id: i + 1, windowId: 1, title: title(rand, 4), url: url(rand, i), ...(i % 5 === 0 ? { groupTitle: title(rand, 1) } : {}) }));
}

function history(count: number, rand: Random) {
  return Array.from({ length: count }, (_, i) => ({ id: String(i), title: title(rand, 4), url: url(rand, i), visitCount: Math.floor(rand() * 20) }));
}

function median(values: number[]) {
  const sorted = values.toSorted((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function time(fn: () => void) {
  const start = performance.now();
  fn();
  return performance.now() - start;
}

const rows: { size: number; flatten: number; ranks: number[] }[] = [];
for (const size of SIZES) {
  const rand = random(size);
  const tree = bookmarkTree(size, rand);
  const sources = { t, commands: COMMANDS, tabs: tabs(200, rand), history: history(30, rand) };
  // 平らにしたブックマークは、パレットが持ち続けるものとして使い回す。
  const bookmarks = flattenBookmarks(tree);
  for (let i = 0; i < 5; i++) for (const query of QUERIES) rankResults(query, { ...sources, bookmarks });
  const flatten = median(Array.from({ length: ROUNDS }, () => time(() => flattenBookmarks(tree))));
  const ranks = QUERIES.map((query) => median(Array.from({ length: ROUNDS }, () => time(() => rankResults(query, { ...sources, bookmarks })))));
  rows.push({ size, flatten, ranks });
}

console.log(`| ブックマーク数 | 平らにする | ${QUERIES.map((q) => `rankResults \`${q}\``).join(" | ")} |`);
console.log(`|---|---|${QUERIES.map(() => "---").join("|")}|`);
for (const { size, flatten, ranks } of rows) {
  console.log(`| ${size.toLocaleString("en")} | ${flatten.toFixed(1)}ms | ${ranks.map((ms) => `${ms.toFixed(1)}ms`).join(" | ")} |`);
}
