import assert from "node:assert/strict";
import { test } from "vitest";
import { translator } from "./support/i18n.ts";
import type { Command } from "../extension/commands.ts";
import type { Favorite } from "../extension/favorites.ts";
import type { FlatBookmark } from "../extension/search.ts";
import { rankResults } from "../extension/search.ts";
import { fakeTab } from "./support/fakes.ts";
import { filterSources, showsSource, SOURCE_SETTINGS } from "../extension/sources.ts";

const t = translator("ja");

const sources = {
  t,
  commands: [{ id: "x", title: "Example command", keywords: [] } as unknown as Command],
  favorites: [{ title: "Example favorite", url: "https://fav.example/", keywords: [] } as Favorite],
  tabs: [fakeTab({ id: 1, title: "Example tab", url: "https://tab.example/", windowId: 1 })],
  bookmarks: [{ id: "b", title: "Example bookmark", url: "https://bookmark.example/", folders: [] } as unknown as FlatBookmark],
  closedTabs: [fakeTab({ sessionId: "s", title: "Example closed", url: "https://closed.example/" })],
  history: [{ id: "h", title: "Example history", url: "https://history.example/" }],
};

test("既定ではすべての種類を出す", () => {
  for (const source of ["commands", "tabs", "bookmarks", "closedTabs", "history", "deviceTabs"]) {
    assert.equal(showsSource(SOURCE_SETTINGS, source), true, source);
    assert.equal(showsSource({}, source), true, source);
  }
  assert.deepEqual(filterSources(sources, SOURCE_SETTINGS), sources);
});

test("オフにした種類だけを空にし、ほかは残す", () => {
  const filtered = filterSources(sources, { showTabs: false, showHistory: false });
  assert.deepEqual(filtered.tabs, []);
  assert.deepEqual(filtered.history, []);
  assert.equal(filtered.bookmarks, sources.bookmarks);
  assert.equal(filtered.closedTabs, sources.closedTabs);
  assert.equal(filtered.commands, sources.commands);
  // お気に入りは設定に関係なく出す。
  assert.equal(filtered.favorites, sources.favorites);
  assert.equal(sources.tabs.length, 1, "元の候補は書き換えない");
});

test("渡していない種類は足さない", () => {
  assert.deepEqual(filterSources({ t, tabs: [] }, { showHistory: false }), { t, tabs: [] });
});

test("すべてオフでも、お気に入りと検索は候補に出る", () => {
  const off = Object.fromEntries(Object.keys(SOURCE_SETTINGS).map((key) => [key, false]));
  const kinds = rankResults("example", filterSources(sources, off)).map((item) => item.kind);
  assert.deepEqual(kinds, ["favorite", "search"]);
});

test("オフにした種類と同じ URL の候補は、ほかの種類として残る", () => {
  const url = "https://same.example/";
  const kinds = rankResults(
    "same",
    filterSources({ t, tabs: [fakeTab({ id: 1, title: "Same", url, windowId: 1 })], history: [{ id: "h", title: "Same", url }] }, { showTabs: false }),
  ).map((item) => item.kind);
  assert.deepEqual(kinds, ["history", "search"]);
});

test("それぞれの種類の設定で、その種類の候補だけを空にする", () => {
  const all = { commands: [1], tabs: [2], bookmarks: [3], closedTabs: [4], history: [5], deviceTabs: [6] };
  for (const [source, key] of Object.entries({ commands: "showCommands", tabs: "showTabs", bookmarks: "showBookmarks", closedTabs: "showClosedTabs", history: "showHistory", deviceTabs: "showDeviceTabs" })) {
    const filtered = filterSources(all, { [key]: false }) as Record<string, number[]>;
    assert.deepEqual(Object.keys(filtered).filter((name) => filtered[name].length === 0), [source]);
  }
});
