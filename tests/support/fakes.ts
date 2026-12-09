// テストに渡す偽の Chrome のオブジェクトと候補。関数が読むプロパティだけを書き、残りは型の上で埋まっていることにする。
// 書いたプロパティの型は残すので、テストの中でそのまま読める。
import type { Context, TabWithId } from "../../extension/commands.ts";
import type { Item } from "../../extension/search.ts";

type Fake<Full> = <T extends Partial<Full>>(value: T) => T & Full;
const fake = <Full>(): Fake<Full> => (value) => value as typeof value & Full;

export const fakeTab = fake<chrome.tabs.Tab>();
export const fakeWindow = fake<chrome.windows.Window>();
// ブックマークは子のフォルダやリンクも省いて書けるようにする。
type PartialBookmark = Partial<Omit<chrome.bookmarks.BookmarkTreeNode, "children">> & { children?: PartialBookmark[] };
export const fakeBookmark = <T extends PartialBookmark>(node: T) => node as T & chrome.bookmarks.BookmarkTreeNode;
export const fakeGroup = fake<chrome.tabGroups.TabGroup>();
export const fakeItem = fake<Item>();

// コマンドの run に渡す文脈。タブは読むプロパティだけを書く。
type PartialContext = Partial<Omit<Context, "self" | "windowTabs" | "target" | "nextTarget">> & {
  self?: Partial<chrome.tabs.Tab>;
  windowTabs?: Partial<chrome.tabs.Tab>[];
  target?: Partial<chrome.tabs.Tab> | null;
  nextTarget?: Partial<chrome.tabs.Tab> | null;
};
export const fakeContext = (ctx: PartialContext) => ctx as Context & { target: TabWithId };

// テストで使う chrome の API だけを持つ偽の chrome を置く。
export function setChrome(api: object) {
  globalThis.chrome = api as typeof chrome;
}
