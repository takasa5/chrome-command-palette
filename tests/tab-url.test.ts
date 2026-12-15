import { test } from "vitest";
import assert from "node:assert/strict";
import { destinationUrl, shownUrl } from "../extension/tab-url.ts";

// Chromium が返す 3 つの状態。まだ何も表示していないタブは url が空文字になる。
const notShownYet = { url: "", pendingUrl: "https://b.example/" };
const moving = { url: "https://a.example/", pendingUrl: "https://b.example/" };
const shown = { url: "https://a.example/" };

test("shownUrl は今表示しているページを返し、まだ何も表示していなければ行き先を返す", () => {
  assert.equal(shownUrl(moving), "https://a.example/");
  assert.equal(shownUrl(shown), "https://a.example/");
  assert.equal(shownUrl(notShownYet), "https://b.example/");
});

test("destinationUrl は移り先を返し、移る途中でなければ今のページを返す", () => {
  assert.equal(destinationUrl(moving), "https://b.example/");
  assert.equal(destinationUrl(notShownYet), "https://b.example/");
  assert.equal(destinationUrl(shown), "https://a.example/");
});

test("url も pendingUrl もなければ空文字を返す", () => {
  assert.equal(shownUrl({}), "");
  assert.equal(destinationUrl({}), "");
  assert.equal(shownUrl({ url: "" }), "");
  assert.equal(destinationUrl({ url: "" }), "");
});
