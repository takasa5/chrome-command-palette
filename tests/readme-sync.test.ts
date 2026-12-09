import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { readmeDifferences, readmeStructure } from "../scripts/check/readme-structure.ts";

const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");

test("README.md と README.ja.md の構成が揃っている（片方を変えたら、もう片方も同じ内容に直す）", () => {
  const differences = readmeDifferences(read("README.md"), read("README.ja.md"));
  assert.deepEqual(differences, [], `README.md と README.ja.md の構成がずれている。もう片方の README も直す:\n${differences.join("\n")}`);
});

test("readmeStructure は見出しのレベル、表の行、箇条書き、リンク先を取り出し、コードブロックの中は数えない", () => {
  const markdown = [
    "<p><a href=\"README.ja.md\">日本語</a></p>",
    "![demo](docs/demo.gif)",
    "## Usage",
    "| Key | Action |",
    "|---|---|",
    "| `Enter` | Run |",
    "### Features",
    "* **A**: see [Arc](https://arc.net/)",
    "- B",
    "```sh",
    "# not a heading",
    "* not a bullet",
    "```",
    "[MIT](LICENSE)",
  ].join("\n");
  assert.deepEqual(readmeStructure(markdown), {
    headings: [2, 3],
    tableRows: 2,
    bullets: 2,
    links: ["(other README)", "https://arc.net/", "LICENSE"],
  });
});

test("readmeDifferences は揃っていれば何も返さない（見出しの文言と画像は比べない）", () => {
  const en = "## Usage\n![demo](docs/demo.gif)\n[日本語](README.ja.md)\n* A";
  const ja = "## 使い方\n![デモ](docs/demo.ja.gif)\n[English](README.md)\n* あ";
  assert.deepEqual(readmeDifferences(en, ja), []);
});

test("readmeDifferences は片方だけに足した見出し、表の行、箇条書き、リンクを知らせる", () => {
  const en = "## A\n### B\n| a |\n| b |\n* x\n* y\n[x](https://example.com/)";
  const ja = "## A\n| a |\n* x\n[x](https://example.org/)";
  assert.deepEqual(readmeDifferences(en, ja), [
    "見出しの並びが違う: README.md は ## ###、README.ja.md は ##",
    "表の行数が違う: README.md は 2 行、README.ja.md は 1 行",
    "箇条書きの数が違う: README.md は 2 個、README.ja.md は 1 個",
    "リンク先が違う（README.md にだけある: https://example.com/、README.ja.md にだけある: https://example.org/）",
  ]);
});
