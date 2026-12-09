// manifest.json の minimum_chrome_version より新しい Chrome でしか使えない API を見つける eslint のルール。
// 対応バージョンは MDN の browser-compat-data（@mdn/browser-compat-data）から引く。
// eslint-plugin-compat は API の一覧が古く、Chrome 110 以降に入った API（URL.parse、Set の union など）を見分けられないため、自前で引く。
import bcd from "@mdn/browser-compat-data" with { type: "json" };

// インスタンスとして使うグローバル変数と、その型の名前
const INSTANCES = { navigator: "Navigator", document: "Document", window: "Window", self: "Window", globalThis: "Window" };

/**
 * browser-compat-data の 1 項目から、Chrome で使えるようになったバージョンを返す。
 * フラグや接頭辞つき、一部だけの実装、削除済みは数えない。分からないときは undefined、Chrome にないときは Infinity。
 * @param {any} node browser-compat-data の項目（__compat を持つもの）
 * @returns {number | undefined}
 */
export function chromeVersionAdded(node) {
  const support = node?.__compat?.support?.chrome;
  if (!support) return undefined;
  const statements = (Array.isArray(support) ? support : [support]).filter(
    (s) => !s.flags && !s.prefix && !s.alternative_name && !s.partial_implementation && s.version_removed === undefined,
  );
  if (statements.length === 0) return Infinity;
  const versions = statements.map((s) => s.version_added);
  if (versions.some((v) => v === null || v === true)) return undefined;
  const numbers = versions.filter((v) => typeof v === "string" && /\d/.test(v)).map((v) => Number.parseFloat(v.replace(/^≤/, "")));
  return numbers.length ? Math.min(...numbers) : Infinity;
}

/**
 * グローバルの名前と、続くプロパティの名前から、browser-compat-data の項目を探す。
 * @param {string} global グローバル変数の名前（URL、Set、navigator、chrome など）
 * @param {string[]} properties 続くプロパティの名前。空ならグローバル変数そのもの
 * @param {any} data browser-compat-data
 * @returns {{ id: string, node: any } | undefined}
 */
export function findCompat(global, properties, data = bcd) {
  if (global === "chrome") {
    let node = data.webextensions.api;
    const path = [];
    for (const name of properties) {
      if (!node[name]) break;
      node = node[name];
      path.push(name);
    }
    return path.length ? { id: `chrome.${path.join(".")}`, node } : undefined;
  }
  const [property] = properties;
  if (property === undefined) {
    if (data.api[global]) return { id: global, node: data.api[global] };
    if (data.javascript.builtins[global]) return { id: global, node: data.javascript.builtins[global] };
    if (data.api.Window[global]) return { id: global, node: data.api.Window[global] };
    return undefined;
  }
  const type = INSTANCES[global];
  if (type) {
    const node = data.api[type][property];
    return node ? { id: `${global}.${property}`, node } : undefined;
  }
  const api = data.api[global];
  const node = api?.[`${property}_static`] ?? data.javascript.builtins[global]?.[property] ?? api?.[property];
  return node ? { id: `${global}.${property}`, node } : undefined;
}

/**
 * 型の分からない値のメソッド（new Set().union() など）について、同じ名前のメソッドを持つ組み込み、Web API、拡張機能の API を集める。
 * @param {any} data browser-compat-data
 * @returns {Map<string, { id: string, node: any }[]>}
 */
export function methodIndex(data = bcd) {
  const index = new Map();
  const add = (owners, area) => {
    for (const [owner, members] of Object.entries(owners)) {
      for (const [name, node] of Object.entries(members)) {
        if (name === "__compat" || name.endsWith("_static") || name === owner || !node?.__compat) continue;
        if (!index.has(name)) index.set(name, []);
        index.get(name).push({ id: `${owner}.prototype.${name}`, node, area });
      }
    }
  };
  add(data.javascript.builtins, "builtin");
  add(data.api, "api");
  // chrome.tabs.move を変数に入れた tabs.move() のような呼び出しもあるので、拡張機能の API も同じ名前として数える
  add(data.webextensions.api, "webextensions");
  return index;
}

