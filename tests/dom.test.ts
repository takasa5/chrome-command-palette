import { afterEach, test, vi } from "vitest";
import assert from "node:assert/strict";
import { byId, bySelector, ensureElement, errorMessage } from "../extension/dom.ts";

// Node には DOM がないので、要素の種類の代わりに普通のクラスで確かめる。
class Box {}
class Input extends Box {}
class Other {}

afterEach(() => vi.unstubAllGlobals());

test("ensureElement は type の要素ならそのまま返す", () => {
  const input = new Input();
  assert.equal(ensureElement(input, Input, "#query"), input);
  assert.equal(ensureElement(input, Box, "#query"), input);
});

test("ensureElement は要素がないか種類が違えば、名前と種類を添えて落とす", () => {
  assert.throws(() => ensureElement(null, Input, "#query"), { message: "#query は Input の要素ではない" });
  assert.throws(() => ensureElement(new Box(), Input, ".preview"), { message: ".preview は Input の要素ではない" });
});

test("byId と bySelector は document から取り出して種類を確かめる", () => {
  const input = new Input();
  const found: string[] = [];
  vi.stubGlobal("document", {
    getElementById: (id: string) => (found.push(`id:${id}`), input),
    querySelector: (selector: string) => (found.push(`selector:${selector}`), null),
  });
  assert.equal(byId("query", Input as unknown as typeof Element), input);
  assert.throws(() => byId("query", Other as unknown as typeof Element), { message: "#query は Other の要素ではない" });
  assert.throws(() => bySelector(".preview", Input as unknown as typeof Element), { message: ".preview は Input の要素ではない" });
  assert.deepEqual(found, ["id:query", "id:query", "selector:.preview"]);
});

test("errorMessage は Error なら message を、それ以外は文字にして返す", () => {
  assert.equal(errorMessage(new Error("書けない")), "書けない");
  assert.equal(errorMessage("切れた"), "切れた");
});
