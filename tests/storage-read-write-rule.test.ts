import { describe, it } from "node:test";
import { RuleTester } from "eslint";
import rule from "../eslint-rules/storage-read-write.ts";

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const tester = new RuleTester({ languageOptions: { ecmaVersion: "latest", sourceType: "module" } });
const error = (area: string) => ({ messageId: "readWrite", data: { area } });

tester.run("storage-read-write", rule, {
  valid: [
    "async function load() { return chrome.storage.sync.get('a'); }",
    "async function save(v) { await chrome.storage.sync.set({ a: v }); }",
    // 違う area なら別の値
    "async function f() { await chrome.storage.sync.get('a'); await chrome.storage.local.set({ a: 1 }); }",
    // 別の関数なら、読んだ値から書いていない
    "async function f() { await chrome.storage.sync.get('a'); } async function g() { await chrome.storage.sync.set({ a: 1 }); }",
    "async function f() { await chrome.storage.sync.get('a'); const g = () => chrome.storage.sync.set({ a: 1 }); }",
  ],
  invalid: [
    { code: "async function f() { const { a } = await chrome.storage.sync.get('a'); await chrome.storage.sync.set({ a: a + 1 }); }", errors: [error("sync")] },
    { code: "const f = async (k) => { await chrome.storage.session.get(k); await chrome.storage.session.remove(k); };", errors: [error("session")] },
    { code: "await chrome.storage.local.get(null); await chrome.storage.local.clear();", errors: [error("local")] },
  ],
});