/**
 * 型の分からない値で name というメソッドを呼んだとき、それが新しい組み込みのメソッドかを判定する。
 * 同じ名前を持つ組み込みがあり、同じ名前の組み込み、Web API、拡張機能の API がどれも minimum より新しいときだけ、そのうち最も古いものを返す。
 * @param {string} name
 * @param {number} minimum
 * @param {Map<string, { id: string, node: any, area: string }[]>} index methodIndex の結果
 * @returns {{ id: string, version: number } | undefined}
 */
export function newerMethod(name, minimum, index) {
  const entries = index.get(name) ?? [];
  if (!entries.some((entry) => entry.area === "builtin")) return undefined;
  let oldest;
  for (const entry of entries) {
    const version = chromeVersionAdded(entry.node);
    if (version === undefined || version <= minimum) return undefined;
    if (!oldest || version < oldest.version) oldest = { id: entry.id, version };
  }
  return oldest;
}

/** @type {import("eslint").Rule.RuleModule} */
export default {
  meta: {
    type: "problem",
    docs: { description: "minimum_chrome_version より新しい Chrome でしか使えない API を禁止する" },
    schema: [{ type: "object", properties: { minimum: { type: "number" } }, required: ["minimum"], additionalProperties: false }],
    messages: {
      newer: "{{ id }} は Chrome {{ version }} から使える。minimum_chrome_version（{{ minimum }}）では使えない",
      missing: "{{ id }} は Chrome にない",
    },
  },
  create(context) {
    const { minimum } = context.options[0];
    const check = (node, global, properties) => {
      const found = findCompat(global, properties);
      if (!found) return;
      const version = chromeVersionAdded(found.node);
      if (version === undefined || version <= minimum) return;
      if (version === Infinity) context.report({ node, messageId: "missing", data: { id: found.id } });
      else context.report({ node, messageId: "newer", data: { id: found.id, version: String(version), minimum: String(minimum) } });
    };
    let index;
    // 宣言していない名前（グローバル）か
    const isGlobal = (node) => {
      if (node.type !== "Identifier") return false;
      for (let scope = context.sourceCode.getScope(node); scope; scope = scope.upper) {
        const variable = scope.set.get(node.name);
        if (variable) return variable.defs.length === 0;
      }
      return true;
    };
    return {
      // 型の分からない値のメソッド呼び出し。グローバルから始まるもの（URL.parse など）は Program:exit で見る
      "CallExpression > MemberExpression.callee"(node) {
        if (node.computed || node.property.type !== "Identifier" || isGlobal(node.object)) return;
        index ??= methodIndex();
        const found = newerMethod(node.property.name, minimum, index);
        if (found) context.report({ node: node.property, messageId: "newer", data: { id: found.id, version: String(found.version), minimum: String(minimum) } });
      },
      "Program:exit"(program) {
        // コードの中で宣言していない名前（グローバル）への参照だけを見る。
        // Promise や Set のような ES の組み込みは eslint がグローバル変数として宣言済みにするので、宣言（defs）のない変数の参照も見る
        const scope = context.sourceCode.getScope(program);
        const builtins = scope.variables.filter((variable) => variable.defs.length === 0).flatMap((variable) => variable.references);
        for (const reference of [...scope.through, ...builtins]) {
          // TypeScript の型の中の名前（chrome.tabs.Tab や Promise<T>）は、実行時に API を使わないので見ない
          if (reference.isTypeReference && !reference.isValueReference) continue;
          const identifier = reference.identifier;
          const properties = [];
          let node = identifier;
          while (node.parent?.type === "MemberExpression" && node.parent.object === node && !node.parent.computed) {
            properties.push(node.parent.property.name);
            node = node.parent;
          }
          if (properties.length === 0 || identifier.name !== "chrome") check(identifier, identifier.name, []);
          if (properties.length) check(node, identifier.name, identifier.name === "chrome" ? properties : properties.slice(0, 1));
        }
      },
    };
  },
};
