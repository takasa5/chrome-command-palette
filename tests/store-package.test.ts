import { test } from "vitest";
import assert from "node:assert/strict";
import { findMissingFiles, isPackageName, manifestReferences, selectPackageFiles, sourceReferences } from "../scripts/store/package-files.ts";

test("selectPackageFiles は extension/ 直下のページとスクリプト、意味の近いタブを探すモデル、Fuse.js のライセンス、manifest.json、icons の PNG、_locales の文言だけを選ぶ", () => {
  const files = [
    "palette.js",
    "palette.html",
    "palette.css",
    "icon.svg",
    "fuse.js",
    "fuse.LICENSE.txt",
    "semantic-model.bin",
    "semantic-model.LICENSE.txt",
    "other.bin",
    "manifest.json",
    "icons/icon-128.png",
    "_locales/en/messages.json",
    "_locales/ja/messages.json",
    "_locales/README.md",
    "README.md",
    "notes/draft.js",
    "icons/source.svg",
  ];
  assert.deepEqual(selectPackageFiles(files), [
    "_locales/en/messages.json",
    "_locales/ja/messages.json",
    "fuse.LICENSE.txt",
    "fuse.js",
    "icon.svg",
    "icons/icon-128.png",
    "manifest.json",
    "palette.css",
    "palette.html",
    "palette.js",
    "semantic-model.LICENSE.txt",
    "semantic-model.bin",
  ]);
});

test("manifestReferences は manifest.json が指すファイルを集める", () => {
  const manifest = {
    icons: { 16: "icons/icon-16.png", 128: "icons/icon-128.png" },
    background: { service_worker: "background.js", type: "module" },
    options_ui: { page: "options.html" },
    chrome_url_overrides: { newtab: "palette.html" },
    web_accessible_resources: [{ resources: ["palette.html"], matches: ["<all_urls>"] }],
    default_locale: "en",
  };
  assert.deepEqual(manifestReferences(manifest), [
    "icons/icon-16.png",
    "icons/icon-128.png",
    "background.js",
    "options.html",
    "palette.html",
    "palette.html",
    "_locales/en/messages.json",
  ]);
});

test("manifestReferences は無い項目を飛ばす", () => {
  assert.deepEqual(manifestReferences({ manifest_version: 3 }), []);
});

test("sourceReferences は HTML の src と href を拾い、外部の URL は落とす", () => {
  const html = `<script src="redirect.js"></script><link rel="icon" href="icon.svg" /><a href="https://example.com/">x</a><a href="#top">top</a>`;
  assert.deepEqual(sourceReferences(html), ["redirect.js", "icon.svg"]);
});

test("sourceReferences は JS の import、files、url、getURL、Worker、fetch を拾い、クエリと先頭の ./ を落とす", () => {
  const js = [
    `import { a } from "./search.js";`,
    `const m = await import("./translate.js");`,
    `import "./focus.js";`,
    `chrome.scripting.executeScript({ target, files: ["translate-page.js"] });`,
    `chrome.offscreen.createDocument({ url: "offscreen.html" });`,
    `chrome.runtime.getURL("palette.html") + "?focus";`,
    `chrome.runtime.getURL("/options.html?x=1");`,
    `chrome.runtime.getURL("/_favicon/");`,
    `chrome.tabs.create({ url: "https://mail.google.com/" });`,
    `const labels = { url: "URL" };`,
    `new Worker("semantic-worker.js", { type: "module" });`,
    `fetch("semantic-model.bin");`,
    `import { chromium } from "playwright-core";`,
  ].join("\n");
  assert.deepEqual(sourceReferences(js), ["search.js", "playwright-core", "focus.js", "translate.js", "palette.html", "options.html", "semantic-worker.js", "semantic-model.bin", "translate-page.js", "offscreen.html"]);
});

test("findMissingFiles は zip に入らない参照を重複なく返す", () => {
  assert.deepEqual(findMissingFiles(["a.js", "b.js", "a.js", "icons/icon-16.png"], ["a.js"]), ["b.js", "icons/icon-16.png"]);
  assert.deepEqual(findMissingFiles(["a.js"], ["a.js", "b.js"]), []);
});

test("isPackageName は拡張子のない参照を npm のパッケージ名とみなす", () => {
  assert.equal(isPackageName("playwright-core"), true);
  assert.equal(isPackageName("@scope/pkg"), true);
  assert.equal(isPackageName("search.js"), false);
  assert.equal(isPackageName("icons/icon-16.png"), false);
  assert.equal(isPackageName("palette.html"), false);
});
