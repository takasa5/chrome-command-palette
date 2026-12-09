// manifest.json の権限と、ストアの文面（docs/store/listing.md の権限ごとの理由）とプライバシーポリシーが揃っているかを確かめる。

/**
 * manifest.json の permissions と optional_permissions を、並べ替えて返す。
 * @param {any} manifest
 * @returns {string[]}
 */
export function manifestPermissions(manifest) {
  return [...new Set([...(manifest.permissions ?? []), ...(manifest.optional_permissions ?? [])])].sort();
}

/**
 * listing.md の「権限ごとの理由」の表に並ぶ権限を、並べ替えて返す。
 * @param {string} markdown
 * @returns {string[]}
 */
export function listingPermissions(markdown) {
  const section = markdown.split(/^### 権限ごとの理由$/m)[1]?.split(/^#{1,3} /m)[0] ?? "";
  return [...section.matchAll(/^\|\s*`([^`]+)`\s*\|/gm)].map((match) => match[1]).sort();
}

/**
 * manifest.json の権限と listing.md の表のずれを、直し方が分かる文で返す。揃っていれば空の配列。
 * @param {any} manifest
 * @param {string} listing
 * @returns {string[]}
 */
export function listingDifferences(manifest, listing) {
  const declared = manifestPermissions(manifest);
  const explained = listingPermissions(listing);
  return [
    ...declared.filter((p) => !explained.includes(p)).map((p) => `docs/store/listing.md の「権限ごとの理由」に ${p} の行がない。理由を書き足す`),
    ...explained.filter((p) => !declared.includes(p)).map((p) => `docs/store/listing.md の「権限ごとの理由」の ${p} は manifest.json にない。行を消す`),
  ];
}

export const PRIVACY_FILES = ["PRIVACY.md", "PRIVACY.ja.md"];

/**
 * PR で権限が変わったのに、プライバシーポリシーを直していなければ、足りないファイルを文で返す。
 * @param {any} base PR の元の manifest.json
 * @param {any} head PR の manifest.json
 * @param {string[]} changedFiles PR で変わったファイル
 * @returns {string[]}
 */
export function privacyDifferences(base, head, changedFiles) {
  if (manifestPermissions(base).join() === manifestPermissions(head).join()) return [];
  return PRIVACY_FILES.filter((file) => !changedFiles.includes(file)).map(
    (file) => `manifest.json の権限が変わったが、${file} を直していない。権限で扱うデータをプライバシーポリシーに書く`,
  );
}
