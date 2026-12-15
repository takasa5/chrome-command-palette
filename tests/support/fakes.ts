// テストに渡す偽の Chrome のオブジェクトと候補。関数が読むプロパティだけを書き、残りは型の上で埋まっていることにする。
// 書いたプロパティの型は残すので、テストの中でそのまま読める。
import type { Context } from "../../extension/commands.ts";
import type { TabWithId, WindowWithId } from "../../extension/ids.ts";
import type { Item } from "../../extension/search.ts";

type Fake<Full> = <T extends Partial<Full>>(value: T) => T & Full;
const fake = <Full>(): Fake<Full> => (value) => value as typeof value & Full;

// 拡張機能はタブとウィンドウを id のあるものに絞ってから渡す（ids.ts）ので、偽物も id のある型にする。
export const fakeTab = fake<TabWithId>();
export const fakeWindow = fake<WindowWithId>();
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

// 呼んだ API と引数を順に記録する偽の chrome を置く。responses に "tabs.query" のような名前で返す値を作る関数を書く。
// 書いていない API は undefined を返す。chrome.i18n.getMessage は、指定がなければキーと置き換える値を「key(a,b)」の形で返す。
// 本物と同じく、同期の API（i18n.getMessage、runtime.getURL、イベントの addListener）以外は次のタスクで解決する Promise を返す。
// 返す配列の pending() で、まだ解決していない呼び出しの数が分かる。await し忘れを見つけるのに使う。
// overlapped() は、前の呼び出しが終わる前に呼んだ API の名前を返す。1 つずつ順に呼ぶべき処理で await し忘れを見つけるのに使う。
type ChromeCall = [name: string, ...args: unknown[]];
const SYNC_APIS = new Set(["i18n.getMessage", "runtime.getURL"]);
export function recordChrome(responses: Record<string, (...args: never[]) => unknown> = {}) {
  let pending = 0;
  const overlapped: string[] = [];
  const calls: ChromeCall[] & { pending?: () => number; overlapped?: () => string[] } = [];
  const handlers: Record<string, (...args: never[]) => unknown> = { "i18n.getMessage": (key: string, subs?: string[]) => (subs?.length ? `${key}(${subs.join(",")})` : key), ...responses };
  const api = (path: string[]): unknown =>
    new Proxy(() => {}, {
      get: (_, key) => (key === "then" ? undefined : api([...path, String(key)])),
      apply: (_, __, args: never[]) => {
        const name = path.join(".");
        if (SYNC_APIS.has(name) || name.endsWith("Listener")) return handlers[name]?.(...args);
        calls.push([name, ...args]);
        if (pending > 0) overlapped.push(name);
        pending++;
        return new Promise((resolve, reject) =>
          setTimeout(() => {
            pending--;
            try {
              resolve(handlers[name]?.(...args));
            } catch (error) {
              reject(error);
            }
          }),
        );
      },
    });
  setChrome(api([]) as object);
  // deepEqual で比べられるよう、pending と overlapped は数えないプロパティにする
  return Object.defineProperties(calls, { pending: { value: () => pending }, overlapped: { value: () => overlapped } }) as ChromeCall[] & {
    pending: () => number;
    overlapped: () => string[];
  };
}

// ctx.leave の代わり。渡した値を left に残す。
// API の終わりを待たずに leave すると印を残し、leave の終わりを待たずに抜けると left に何も残らない。
export function recordLeave(calls: { pending: () => number }) {
  const left: (number | null | undefined | string)[] = [];
  const leave = async (id?: number | null) => {
    const busy = calls.pending();
    await new Promise((resolve) => setTimeout(resolve));
    left.push(busy === 0 ? id : "API の終わりを待たずに leave した");
  };
  return { left, leave };
}
