import { readFileSync } from "node:fs";
import tseslint from "typescript-eslint";
import chromeVersion from "./eslint-rules/chrome-version.js";
import storageReadWrite from "./eslint-rules/storage-read-write.js";

// 対象の Chrome のバージョンは manifest.json の minimum_chrome_version から決め、手で揃えなくて済むようにする
const manifest = JSON.parse(readFileSync(new URL("./extension/manifest.json", import.meta.url), "utf8"));

const local = { rules: { "chrome-version": chromeVersion, "storage-read-write": storageReadWrite } };

// 外部サービスにデータを送らない。本当に必要になったときは、該当行に理由つきの eslint-disable を書く
const NETWORK = "拡張機能から外部にデータを送らない（必要なら理由つきの eslint-disable を書く）";
const networkGlobals = ["fetch", "XMLHttpRequest", "WebSocket", "EventSource", "importScripts"];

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
      "no-restricted-syntax": [
        "error",
        {
          // 拡張機能の中のファイル（./ や ../ で始まる文字列）以外を動的に import しない
          selector: "ImportExpression:not([source.type='Literal'][source.value=/^\\.\\.?\\//])",
          message: `${NETWORK}。動的 import は拡張機能の中のファイルを文字列で指定する`,
        },
      ],
    },
  },
  {
    // chrome.storage を読んでから書く処理は background.ts の 1 か所にまとめて順番に実行する
    files: ["extension/**/*.ts"],
    ignores: ["extension/background.ts"],
    plugins: { local },
    rules: { "local/storage-read-write": "error" },
  },
];
