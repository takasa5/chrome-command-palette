// chrome.storage から読んだ設定の値を、既定値の型に合わせる。Chrome API に依存しない。
// storage の値は型が決まっていない（unknown）ので、as で決めつけずに、既定値と同じ型のものだけを使う。

type Setting = string | number | boolean;

// stored のうち、defaults にあるキーで同じ型の値だけを使い、ない、または型が違うキーは既定値にする。
export function withDefaults<T extends Record<string, Setting>>(stored: Record<string, unknown>, defaults: T): T {
  const result = { ...defaults };
  for (const key of Object.keys(defaults) as (keyof T & string)[]) {
    const value = stored[key];
    if (typeof value === typeof defaults[key]) result[key] = value as T[typeof key];
  }
  return result;
}
