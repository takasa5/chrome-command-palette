// chrome.storage を読んでから書く処理を、background.ts 以外に書かせない eslint のルール。
// 読み出しと書き込みが別のページで並んで動くと、古い値で上書きしてしまうため。
// 同じ関数の中で chrome.storage.<area>.get と set／remove／clear の両方を呼んでいたら知らせる。

import type { Rule } from "eslint";
import type { CallExpression, Expression, Super } from "estree";

const WRITES = new Set(["set", "remove", "clear"]);

// プロパティを . で読む式（a.b）なら、プロパティの名前を返す。
function memberName(node: Expression | Super) {
  return node.type === "MemberExpression" && !node.computed && node.property.type === "Identifier" ? node.property.name : undefined;
}

// chrome.storage.<area>.<method>(...) の呼び出しなら、area と method を返す。
function storageCall(node: CallExpression): { area: string; method: string } | undefined {
  const callee = node.callee;
  const method = memberName(callee);
  if (callee.type !== "MemberExpression" || method === undefined) return undefined;
  const area = callee.object;
  const areaName = memberName(area);
  if (area.type !== "MemberExpression" || areaName === undefined) return undefined;
  const storage = area.object;
  if (storage.type !== "MemberExpression" || memberName(storage) !== "storage") return undefined;
  if (storage.object.type !== "Identifier" || storage.object.name !== "chrome") return undefined;
  return { area: areaName, method };
}

export default {
  meta: {
    type: "problem",
    docs: { description: "chrome.storage を読んでから書く処理は background.ts にまとめる" },
    schema: [],
    messages: {
      readWrite:
        "chrome.storage.{{ area }} を同じ関数で読んでから書いている。読んでから書く処理は background.ts の 1 か所にまとめて順番に実行する",
    },
  },
  create(context) {
    const stack: { reads: Set<string>; writes: { area: string; node: CallExpression }[] }[] = [];
    const enter = () => stack.push({ reads: new Set(), writes: [] });
    const exit = () => {
      const { reads, writes } = stack.pop()!;
      for (const write of writes) {
        if (reads.has(write.area)) context.report({ node: write.node, messageId: "readWrite", data: { area: write.area } });
      }
    };
    return {
      Program: enter,
      "Program:exit": exit,
      ":function": enter,
      ":function:exit": exit,
      CallExpression(node) {
        const call = storageCall(node);
        if (!call) return;
        const scope = stack.at(-1)!;
        if (call.method === "get") scope.reads.add(call.area);
        else if (WRITES.has(call.method)) scope.writes.push({ area: call.area, node });
      },
    };
  },
} satisfies Rule.RuleModule;
