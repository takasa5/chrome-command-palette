import assert from "node:assert/strict";
import { describe, it, test } from "node:test";
import { RuleTester } from "eslint";
import tseslint from "typescript-eslint";
import rule, { chromeVersionAdded, findCompat, methodIndex, newerMethod } from "../eslint-rules/chrome-version.ts";

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const tester = new RuleTester({ languageOptions: { ecmaVersion: "latest", sourceType: "module" } });
const options = [{ minimum: 121 }];
const newer = (id: string, version: number) => ({ messageId: "newer", data: { id, version: String(version), minimum: "121" } });

tester.run("chrome-version", rule, {
  valid: [
    { code: "URL.canParse('x'); new URL('x');", options },
    { code: "chrome.tabs.query({}); chrome.tabGroups.update(1, {}); chrome.storage.session.get('a');", options },
    { code: "[1, 2].toSorted(); [1].at(-1); JSON.parse('1');", options },
    // 自分で宣言した同じ名前は、グローバルの API ではない
    { code: "const URL = { parse() {} }; URL.parse('x');", options },
    { code: "const tabs = chrome.tabs; tabs.move(1, { index: 0 });", options },
    // 最低バージョンを上げれば使える
    { code: "URL.parse('x');", options: [{ minimum: 126 }] },
  ],
  invalid: [
    { code: "URL.parse('x');", options, errors: [newer("URL.parse", 126)] },
    { code: "Promise.try(() => 1);", options, errors: [newer("Promise.try", 128)] },
    { code: "new Set().union(new Set());", options, errors: [newer("Set.prototype.union", 122)] },
    { code: "const ok = URL.canParse('x');", options: [{ minimum: 110 }], errors: [{ messageId: "newer", data: { id: "URL.canParse", version: "120", minimum: "110" } }] },
    { code: "chrome.storage.session.get('a');", options: [{ minimum: 100 }], errors: [{ messageId: "newer", data: { id: "chrome.storage.session.get", version: "102", minimum: "100" } }] },
  ],
});

// extension/ は TypeScript なので、型の中の名前（chrome.tabs.Tab や Promise<T>）は API を使ったとみなさない
new RuleTester({ languageOptions: { ecmaVersion: "latest", sourceType: "module", parser: tseslint.parser } }).run("chrome-version（TypeScript）", rule, {
  valid: [{ code: "const tab: chrome.tabs.Tab | null = null; let p: Promise<number>; let s: Set<string>;", options }],
  invalid: [{ code: "const p: Promise<number> = Promise.try(() => 1);", options, errors: [newer("Promise.try", 128)] }],
});

test("chromeVersionAdded はフラグつき、一部だけの実装、削除済みを数えず、最も古いバージョンを返す", () => {
  const compat = (chrome: object) => ({ __compat: { support: { chrome } } });
  assert.equal(chromeVersionAdded(compat({ version_added: "126" })), 126);
  assert.equal(chromeVersionAdded(compat({ version_added: "≤37" })), 37);
  assert.equal(chromeVersionAdded(compat([{ version_added: "144" }, { version_added: "113", partial_implementation: true }])), 144);
  assert.equal(chromeVersionAdded(compat([{ version_added: "90", flags: [{}] }])), Infinity);
  assert.equal(chromeVersionAdded(compat({ version_added: false })), Infinity);
  assert.equal(chromeVersionAdded(compat({ version_added: null })), undefined);
  assert.equal(chromeVersionAdded({}), undefined);
});

test("findCompat は静的メソッド、navigator のようなインスタンス、拡張機能の API を引き分ける", () => {
  assert.equal(findCompat("URL", ["parse"])?.id, "URL.parse");
  assert.equal(findCompat("navigator", ["gpu"])?.id, "navigator.gpu");
  assert.equal(findCompat("chrome", ["storage", "session", "get"])?.id, "chrome.storage.session.get");
  assert.equal(findCompat("chrome", ["readingList", "query"]), undefined);
  assert.equal(findCompat("notAGlobal", []), undefined);
});

test("newerMethod は同じ名前の古い組み込みや拡張機能の API があれば知らせない", () => {
  const index = methodIndex();
  assert.deepEqual(newerMethod("union", 121, index), { id: "Set.prototype.union", version: 122 });
  assert.equal(newerMethod("union", 122, index), undefined);
  assert.equal(newerMethod("includes", 121, index), undefined);
  assert.equal(newerMethod("move", 121, index), undefined);
  assert.equal(newerMethod("myOwnMethod", 121, index), undefined);
});
