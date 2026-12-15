// chrome.storage の値を読み、変わるたびに apply に渡す。
// 最初の読み出しを待つ間に onChanged で新しい値が届いたら、遅れて返った古い読み出しでは上書きしない。
// chrome.storage の onChanged は、この関数を通して使う（eslint.config.ts）。

export async function watchStorage(area: chrome.storage.StorageArea, key: string, apply: (value: unknown) => void) {
  let changed = false;
  area.onChanged.addListener((changes) => {
    if (!(key in changes)) return;
    changed = true;
    apply(changes[key].newValue);
  });
  const { [key]: value } = await area.get(key);
  if (!changed) apply(value);
}
