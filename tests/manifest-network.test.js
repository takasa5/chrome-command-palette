import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { networkAccess } from "../scripts/check/manifest-network.js";

test("manifest.json に外部と通信できるようになる設定がない（拡張機能から外部にデータを送らない）", () => {
  const manifest = JSON.parse(readFileSync(new URL("../extension/manifest.json", import.meta.url), "utf8"));
  assert.deepEqual(networkAccess(manifest), []);
});

test("networkAccess は host_permissions、externally_connectable、外部を許す CSP を知らせる", () => {
  assert.deepEqual(networkAccess({ permissions: ["tabs"] }), []);
  assert.deepEqual(networkAccess({ host_permissions: [] }), []);
  assert.deepEqual(
    networkAccess({
      host_permissions: ["https://example.com/*"],
      optional_host_permissions: ["<all_urls>"],
      externally_connectable: { matches: ["https://example.com/*"] },
    }),
    ["host_permissions がある: https://example.com/*", "optional_host_permissions がある: <all_urls>", "externally_connectable がある"],
  );
  assert.deepEqual(networkAccess({ content_security_policy: { extension_pages: "script-src 'self'; object-src 'self'" } }), []);
  assert.deepEqual(networkAccess({ content_security_policy: { extension_pages: "script-src 'self'; connect-src https://api.example.com" } }), [
    "content_security_policy が外部を許している: https://api.example.com",
  ]);
});
