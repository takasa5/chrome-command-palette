import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, test, vi } from "vitest";
import { recordChrome } from "./support/fakes.ts";
import { applyTheme, colorScheme, normalizeTheme, syncTheme, themeAttribute } from "../extension/theme.ts";

test("知らない値や未設定はシステムに合わせる", () => {
  assert.equal(normalizeTheme(undefined), "system");
  assert.equal(normalizeTheme("sepia"), "system");
  assert.equal(normalizeTheme(""), "system");
  assert.equal(normalizeTheme("light"), "light");
  assert.equal(normalizeTheme("dark"), "dark");
});

test("color-scheme は選んだテーマだけにし、システムに合わせるときは両方にする", () => {
  assert.equal(colorScheme("system"), "light dark");
  assert.equal(colorScheme("light"), "light");
  assert.equal(colorScheme("dark"), "dark");
  assert.equal(colorScheme("sepia"), "light dark");
});

test("システムに合わせるときは data-theme を付けない", () => {
  assert.equal(themeAttribute("system"), null);
  assert.equal(themeAttribute(undefined), null);
  assert.equal(themeAttribute("light"), "light");
  assert.equal(themeAttribute("dark"), "dark");
});

test("applyTheme は data-theme を付け替え、システムに戻すと外す", () => {
  const root = { dataset: {} } as HTMLElement;
  applyTheme("dark", root);
  assert.equal(root.dataset.theme, "dark");
  applyTheme("light", root);
  assert.equal(root.dataset.theme, "light");
  applyTheme("system", root);
  assert.equal("theme" in root.dataset, false);
});

describe("syncTheme", () => {
  let root: { dataset: Record<string, string> };
  let cache: Map<string, string>;
  let listeners: ((changes: Record<string, chrome.storage.StorageChange>) => void)[];
  let resolveRead: (value: { theme?: string }) => void;

  beforeEach(() => {
    root = { dataset: {} };
    cache = new Map();
    listeners = [];
    vi.stubGlobal("document", { documentElement: root });
    vi.stubGlobal("localStorage", { setItem: (key: string, value: string) => cache.set(key, value) });
    const read = new Promise<{ theme?: string }>((resolve) => (resolveRead = resolve));
    recordChrome({
      "storage.sync.get": () => read,
      "storage.sync.onChanged.addListener": (listener: (typeof listeners)[number]) => listeners.push(listener),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  const change = (changes: Record<string, chrome.storage.StorageChange>) => listeners.forEach((listener) => listener(changes));

  it("保存したテーマを当て、theme-init.ts が読む localStorage の theme に写す", async () => {
    const done = syncTheme();
    resolveRead({ theme: "dark" });
    await done;
    assert.equal(root.dataset.theme, "dark");
    assert.deepEqual([...cache], [["theme", "dark"]]);
  });

  it("読み出しを待つ間に届いた変更を、古い読み出しで上書きしない", async () => {
    const done = syncTheme();
    change({ theme: { newValue: "dark" } });
    resolveRead({ theme: "light" });
    await done;
    assert.equal(root.dataset.theme, "dark");
    assert.equal(cache.get("theme"), "dark");
  });

  it("テーマ以外の変更では当て直さず、あとから届いたテーマの変更は当てる", async () => {
    const done = syncTheme();
    change({ favorites: { newValue: [] } });
    resolveRead({ theme: "light" });
    await done;
    assert.equal(root.dataset.theme, "light");
    change({ theme: { newValue: "system" } });
    assert.equal(root.dataset.theme, undefined);
    assert.equal(cache.get("theme"), "system");
  });
});
