// Alt+1〜9（Mac は Option+1〜9）で、表示中の候補の 1〜9 番目をそのまま実行する。

const QUICK_PICK_COUNT = 9;

// 押されたキーが何番目の候補か（0 から）。Alt+数字でなければ null。
// Mac の Option+数字は event.key が記号（¡ など）になるので、event.code で見る。
// Ctrl+Alt（Windows の AltGr）や Cmd と一緒に押したときは、文字の入力や他のショートカットなので使わない。
type Modifiers = Pick<KeyboardEvent, "altKey" | "ctrlKey" | "metaKey">;

export function quickPickIndex({ altKey, ctrlKey, metaKey, code }: Modifiers & { code?: string }) {
  if (!altKey || ctrlKey || metaKey) return null;
  const match = /^Digit([1-9])$/.exec(code ?? "");
  return match ? Number(match[1]) - 1 : null;
}

// キーを押す、離すたびに、行のキーの表示を出すか決める。Alt（Option）だけを押している間に出す。
// Ctrl+Alt（AltGr）や Cmd と一緒のときは quickPickIndex が実行しないので出さない。
export function showsQuickPick({ altKey, ctrlKey, metaKey }: Modifiers) {
  return altKey && !ctrlKey && !metaKey;
}

// platform は navigator.userAgentData.platform（"macOS" など）か navigator.platform（"MacIntel" など）。
export function isMacPlatform(platform: string | null | undefined) {
  return /^mac/i.test(platform ?? "");
}

// 候補の行に出す、押すキー。Mac はメニューと同じ記号で、それ以外は Alt+ で書く。
export function quickPickLabel(index: number, mac: boolean) {
  if (index < 0 || index >= QUICK_PICK_COUNT) return "";
  return mac ? `⌥${index + 1}` : `Alt+${index + 1}`;
}
