import { readFileSync } from "node:fs";
import tseslint from "typescript-eslint";
import chromeVersion from "./eslint-rules/chrome-version.ts";
import storageReadWrite from "./eslint-rules/storage-read-write.ts";
import testMustAssert from "./eslint-rules/test-must-assert.ts";

// 対象の Chrome のバージョンは manifest.json の minimum_chrome_version から決め、手で揃えなくて済むようにする
const manifest = JSON.parse(readFileSync(new URL("./extension/manifest.json", import.meta.url), "utf8"));

const local = { rules: { "chrome-version": chromeVersion, "storage-read-write": storageReadWrite, "test-must-assert": testMustAssert } };

// 外部サービスにデータを送らない。本当に必要になったときは、該当行に理由つきの eslint-disable を書く
const NETWORK = "拡張機能から外部にデータを送らない（必要なら理由つきの eslint-disable を書く）";
const networkGlobals = ["fetch", "XMLHttpRequest", "WebSocket", "EventSource", "importScripts"];

// 拡張機能の中のファイル（./ や ../ で始まる文字列）以外を動的に import しない
const dynamicImport = {
  selector: "ImportExpression:not([source.type='Literal'][source.value=/^\\.\\.?\\//])",
  message: `${NETWORK}。動的 import は拡張機能の中のファイルを文字列で指定する`,
};
// 最初の読み出しと onChanged を両方使うと、読み出しを待つ間に届いた新しい値を古い値で上書きしやすい
const storageOnChanged = {
  selector: "MemberExpression[property.name='onChanged']:matches([object.object.name='chrome'][object.property.name='storage'], [object.object.object.name='chrome'][object.object.property.name='storage'])",
  message: "chrome.storage の変更は watchStorage（storage-watch.ts）で受ける",
};
// url と pendingUrl のどちらを先に見るかを揃える
const pendingUrl = {
  selector: "MemberExpression[property.name='pendingUrl']",
  message: "タブの URL は tab-url.ts の shownUrl か destinationUrl で読む",
};
// as unknown as は型の検査を丸ごと外すので、型の設計（ids.ts など）か実行時の確認で済ませる
const doubleCast = {
  selector: "TSAsExpression[expression.type='TSAsExpression']",
  message: "as unknown as で型を決めつけず、型ガードか実行時の確認（present.ts、ids.ts など）で絞る",
};

// launch() で起動したブラウザを browser.ctx.close() で閉じると、一時フォルダ（プロフィールと拡張機能のコピー）が残る
const ctxClose = {
  selector: "CallExpression[callee.property.name='close'][callee.object.type='MemberExpression'][callee.object.property.name='ctx']",
  message: "launch() のブラウザは await using で受けるか browser.close() で閉じる（ctx.close() では一時フォルダが残る）",
};
const fixedWait = "画面に何かが表示されないことを、決まった時間だけ待って確認すると、遅い環境では、バグで表示されるはずのものがまだ表示されていないうちに確認が終わり、バグがあるのにテストが通ってしまう";
const endlessWait = "期限を決めずに待ち続けると、何を待っていたのか分からないまま、テスト全体の時間切れまで止まる";
const e2eWait = "e2e/support/browser.ts の eventually（条件を満たすまで待つ）、assertAbsent（表示されないことを確認する）、tabsLoaded（タブの読み込みを待つ）を使う";
const e2eWaits = [
  { selector: "CallExpression[callee.property.name='waitForTimeout']", message: `${fixedWait}。${e2eWait}` },
  { selector: "CallExpression[callee.name='setTimeout']", message: `${fixedWait}。${e2eWait}` },
  { selector: "ForStatement[test=null]", message: `${endlessWait}。${e2eWait}` },
  { selector: "WhileStatement:has(AwaitExpression), DoWhileStatement:has(AwaitExpression)", message: `${endlessWait}。${e2eWait}` },
];
// テストの悪い傾向を止める書き方の決まり（tests/support の共通部品は外す）。
// ok と reason を返す判定は、ok だけを見ると別の理由で落ちても通ってしまう
const judgedOk = {
  selector: "MemberExpression[computed=false][property.name='ok']:not([object.name='assert'])",
  message: "判定の .ok を直接読まず、tests/support/judged.ts の accepted か rejected(result, 理由) で落ちた理由まで確かめる",
};

