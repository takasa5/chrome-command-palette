// manifest.json で、拡張機能が外部と通信できるようになる設定を見つける。外部サービスにデータを送らないため。

// manifest.json のうち、外部との通信にかかわる設定。content_security_policy は Manifest V2 では文字列。
interface Manifest {
  host_permissions?: string[];
  optional_host_permissions?: string[];
  externally_connectable?: unknown;
  content_security_policy?: string | Record<string, string>;
  // ほかの設定は見ない。
  [key: string]: unknown;
}

// 外部と通信できるようになる manifest.json の設定を、直し方が分かる文で返す。なければ空の配列。
export function networkAccess(manifest: Manifest) {
  const problems: string[] = [];
  for (const key of ["host_permissions", "optional_host_permissions"] as const) {
    if (manifest[key]?.length) problems.push(`${key} がある: ${manifest[key]!.join(", ")}`);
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
