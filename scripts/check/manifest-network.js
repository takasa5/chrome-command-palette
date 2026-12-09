// manifest.json で、拡張機能が外部と通信できるようになる設定を見つける。外部サービスにデータを送らないため。

/**
 * 外部と通信できるようになる manifest.json の設定を、直し方が分かる文で返す。なければ空の配列。
 * @param {any} manifest manifest.json の中身
 * @returns {string[]}
 */
export function networkAccess(manifest) {
  const problems = [];
  for (const key of ["host_permissions", "optional_host_permissions"]) {
    if (manifest[key]?.length) problems.push(`${key} がある: ${manifest[key].join(", ")}`);
  }
  if (manifest.externally_connectable) problems.push("externally_connectable がある");
  const csp = manifest.content_security_policy;
  const policies = typeof csp === "string" ? [csp] : Object.values(csp ?? {});
  for (const policy of policies) {
    // 外部のオリジン（https: や wss:、ホスト名、*）を許す source があれば落とす。'self' や 'none' のような予約語だけなら通す
    const sources = policy.split(";").flatMap((directive) => directive.trim().split(/\s+/).slice(1));
    const external = sources.filter((source) => !/^'[^']*'$/.test(source));
    if (external.length) problems.push(`content_security_policy が外部を許している: ${external.join(" ")}`);
  }
  return problems;
}
