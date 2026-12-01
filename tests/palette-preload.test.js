import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ext = join(import.meta.dirname, "..", "extension");
const read = (file) => readFileSync(join(ext, file), "utf8");

// file が import でたどるモジュール（file 自身は含めない）。
function importedModules(file) {
  const seen = new Set();
  const queue = [file];
  while (queue.length > 0) {
    const current = queue.shift();
    // import { a } from "./a.js"、export { b } from "./b.js"、import "./c.js" のどれも、指定は 1 つ目の組に入る。
    for (const [, path] of read(current).matchAll(/^\s*(?:import|export)\b(?:[^;"]*?\bfrom)?\s*"\.\/([^"]+)"/gm)) {
      if (!seen.has(path)) {
        seen.add(path);
        queue.push(path);
      }
    }
  }
  return [...seen].sort();
}

test("palette.html の modulepreload は、palette.js が import でたどるモジュールとちょうど同じ", () => {
  const preloaded = [...read("palette.html").matchAll(/<link rel="modulepreload" href="([^"]+)"/g)].map(([, href]) => href).sort();
  assert.deepEqual(preloaded, importedModules("palette.js"));
});
