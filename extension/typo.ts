// 語の 1 文字の打ち間違い（入れ替わり、抜け、違い、余り）を、語の先頭から比べて探す。Chrome API に依存しない純粋関数だけを置く。
// ページ全体から近いものを探す fuzzy.ts と違い、数の少ないコマンドを、打鍵と同時に調べるのに使う。

// 文字の並びの、始まりと終わり。
export type Range = [start: number, end: number];

// 打ち間違いを探す、入力の最低の文字数。短いほど無関係な候補に当たる。
export const MIN_TYPO_LENGTH = 4;
// 英字の語の先頭か、日本語などの文字。日本語は語の切れ目が分からないので、どの文字からも比べる。
const STARTS = /(?<![\p{L}\p{N}])[\p{L}\p{N}]|[^\p{ASCII}]/gu;

// text の先頭が、token と同じか 1 文字だけ違えば、その長さを返す。違えば null。
function typoLength(token: string, text: string) {
  if (text.startsWith(token)) return token.length;
  let i = 0;
  while (token[i] === text[i]) i++;
  const matches = (from: number, at: number) => text.startsWith(token.slice(from), at);
  if (token[i] === text[i + 1] && token[i + 1] === text[i] && matches(i + 2, i + 2)) return token.length;
  // 4 文字の語は、1 文字違うと別の語になりやすい。英語（more と move）は入れ替わりだけにし、日本語は先頭の 3 文字しか合わないもの（「タブを見」と「タブを閉」）を除く。
  if (token.length === MIN_TYPO_LENGTH && (i === token.length - 1 || !/\P{ASCII}/u.test(token))) return null;
  if (matches(i, i + 1)) return token.length + 1;
  if (/[\p{L}\p{N}]/u.test(text.charAt(i)) && matches(i + 1, i + 1)) return token.length;
  if (matches(i + 1, i)) return token.length - 1;
  return null;
}

// text の中で、token と同じか 1 文字だけ違う部分をすべて返す。どちらも正規化済み。
export function findWordTypos(token: string, text: string): Range[] {
  if (token.length < MIN_TYPO_LENGTH) return [];
  return [...text.matchAll(STARTS)].flatMap(({ index }): Range[] => {
    const length = typoLength(token, text.slice(index));
    return length === null ? [] : [[index, index + length]];
  });
}
