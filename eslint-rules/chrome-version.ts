// manifest.json の minimum_chrome_version より新しい Chrome でしか使えない API を見つける eslint のルール。
// 対応バージョンは MDN の browser-compat-data（@mdn/browser-compat-data）から引く。
// eslint-plugin-compat は API の一覧が古く、Chrome 110 以降に入った API（URL.parse、Set の union など）を見分けられないため、自前で引く。
import bcd from "@mdn/browser-compat-data" with { type: "json" };
import type { Rule, Scope } from "eslint";
import type { Identifier, MemberExpression, Node } from "estree";

// browser-compat-data の項目（__compat と、名前ごとの子の項目を持つ）。名前で自由に引くので any にする。
type CompatNode = any;
interface Found {
  id: string;
  node: CompatNode;
}

// インスタンスとして使うグローバル変数と、その型の名前
const INSTANCES: Record<string, string> = { navigator: "Navigator", document: "Document", window: "Window", self: "Window", globalThis: "Window" };

/**
 * browser-compat-data の 1 項目から、Chrome で使えるようになったバージョンを返す。
 * フラグや接頭辞つき、一部だけの実装、削除済みは数えない。分からないときは undefined、Chrome にないときは Infinity。
 */
export function chromeVersionAdded(node: CompatNode): number | undefined {
  const support = node?.__compat?.support?.chrome;
  if (!support) return undefined;
  const statements = (Array.isArray(support) ? support : [support]).filter(
    (s: CompatNode) => !s.flags && !s.prefix && !s.alternative_name && !s.partial_implementation && s.version_removed === undefined,
  );
  if (statements.length === 0) return Infinity;
  const versions: unknown[] = statements.map((s: CompatNode) => s.version_added);
  if (versions.some((v) => v === null || v === true)) return undefined;
  const numbers = versions.filter((v): v is string => typeof v === "string" && /\d/.test(v)).map((v) => Number.parseFloat(v.replace(/^≤/, "")));
  return numbers.length ? Math.min(...numbers) : Infinity;
}

/**
 * グローバルの名前と、続くプロパティの名前から、browser-compat-data の項目を探す。
 * global はグローバル変数の名前（URL、Set、navigator、chrome など）、properties は続くプロパティの名前。空ならグローバル変数そのもの。
 */
export function findCompat(global: string, properties: string[], data: CompatNode = bcd): Found | undefined {
  if (global === "chrome") {
    let node = data.webextensions.api;
    const path: string[] = [];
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

// 同じ名前のメソッドを持つもの。area は組み込み（builtin）、Web API（api）、拡張機能の API（webextensions）のどれか。
interface Method extends Found {
  area: "builtin" | "api" | "webextensions";
}

/**
 * 型の分からない値のメソッド（new Set().union() など）について、同じ名前のメソッドを持つ組み込み、Web API、拡張機能の API を集める。
 */
export function methodIndex(data: CompatNode = bcd) {
  const index = new Map<string, Method[]>();
  const add = (owners: CompatNode, area: Method["area"]) => {
    for (const [owner, members] of Object.entries<CompatNode>(owners)) {
      for (const [name, node] of Object.entries<CompatNode>(members)) {
        if (name === "__compat" || name.endsWith("_static") || name === owner || !node?.__compat) continue;
        if (!index.has(name)) index.set(name, []);
        index.get(name)!.push({ id: `${owner}.prototype.${name}`, node, area });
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
 * index は methodIndex の結果。
 */
export function newerMethod(name: string, minimum: number, index: Map<string, Method[]>) {
  const entries = index.get(name) ?? [];
  if (!entries.some((entry) => entry.area === "builtin")) return undefined;
  let oldest: { id: string; version: number } | undefined;
  for (const entry of entries) {
    const version = chromeVersionAdded(entry.node);
    if (version === undefined || version <= minimum) return undefined;
    if (!oldest || version < oldest.version) oldest = { id: entry.id, version };
  }
  return oldest;
}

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
    const { minimum } = context.options[0] as { minimum: number };
    const check = (node: Node, global: string, properties: string[]) => {
      const found = findCompat(global, properties);
      if (!found) return;
      const version = chromeVersionAdded(found.node);
      if (version === undefined || version <= minimum) return;
      if (version === Infinity) context.report({ node, messageId: "missing", data: { id: found.id } });
      else context.report({ node, messageId: "newer", data: { id: found.id, version: String(version), minimum: String(minimum) } });
    };
    let index: Map<string, Method[]> | undefined;
    // 宣言していない名前（グローバル）か
    const isGlobal = (node: Node) => {
      if (node.type !== "Identifier") return false;
      for (let scope: Scope.Scope | null = context.sourceCode.getScope(node); scope; scope = scope.upper) {
        const variable = scope.set.get(node.name);
        if (variable) return variable.defs.length === 0;
      }
      return true;
    };
    return {
      // 型の分からない値のメソッド呼び出し。グローバルから始まるもの（URL.parse など）は Program:exit で見る
      "CallExpression > MemberExpression.callee"(node: MemberExpression & Rule.NodeParentExtension) {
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
          // isTypeReference と isValueReference は、typescript-eslint のパーサーが参照に足す。
          const { isTypeReference, isValueReference } = reference as { isTypeReference?: boolean; isValueReference?: boolean };
          if (isTypeReference && !isValueReference) continue;
          const identifier = reference.identifier as Identifier & Rule.NodeParentExtension;
          const properties: string[] = [];
          let node: Rule.Node = identifier;
          while (node.parent?.type === "MemberExpression" && node.parent.object === node && !node.parent.computed) {
            properties.push((node.parent.property as Identifier).name);
            node = node.parent;
          }
          if (properties.length === 0 || identifier.name !== "chrome") check(identifier, identifier.name, []);
          if (properties.length) check(node, identifier.name, identifier.name === "chrome" ? properties : properties.slice(0, 1));
        }
      },
    };
  },
} satisfies Rule.RuleModule;
