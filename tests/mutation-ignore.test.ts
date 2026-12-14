import assert from "node:assert/strict";
import { describe, it } from "vitest";
import type { AstNode } from "@mizchi/mutator";
import { ignoreReason, isApiOnlyRun } from "../scripts/mutation/ignore.ts";

const node = (type: string, fields: Record<string, unknown> = {}): AstNode => ({ type, start: 0, end: 0, ...fields });
const id = (name: string) => node("Identifier", { name });
const literal = (value: unknown) => node("Literal", { value });
const member = (...names: string[]) => names.slice(1).reduce((object, name) => node("MemberExpression", { object, property: id(name) }), id(names[0]));
const call = (callee: AstNode, ...args: AstNode[]) => node("CallExpression", { callee, arguments: args });
const arrow = (body: AstNode, expression = true) => node("ArrowFunctionExpression", { body, expression });
const property = (key: string, value: AstNode) => node("Property", { key: id(key), value });
const object = (...properties: AstNode[]) => node("ObjectExpression", { properties });

const reload = arrow(call(member("chrome", "tabs", "reload"), member("ctx", "target", "id")));
const command = (...extra: AstNode[]) => object(property("id", literal("reload")), property("run", reload), ...extra);

describe("isApiOnlyRun", () => {
  it("API を 1 回呼ぶだけの関数と、それを thenLeave で包んだものを見分ける", () => {
    assert.ok(isApiOnlyRun(reload));
    assert.ok(isApiOnlyRun(call(id("thenLeave"), reload)));
    assert.ok(isApiOnlyRun(arrow(call(member("ctx", "navigate"), literal("chrome://history")))));
  });

  it("中で判断する関数や、ほかの関数を呼ぶものは外さない", () => {
    assert.ok(!isApiOnlyRun(arrow(node("BlockStatement", { body: [] }), false)));
    assert.ok(!isApiOnlyRun(call(id("thenLeave"), arrow(call(id("addToReadingList"))))));
    assert.ok(!isApiOnlyRun(call(id("zoomBy"), literal(1.1))));
    assert.ok(!isApiOnlyRun(undefined));
  });
});

describe("ignoreReason", () => {
  it("コマンドの表示名、キーワード、一覧での出し方を外す", () => {
    const parent = command();
    for (const key of ["title", "ja", "keywords", "featured", "needsTarget"]) {
      assert.ok(ignoreReason(property(key, literal("x")), parent), key);
    }
  });

  it("API を 1 回呼ぶだけのコマンドの run を外す", () => {
    const parent = command();
    assert.ok(ignoreReason(property("run", reload), parent));
    assert.equal(ignoreReason(property("run", call(id("zoomBy"), literal(1.1))), parent), undefined);
  });

  it("コマンドでないオブジェクトの title や run は外さない", () => {
    const item = object(property("kind", literal("tab")), property("title", literal("x")));
    assert.equal(ignoreReason(property("title", literal("x")), item), undefined);
    assert.equal(ignoreReason(property("run", reload), object(property("run", reload))), undefined);
  });

  it("Chrome のページを開くコマンドの定義と、空のキーワードを外す", () => {
    assert.ok(ignoreReason(call(id("chromePage"), literal("history")), undefined));
    assert.ok(ignoreReason(property("keyword", literal("")), object()));
    assert.equal(ignoreReason(property("keyword", literal("gh")), object()), undefined);
    assert.equal(ignoreReason(call(id("other")), undefined), undefined);
  });
});

describe("名前で外す宣言", () => {
  it("初期値のデータと、E2E で確かめる DOM の処理を名前で外す", () => {
    const declarator = (name: string) => node("VariableDeclarator", { id: id(name) });
    assert.ok(ignoreReason(declarator("DEFAULT_FAVORITES"), undefined));
    assert.ok(ignoreReason(declarator("STALE_SETTINGS"), undefined));
    assert.ok(ignoreReason(declarator("chromePage"), undefined));
    assert.ok(ignoreReason(node("FunctionDeclaration", { id: id("toggleOverlay") }), undefined));
  });

  it("ほかの宣言や、Object のプロパティと同じ名前は外さない", () => {
    assert.equal(ignoreReason(node("VariableDeclarator", { id: id("favorites") }), undefined), undefined);
    assert.equal(ignoreReason(node("FunctionDeclaration", { id: id("applyBufferedKeys") }), undefined), undefined);
    assert.equal(ignoreReason(node("VariableDeclarator", { id: id("toString") }), undefined), undefined);
  });
});