export default [
  {
    files: ["extension/**/*.ts"],
    languageOptions: { ecmaVersion: "latest", sourceType: "module", parser: tseslint.parser },
    plugins: { local },
    rules: {
      "local/chrome-version": ["error", { minimum: Number(manifest.minimum_chrome_version) }],
      "no-restricted-globals": ["error", ...networkGlobals.map((name) => ({ name, message: NETWORK }))],
      "no-restricted-properties": [
        "error",
        { object: "navigator", property: "sendBeacon", message: NETWORK },
        ...["window", "self", "globalThis"].flatMap((object) => networkGlobals.map((property) => ({ object, property, message: NETWORK }))),
      ],
      "no-restricted-syntax": ["error", dynamicImport, storageOnChanged, pendingUrl, doubleCast],
    },
  },
  {
    // pendingUrl を読んでよいのは tab-url.ts だけ
    files: ["extension/tab-url.ts"],
    rules: { "no-restricted-syntax": ["error", dynamicImport, storageOnChanged, doubleCast] },
  },
  {
    // Promise を待ち忘れると、失敗が誰にも届かず黙って消える。待たないときは void を付けて、待たないことを示す
    files: ["**/*.ts"],
    languageOptions: { parser: tseslint.parser, parserOptions: { project: ["./tsconfig.json", "./tsconfig.test.json"], tsconfigRootDir: import.meta.dirname } },
    plugins: { "@typescript-eslint": tseslint.plugin },
    rules: {
      // node:test の describe と test は Promise を返すが、待たなくてもテストの実行器が終わりを待つ
      "@typescript-eslint/no-floating-promises": ["error", { allowForKnownSafeCalls: [{ from: "package", package: "node:test", name: ["describe", "test", "it", "suite"] }] }],
      "@typescript-eslint/no-misused-promises": "error",
    },
  },
  {
    // 何も確かめていないテストを書かせない。helpers は、中でアサートする tests/support と e2e/support の部品（前提を確かめるだけの ofKind や runItem は入れない）
    files: ["tests/**/*.test.ts", "e2e/**/*.e2e.ts"],
    plugins: { local },
    rules: { "local/test-must-assert": ["error", { helpers: ["accepted", "rejected", "assertAbsent"] }] },
  },
  {
    // 拡張機能では any を使わず、any を返す API の値（メッセージ、JSON など）も型を付けてから読む。
    // ! で決めつけず、ない場合を型ガードか present（present.ts）で扱う
    files: ["extension/**/*.ts"],
    rules: {
      "@typescript-eslint/no-non-null-assertion": "error",
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-unsafe-argument": "error",
      "@typescript-eslint/no-unsafe-assignment": "error",
      "@typescript-eslint/no-unsafe-call": "error",
      "@typescript-eslint/no-unsafe-member-access": "error",
      "@typescript-eslint/no-unsafe-return": "error",
    },
  },
  {
    // launch() で起動したブラウザを browser.ctx.close() で閉じると、一時フォルダ（プロフィールと拡張機能のコピー）が残る。
    // await using で受けるか、browser.close() で閉じる
    files: ["e2e/**/*.ts", "scripts/**/*.ts"],
    ignores: ["e2e/support/browser.ts"],
    rules: {
      "no-restricted-syntax": ["error", ctxClose],
    },
  },
  {
    // E2E のテストでは、決まった時間だけ待ったり、期限なしに繰り返したりしない。待つのは e2e/support/browser.ts の部品だけにする
    files: ["e2e/**/*.e2e.ts"],
    rules: { "no-restricted-syntax": ["error", ctxClose, ...e2eWaits] },
  },
  {
    files: ["tests/**/*.ts"],
    ignores: ["tests/support/**"],
    rules: { "no-restricted-syntax": ["error", judgedOk] },
  },
  {
    // chrome.storage を読んでから書く処理は background.ts の 1 か所にまとめて順番に実行する
    files: ["extension/**/*.ts"],
    ignores: ["extension/background.ts"],
    plugins: { local },
    rules: { "local/storage-read-write": "error" },
  },
];
