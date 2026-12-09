// テストで i18n.ts の t の代わりに使う、_locales の messages.json から文言を作る関数。

import { readFileSync } from "node:fs";
import { formatMessage } from "../../extension/i18n.ts";
import type { Translate } from "../../extension/search.ts";

export type Messages = Record<string, NonNullable<Parameters<typeof formatMessage>[0]>>;

export function loadMessages(locale: string): Messages {
  return JSON.parse(readFileSync(new URL(`../../extension/_locales/${locale}/messages.json`, import.meta.url), "utf8"));
}

// chrome.i18n.getMessage と同じく、置き換える値は文字列にしてから埋める。
export function translator(locale: string): Translate {
  const messages = loadMessages(locale);
  return (key, ...substitutions) => formatMessage(messages[key], substitutions.map(String));
}
