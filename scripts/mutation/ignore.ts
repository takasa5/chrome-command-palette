// ミューテーションテストで、単体テストで守る対象ではないコードを計測から外す mutator のプラグイン。
// 外した変異は Ignored として数え、スコアの分母に入れない。
import { defineIgnorer, definePlugin, type AstNode } from "@mizchi/mutator";

// 名前で丸ごと外す宣言と、その理由。拡張機能のコードには mutator のコメントを書かず、ここにまとめる
const IGNORED_DECLARATIONS: Record<string, string> = {
  DEFAULT_FAVORITES: "お気に入りの初期値（データ）",
  STALE_SETTINGS: "古いタブの設定の既定値（データ）",
  chromePage: "Chrome のページを開くコマンドの作り方（データ）",
  toggleOverlay: "ページに重ねる DOM とメッセージの処理（e2e/example/overlay.e2e.ts とグラフベースの E2E で確かめる）",
};

// const NAME = ... と function NAME() {...} の名前
function declaredName(node: AstNode): string | undefined {
  if ((node.type === "VariableDeclarator" || node.type === "FunctionDeclaration") && node.id?.type === "Identifier") return node.id.name as string;
  return undefined;
}

// コマンドの表示名、キーワード、一覧での出し方。書き写すだけのテストになるので単体テストでは守らない
const COMMAND_DATA_KEYS = new Set(["title", "ja", "keywords", "featured", "needsTarget"]);

function keyName(property: AstNode) {
  const { key } = property;
  if (key?.type === "Identifier") return key.name as string;
  if (key?.type === "Literal" && typeof key.value === "string") return key.value;
  return undefined;
}

function hasKeys(object: AstNode | undefined, ...names: string[]) {
  if (object?.type !== "ObjectExpression") return false;
  const keys = new Set((object.properties as AstNode[]).filter((p) => p.type === "Property").map(keyName));
  return names.every((name) => keys.has(name));
}

// chrome.tabs.reload(...) や ctx.navigate(...) のように、呼ぶ先の根が name の呼び出し
function callRootName(call: AstNode): string | undefined {
  if (call.type !== "CallExpression") return undefined;
  let callee = call.callee as AstNode;
  while (callee.type === "MemberExpression") callee = callee.object;
  return callee.type === "Identifier" ? callee.name : undefined;
}

// (ctx) => chrome.tabs.reload(ctx.target.id) のように、Chrome やブラウザの API か画面の移動を 1 回呼ぶだけの関数
function isSingleApiCall(fn: AstNode | undefined): boolean {
  if (fn?.type !== "ArrowFunctionExpression" || !fn.expression) return false;
  return ["chrome", "navigator", "ctx"].includes(callRootName(fn.body) ?? "");
}

// コマンドの run が、API を 1 回呼ぶだけか、それを thenLeave で包んだだけか
export function isApiOnlyRun(value: AstNode | undefined): boolean {
  if (isSingleApiCall(value)) return true;
  return value?.type === "CallExpression" && value.callee.type === "Identifier" && value.callee.name === "thenLeave" && value.arguments.length === 1 && isSingleApiCall(value.arguments[0]);
}

// 計測から外す理由。外さないなら undefined
export function ignoreReason(node: AstNode, parent: AstNode | undefined): string | undefined {
  const declared = declaredName(node);
  if (declared && Object.hasOwn(IGNORED_DECLARATIONS, declared)) return IGNORED_DECLARATIONS[declared];
  if (node.type === "CallExpression" && node.callee.type === "Identifier" && node.callee.name === "chromePage") {
    return "Chrome のページを開くコマンドの定義（データ）";
  }
  if (node.type !== "Property") return undefined;
  const name = keyName(node);
  if (name === "keyword" && node.value.type === "Literal" && node.value.value === "") return "キーワードのないスコープ（データ）";
  if (!hasKeys(parent, "id", "run")) return undefined;
  if (name && COMMAND_DATA_KEYS.has(name)) return "コマンドの表示名とキーワード（データ）";
  if (name === "run" && isApiOnlyRun(node.value)) return "API を 1 回呼ぶだけのコマンド（E2E と手で確かめる）";
  return undefined;
}

export default definePlugin({
  name: "palette",
  ignorers: [defineIgnorer({ name: "palette", shouldIgnore: (node, context) => ignoreReason(node, context.parent) })],
});
