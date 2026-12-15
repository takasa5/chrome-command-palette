// ウィンドウを別のディスプレイへ動かすための計算。座標は chrome.system.display の workArea と
// chrome.windows の left / top / width / height と同じ、画面全体での DIP。

type Display = Pick<chrome.system.display.DisplayUnitInfo, "workArea"> & Partial<Pick<chrome.system.display.DisplayUnitInfo, "isEnabled" | "mirroringSourceId">>;
type Bounds = chrome.system.display.Bounds;

// 移動先にできるディスプレイ。ミラーリングしている側と無効なディスプレイは除き、左から（同じなら上から）並べる。
export function usableDisplays<D extends Display>(displays: D[]) {
  return displays
    .filter((display) => display.isEnabled !== false && !display.mirroringSourceId)
    .sort((a, b) => a.workArea.left - b.workArea.left || a.workArea.top - b.workArea.top);
}

function overlap(bounds: Bounds, area: Bounds) {
  const width = Math.min(bounds.left + bounds.width, area.left + area.width) - Math.max(bounds.left, area.left);
  const height = Math.min(bounds.top + bounds.height, area.top + area.height) - Math.max(bounds.top, area.top);
  return Math.max(0, width) * Math.max(0, height);
}

// ウィンドウ（bounds）がいるディスプレイ。重なる面積が一番大きいものにし、どれにも重ならなければ先頭にする。
export function displayOf<D extends Display>(displays: D[], bounds: Bounds) {
  let best = displays[0] ?? null;
  let bestArea = 0;
  for (const display of displays) {
    const area = overlap(bounds, display.workArea);
    if (area > bestArea) [best, bestArea] = [display, area];
  }
  return best;
}

// ウィンドウ（bounds）のいるディスプレイと、その次のディスプレイ。最後のディスプレイの次は先頭に戻る。
// 移動先がない（ディスプレイが 1 つ以下）ときは null。
export function nextDisplayMove<D extends Display>(displays: D[], bounds: Bounds) {
  const usable = usableDisplays(displays);
  if (usable.length < 2) return null;
  const from = displayOf(usable, bounds);
  const to = usable[(usable.indexOf(from) + 1) % usable.length];
  return { from, to };
}

// ウィンドウの位置と大きさ。chrome.windows の型では省略できるが、通常のウィンドウには必ずある。
export function windowBounds(win: Pick<chrome.windows.Window, "left" | "top" | "width" | "height">): Bounds {
  return { left: win.left ?? 0, top: win.top ?? 0, width: win.width ?? 0, height: win.height ?? 0 };
}

// from の workArea の中での位置と大きさの割合を保ったまま、to の workArea へ移した bounds。
// はみ出さないよう、大きさは to の workArea 以下にし、位置は workArea の中に収める。
export function boundsOnDisplay(bounds: Bounds, from: Display, to: Display) {
  const a = from.workArea;
  const b = to.workArea;
  const width = Math.min(b.width, Math.round((bounds.width * b.width) / a.width));
  const height = Math.min(b.height, Math.round((bounds.height * b.height) / a.height));
  const left = b.left + Math.round(((bounds.left - a.left) * b.width) / a.width);
  const top = b.top + Math.round(((bounds.top - a.top) * b.height) / a.height);
  return {
    left: Math.min(Math.max(left, b.left), b.left + b.width - width),
    top: Math.min(Math.max(top, b.top), b.top + b.height - height),
    width,
    height,
  };
}
