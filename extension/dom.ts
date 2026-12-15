// 画面の要素の取り出しと、エラーの文言。DOM の型だけに依存し、Chrome API には依存しない。

// 見つけた要素が type の要素であることを確かめて返す。HTML と合わない（ない、種類が違う）ときは、開いた時点で落とす。
// getElementById(...) as HTMLInputElement のように型を決めつけると、HTML を変えたときに型では気づけないため。
export function ensureElement<T>(found: unknown, type: abstract new (...args: never[]) => T, name: string): T {
  if (found instanceof type) return found;
  throw new Error(`${name} は ${type.name} の要素ではない`);
}

export function byId<T extends Element>(id: string, type: abstract new (...args: never[]) => T) {
  return ensureElement(document.getElementById(id), type, `#${id}`);
}

export function bySelector<T extends Element>(selector: string, type: abstract new (...args: never[]) => T) {
  return ensureElement(document.querySelector(selector), type, selector);
}

// root の中の selector の要素。byId と同じく、種類を確かめる。
export function child<T extends Element>(root: ParentNode, selector: string, type: abstract new (...args: never[]) => T) {
  return ensureElement(root.querySelector(selector), type, selector);
}

// data-* 属性の値。HTML に書き忘れていれば、開いた時点で落とす。
export function dataOf(element: HTMLElement, name: string) {
  const value = element.dataset[name];
  if (value === undefined) throw new Error(`data-${name} がない`);
  return value;
}

// catch で受けた値の文言。Chrome の API は Error で失敗するが、Error 以外が投げられても文字にして出す。
export function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}
