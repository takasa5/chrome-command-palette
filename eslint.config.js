import { readFileSync } from "node:fs";
import chromeVersion from "./eslint-rules/chrome-version.js";

// 対象の Chrome のバージョンは manifest.json の minimum_chrome_version から決め、手で揃えなくて済むようにする
const manifest = JSON.parse(readFileSync(new URL("./extension/manifest.json", import.meta.url), "utf8"));

export default [
  {
    files: ["extension/**/*.js"],
    languageOptions: { ecmaVersion: "latest", sourceType: "module" },
    plugins: { local: { rules: { "chrome-version": chromeVersion } } },
    rules: { "local/chrome-version": ["error", { minimum: Number(manifest.minimum_chrome_version) }] },
  },
];
