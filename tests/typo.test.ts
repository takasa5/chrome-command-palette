// 語の 1 文字の打ち間違いの探し方を確かめる
import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { findWordTypos } from "../extension/typo.ts";

// 当たった部分の文字
const found = (token: string, text: string) => findWordTypos(token, text).map(([start, end]) => text.slice(start, end));

describe("findWordTypos", () => {
  it("1 文字の入れ替わり、抜け、違い、余りに当たる", () => {
    for (const token of ["relaod", "erload", "reloda", "relod", "eload", "relosd", "xeload", "reloas", "relxoad", "xreload", "reloadd"]) {
      assert.deepEqual(found(token, "reload"), ["reload"], token);
    }
  });

  it("同じ語にも当たる", () => {
    assert.deepEqual(findWordTypos("reload", "reload"), [[0, 6]]);
    assert.deepEqual(found("relo", "reload relo"), ["relo", "relo"]);
  });

  it("2 文字違えば当たらない", () => {
    for (const token of ["rleaod", "rxlxad", "relxxoad", "rxeoad", "rlod", "reloadxx"]) assert.deepEqual(found(token, "reload"), [], token);
  });

  it("打っている途中の語にも当たる", () => {
    assert.deepEqual(found("dupliac", "duplicate tab"), ["duplica"]);
    assert.deepEqual(found("dplic", "duplicate tab"), ["duplic"]);
  });

  it("最後の文字の余りは、語の終わりまでにする", () => {
    assert.deepEqual(found("reloadd", "reload tab"), ["reload"]);
    assert.deepEqual(found("tabss", "tabs"), ["tabs"]);
  });

  it("3 文字以下では探さず、4 文字の英語は入れ替わりだけを探す", () => {
    assert.deepEqual(found("tba", "tab"), []);
    assert.deepEqual(found("mreg", "merge all"), ["merg"]);
    for (const token of ["more", "movx", "mxve", "mvea"]) assert.deepEqual(found(token, "move tab"), [], token);
    assert.deepEqual(found("moves", "move tab"), ["move"], "5 文字からは違いも探す");
  });

  it("4 文字の日本語は、最後の 1 文字だけが違うものを除く", () => {
    assert.deepEqual(found("ぐりーぷ", "ぐるーぷ"), ["ぐるーぷ"]);
    assert.deepEqual(found("たぶを見", "たぶを閉じる"), []);
  });

  it("英語は語の先頭から、日本語はどの文字からも比べる", () => {
    assert.deepEqual(found("relaod", "hard reload/reload"), ["reload", "reload"]);
    assert.deepEqual(found("relaod", "xreload"), []);
    assert.deepEqual(found("ぐりーぷ", "たぶをぐるーぷに入れる"), ["ぐるーぷ"]);
    assert.deepEqual(found("relaod", "強制reload"), []);
  });

  it("当たる部分がなければ空", () => {
    assert.deepEqual(found("relaod", ""), []);
  });
});
