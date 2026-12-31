import { describe, it } from "vitest";
import { RuleTester } from "eslint";
import rule from "../eslint-rules/test-must-assert.ts";

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const tester = new RuleTester({ languageOptions: { ecmaVersion: "latest", sourceType: "module" } });
const errors = [{ messageId: "noAssert" }];

tester.run("test-must-assert", rule, {
  valid: [
    "test('a', () => { assert.equal(f(), 1); });",
    "test('a', () => { assert(f()); });",
    "it('a', async () => { await assert.rejects(f()); });",
    "test('a', () => { fc.assert(fc.property(fc.nat(), (n) => n >= 0)); });",
    // 入れ子の関数の中のアサートも数える
    "test('a', () => { for (const x of xs) check(() => assert.ok(x)); });",
    // 同じファイルで宣言した、アサートする関数
    "function same(a, b) { assert.deepEqual(a, b); } test('a', () => { same(f(), 1); });",
    "const ng = (x) => { assert.equal(x.ok, false); return x.reason; }; test('a', () => { ng(f()); });",
    // アサートする関数を呼ぶ関数
    "const same = (a, b) => assert.equal(a, b); const both = (a) => same(a, a); test('a', () => { both(f()); });",
    // 設定に書いた部品
    { code: "test('a', () => { rejected(f(), /理由/); });", options: [{ helpers: ["rejected"] }] },
    // test でない呼び出しや、本体のないもの
    "describe('a', () => { run(); });",
    "test.todo('a');",
  ],
  invalid: [
    { code: "test('a', () => { f(); });", errors },
    { code: "it('a', async () => { await run(ctx); });", errors },
    { code: "test('a', function () { const x = f(); });", errors },
    // アサートしない関数を呼ぶだけ
    { code: "const prep = () => f(); test('a', () => { prep(); });", errors },
    // 設定にない部品は数えない
    { code: "test('a', () => { rejected(f(), /理由/); });", errors },
    // 別のテストのアサートは数えない
    { code: "test('a', () => { assert.ok(1); }); test('b', () => { f(); });", errors },
  ],
});
