// chrome.storage を読んでから書く処理を、background.js 以外に書かせない eslint のルール。
// 読み出しと書き込みが別のページで並んで動くと、古い値で上書きしてしまうため。
// 同じ関数の中で chrome.storage.<area>.get と set／remove／clear の両方を呼んでいたら知らせる。

const WRITES = new Set(["set", "remove", "clear"]);

/**
 * chrome.storage.<area>.<method>(...) の呼び出しなら、area と method を返す。
 * @param {any} node CallExpression
 * @returns {{ area: string, method: string } | undefined}
 */
export function storageCall(node) {
  const callee = node.callee;
  if (callee?.type !== "MemberExpression" || callee.computed) return undefined;
  const area = callee.object;
  if (area?.type !== "MemberExpression" || area.computed) return undefined;
  const storage = area.object;
  if (storage?.type !== "MemberExpression" || storage.computed || storage.property.name !== "storage") return undefined;
  if (storage.object?.type !== "Identifier" || storage.object.name !== "chrome") return undefined;
  return { area: area.property.name, method: callee.property.name };
}

/** @type {import("eslint").Rule.RuleModule} */
export default {
  meta: {
    type: "problem",
    docs: { description: "chrome.storage を読んでから書く処理は background.js にまとめる" },
    schema: [],
    messages: {
      readWrite:
        "chrome.storage.{{ area }} を同じ関数で読んでから書いている。読んでから書く処理は background.js の 1 か所にまとめて順番に実行する",
    },
  },
  create(context) {
    const stack = [];
    const enter = () => stack.push({ reads: new Set(), writes: [] });
    const exit = () => {
      const { reads, writes } = stack.pop();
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
        const scope = stack.at(-1);
        if (call.method === "get") scope.reads.add(call.area);
        else if (WRITES.has(call.method)) scope.writes.push({ area: call.area, node });
      },
    };
  },
};
