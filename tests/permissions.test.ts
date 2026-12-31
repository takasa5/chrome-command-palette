import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "vitest";
import { listingDifferences, listingPermissions, manifestPermissions, privacyDifferences } from "../scripts/check/permissions.ts";

const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");

test("manifest.json の権限と docs/store/listing.md の「権限ごとの理由」の表が揃っている", () => {
  assert.deepEqual(listingDifferences(JSON.parse(read("extension/manifest.json")), read("docs/store/listing.md")), []);
});

const listing = ["## 権限", "", "### 権限ごとの理由", "", "| 権限 | 理由 |", "|---|---|", "| `tabs` | タブ |", "| `storage` | 設定 |", "", "### リモートコード", "", "| `other` | 表の外 |"].join("\n");

test("listingPermissions は「権限ごとの理由」の表の権限だけを取り出す", () => {
  assert.deepEqual(listingPermissions(listing), ["storage", "tabs"]);
});

test("manifestPermissions は optional_permissions も含める", () => {
  assert.deepEqual(manifestPermissions({ permissions: ["tabs"], optional_permissions: ["storage", "tabs"] }), ["storage", "tabs"]);
});

test("listingDifferences は表に足りない行と、manifest.json にない行を知らせる", () => {
  assert.deepEqual(listingDifferences({ permissions: ["tabs", "storage"] }, listing), []);
  assert.deepEqual(listingDifferences({ permissions: ["tabs", "storage", "history"] }, listing), [
    "docs/store/listing.md の「権限ごとの理由」に history の行がない。理由を書き足す",
  ]);
  assert.deepEqual(listingDifferences({ permissions: ["tabs"] }, listing), [
    "docs/store/listing.md の「権限ごとの理由」の storage は manifest.json にない。行を消す",
  ]);
});

test("privacyDifferences は権限が変わったときだけ、直していない PRIVACY のファイルを知らせる", () => {
  const base = { permissions: ["tabs", "storage"] };
  assert.deepEqual(privacyDifferences(base, { permissions: ["storage", "tabs"] }, []), []);
  const head = { permissions: ["tabs", "storage", "history"] };
  assert.deepEqual(privacyDifferences(base, head, ["extension/manifest.json", "PRIVACY.md", "PRIVACY.ja.md"]), []);
  assert.deepEqual(privacyDifferences(base, head, ["extension/manifest.json", "PRIVACY.md"]), [
    "manifest.json の権限が変わったが、PRIVACY.ja.md を直していない。権限で扱うデータをプライバシーポリシーに書く",
  ]);
  // 権限を減らしたときも、どちらの PRIVACY も直していなければ両方を知らせる
  assert.deepEqual(privacyDifferences(base, { permissions: ["tabs"] }, []), [
    "manifest.json の権限が変わったが、PRIVACY.md を直していない。権限で扱うデータをプライバシーポリシーに書く",
    "manifest.json の権限が変わったが、PRIVACY.ja.md を直していない。権限で扱うデータをプライバシーポリシーに書く",
  ]);
});
