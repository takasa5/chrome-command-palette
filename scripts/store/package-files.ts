// ストアに上げる zip に入れるファイルを決める。テストや開発用のファイルは入れない。

// files は build/extension/ からの相対パス。拡張機能が読み込むのは、直下のページとスクリプト、意味の近いタブを探すモデル、Fuse.js のライセンス、manifest.json、icons/ の PNG、_locales/ の文言だけ。
// extension/ 直下に開発用のスクリプトを置くとそれもビルドされて入るので、開発用は extension/ の外に置く。
export function selectPackageFiles(files: string[]) {
  return files
    .filter(
      (file) =>
        file === "manifest.json" ||
        /^[^/]+\.(js|html|css|svg)$/.test(file) ||
        // 意味の近いタブを探すモデルと、そのライセンス
        /^semantic-model\.(bin|LICENSE\.txt)$/.test(file) ||
        // 打ち間違いを探す Fuse.js のライセンス（本体は直下の fuse.js）
        file === "fuse.LICENSE.txt" ||
        /^icons\/[^/]+\.png$/.test(file) ||
        /^_locales\/[^/]+\/messages\.json$/.test(file),
    )
    .sort();
}

// manifest.json のうち、ファイルを指す設定。
interface Manifest {
  icons?: Record<string, string>;
  background?: { service_worker?: string };
  options_ui?: { page?: string };
  chrome_url_overrides?: Record<string, string>;
  web_accessible_resources?: { resources: string[] }[];
  default_locale?: string;
  // ほかの設定は見ない。
  [key: string]: unknown;
}

// manifest.json が指すファイル。
export function manifestReferences(manifest: Manifest) {
  return [
    ...Object.values(manifest.icons ?? {}),
    manifest.background?.service_worker,
    manifest.options_ui?.page,
    ...Object.values(manifest.chrome_url_overrides ?? {}),
    ...(manifest.web_accessible_resources ?? []).flatMap((entry) => entry.resources),
    manifest.default_locale && `_locales/${manifest.default_locale}/messages.json`,
  ].filter((reference): reference is string => Boolean(reference));
}

// HTML の src と href、JS の import、files: [...]、url: "..."、getURL(...)、new Worker(...)、fetch(...) が指す、拡張機能の中のファイル。
// palette.html?focus のような後ろの指定と、先頭の ./ や / は落とす。
// import "playwright-core" のようなパッケージ名も返す。拡張機能では読み込めないので、isPackageName で見分けて止める。
export function sourceReferences(text: string) {
  const patterns = [
    /\b(?:src|href)="([^"]+)"/g,
    /\bfrom\s+"([^"]+)"/g,
    /\bimport\s+"([^"]+)"/g,
    /\bimport\s*\(\s*"([^"]+)"\s*\)/g,
    /\bgetURL\(\s*"([^"]+)"/g,
    /\bnew\s+Worker\(\s*"([^"]+)"/g,
    /\bfetch\(\s*"([^"]+)"/g,
    /\bfiles:\s*\[\s*"([^"]+)"/g,
    // url: はタブやメニューの種類名にも使うので、拡張機能のページを指すものだけを見る。
    /\burl:\s*"([^"]+\.html(?:[?#][^"]*)?)"/g,
  ];
  const references = patterns.flatMap((pattern) => [...text.matchAll(pattern)].map((match) => match[1]));
  return references
    .filter((reference) => !/^[a-z][a-z0-9+.-]*:/i.test(reference) && !reference.startsWith("#"))
    .map((reference) => reference.replace(/[?#].*$/, "").replace(/^\.?\//, ""))
    .filter((reference) => reference && !reference.endsWith("/"));
}

// 拡張子のない参照は、ファイルではなく npm のパッケージ名とみなす。
// Chrome はパッケージ名を解決できず、node_modules も zip に入らないので、拡張機能からは読み込めない。
export function isPackageName(reference: string) {
  return !/\.[a-z0-9]+$/i.test(reference);
}

// 参照しているのに zip に入らないファイル。
export function findMissingFiles(references: string[], files: string[]) {
  const included = new Set(files);
  return [...new Set(references)].filter((reference) => !included.has(reference)).sort();
}
