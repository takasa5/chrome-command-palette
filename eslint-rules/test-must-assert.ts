// 何も確かめていないテストを書かせない eslint のルール。
// test() と it() の本体に、アサート（assert(...)、assert.equal(...)、fc.assert(...) など）の呼び出しが 1 つもなければ知らせる。
// await を忘れたうえにアサートもないテストは、中で何が起きても通ってしまう（テストの大掃除で見つかった形）。
//
// 数えるもの
// - assert か assert.* の呼び出し、名前が assert で終わる呼び出し（fc.assert など）
// - options の helpers に書いた名前の呼び出し（tests/support と e2e/support の、中でアサートする部品）
// - 同じファイルで宣言した関数のうち、本体でアサートするものの呼び出し
// 「投げないこと」を確かめるテストは assert.doesNotThrow か assert.doesNotReject を書く。

import type { Rule } from "eslint";
import type { CallExpression, Node } from "estree";

const TESTS = new Set(["test", "it"]);

// 呼び出しの名前（f(...) の f、a.b.c(...) の c）と、根の名前（a.b.c(...) の a）
function calleeNames(node: CallExpression): { name?: string; root?: string } {
  let callee = node.callee;
  if (callee.type === "Identifier") return { name: callee.name, root: callee.name };
  if (callee.type !== "MemberExpression" || callee.computed || callee.property.type !== "Identifier") return {};
  const name = callee.property.name;
  while (callee.type === "MemberExpression") callee = callee.object;
  return { name, root: callee.type === "Identifier" ? callee.name : undefined };
}

const isAssertion = (node: CallExpression, helpers: Set<string>) => {
  const { name, root } = calleeNames(node);
  return root === "assert" || name === "assert" || (name !== undefined && helpers.has(name));
};

// test("名前", 本体) の本体
function testBody(node: CallExpression): Node | undefined {
  if (node.callee.type !== "Identifier" || !TESTS.has(node.callee.name)) return undefined;
  const body = node.arguments.at(-1);
  return body && (body.type === "ArrowFunctionExpression" || body.type === "FunctionExpression") ? body : undefined;
}

// 関数を宣言した名前（function f() {}、const f = () => {}）
function declaredName(node: Node, parent: Node | null): string | undefined {
  if (node.type === "FunctionDeclaration") return node.id?.name;
  if ((node.type === "ArrowFunctionExpression" || node.type === "FunctionExpression") && parent?.type === "VariableDeclarator" && parent.id.type === "Identifier") {
    return parent.id.name;
  }
  return undefined;
}

export default {
  meta: {
    type: "problem",
    docs: { description: "テストの本体には、少なくとも 1 つアサートを書く" },
    schema: [{ type: "object", properties: { helpers: { type: "array", items: { type: "string" } } }, additionalProperties: false }],
    messages: {
      noAssert: "このテストは何も確かめていない。結果を assert で確かめる（投げないことを見るなら assert.doesNotThrow か assert.doesNotReject）",
    },
  },
  create(context) {
    const options = (context.options[0] ?? {}) as { helpers?: string[] };
    const helpers = new Set(options.helpers ?? []);
    // 関数（テストの本体と、宣言した関数）ごとに、中で呼んだ名前とアサートしたか
    type Frame = { node: Node; name?: string; asserts: boolean; calls: Set<string>; test?: CallExpression };
    const frames: Frame[] = [];
    const done: Frame[] = [];
    const pendingTests = new Map<Node, CallExpression>();
    return {
      CallExpression(node) {
        const body = testBody(node);
        if (body) pendingTests.set(body, node);
        const frame = frames.at(-1);
        if (!frame) return;
        if (isAssertion(node, helpers)) frame.asserts = true;
        const { name } = calleeNames(node);
        if (name) frame.calls.add(name);
      },
      ":function"(node: Node & Rule.NodeParentExtension) {
        frames.push({ node, name: declaredName(node, node.parent), asserts: false, calls: new Set(), test: pendingTests.get(node) });
      },
      ":function:exit"() {
        const frame = frames.pop()!;
        done.push(frame);
        // 入れ子の関数でアサートしても、外の関数のアサートとして数える
        const outer = frames.at(-1);
        if (outer) {
          outer.asserts ||= frame.asserts;
          for (const call of frame.calls) outer.calls.add(call);
        }
      },
      "Program:exit"() {
        const asserting = new Set(done.filter((f) => f.name && f.asserts).map((f) => f.name!));
        // アサートする関数を呼ぶ関数も、アサートする関数として数える
        for (let changed = true; changed; ) {
          changed = false;
          for (const f of done) {
            if (f.name && !asserting.has(f.name) && [...f.calls].some((c) => asserting.has(c))) {
              asserting.add(f.name);
              changed = true;
            }
          }
        }
        for (const f of done) {
          if (f.test && !f.asserts && ![...f.calls].some((c) => asserting.has(c))) context.report({ node: f.test, messageId: "noAssert" });
        }
      },
    };
  },
} satisfies Rule.RuleModule;
