// 設定を chrome.storage.sync から読む関数が、保存するときと同じキーで読み、なければ既定値を返すことを確かめる。

import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { recordChrome } from "./support/fakes.ts";
import { defaultFavorites, getFavorites } from "../extension/favorites.ts";
import { getHighlightEnabled } from "../extension/highlight.ts";
import { isJapanese } from "../extension/i18n.ts";
import { getEngines } from "../extension/site-search.ts";
import { SOURCE_SETTINGS, getSourceSettings } from "../extension/sources.ts";
import { getStaleSettings } from "../extension/stale-tabs.ts";
import { getTheme } from "../extension/theme.ts";
import { getNewWindowPins } from "../extension/commands.ts";
import { getSimilarTabsEnabled } from "../extension/similar-tabs.ts";

// keys に渡したキーの値だけを返す storage.sync.get
const storage = (stored: Record<string, unknown>) => ({
  "storage.sync.get": (keys: string | Record<string, unknown>) =>
    typeof keys === "string" ? (keys in stored ? { [keys]: stored[keys] } : {}) : { ...keys, ...Object.fromEntries(Object.keys(keys).filter((key) => key in stored).map((key) => [key, stored[key]])) },
});

describe("お気に入り", () => {
  it("保存したお気に入りを読む", async () => {
    const favorites = [{ title: "A", url: "https://a.test/", keywords: [] }];
    recordChrome(storage({ favorites }));
    assert.deepEqual(await getFavorites(), favorites);
  });

  it("保存していなければ表示言語の初期値を返す", async () => {
    recordChrome({ ...storage({}), "i18n.getMessage": () => "ja" });
    assert.deepEqual(await getFavorites(), defaultFavorites(true));
  });
});

describe("サイト内検索", () => {
  it("保存した検索エンジンを読み、なければ空にする", async () => {
    const engines = [{ keyword: "gh", name: "GitHub", url: "https://github.com/search?q=%s" }];
    recordChrome(storage({ siteSearchEngines: engines }));
    assert.deepEqual(await getEngines(), engines);
    recordChrome(storage({}));
    assert.deepEqual(await getEngines(), []);
  });
});

describe("既定値のある設定", () => {
  it("候補に出す種類は、保存していない項目を既定値で埋める", async () => {
    recordChrome(storage({ showHistory: false }));
    assert.deepEqual(await getSourceSettings(), { ...SOURCE_SETTINGS, showHistory: false });
  });

  it("古いタブの設定は、保存していない項目を既定値で埋める", async () => {
    recordChrome(storage({ staleHours: 3 }));
    const settings = await getStaleSettings();
    assert.equal(settings.staleHours, 3);
    assert.equal(settings.staleTabsEnabled, true);
  });

  it("新しいウィンドウにピンを開くかは保存した値を読み、なければ開く", async () => {
    recordChrome(storage({ newWindowPins: false }));
    assert.equal(await getNewWindowPins(), false);
    recordChrome(storage({}));
    assert.equal(await getNewWindowPins(), true);
  });

  it("当たった部分に色を付けるかは保存した値を読み、なければ付ける", async () => {
    recordChrome(storage({ highlightMatches: false }));
    assert.equal(await getHighlightEnabled(), false);
    recordChrome(storage({}));
    assert.equal(await getHighlightEnabled(), true);
  });

  it("意味の近いタブを探すかは保存した値を読み、なければ探す", async () => {
    recordChrome(storage({ similarTabs: false }));
    assert.equal(await getSimilarTabsEnabled(), false);
    recordChrome(storage({}));
    assert.equal(await getSimilarTabsEnabled(), true);
  });

  it("テーマは保存した値を読む", async () => {
    recordChrome(storage({ theme: "dark" }));
    assert.equal(await getTheme(), "dark");
  });
});

describe("表示言語", () => {
  it("引数がなければ使われている messages.json の locale で決める", () => {
    recordChrome({ "i18n.getMessage": (key: string) => (key === "locale" ? "ja" : "") });
    assert.equal(isJapanese(), true);
  });
});
