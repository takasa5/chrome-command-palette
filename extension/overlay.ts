// 今のページの上にパレットを重ねて開く。
// toggleOverlay は background.ts が chrome.scripting でページへ送り込むので、外の変数を参照しない。

// パレットを読み込む前に押したキーを、入力欄へ渡す内容に直す。
export function applyBufferedKeys(keys: string[]) {
  let text = "";
  for (const key of keys) {
    if (key === "Enter") return { text, submit: true };
    if (key === "Backspace") text = text.slice(0, -1);
    else if ([...key].length === 1) text += key;
  }
  return { text, submit: false };
}

// パレットを読み込む前にためたキー（keys）と、返事を待つ間に入力欄へ打った文字（typed）から、入力欄の中身を決める。
// ためていたキーはそれより先に打ったものなので、前に付ける。
// search は、検索をやり直すか。入力欄に打った文字はもう検索しているので、ためた文字がなければやり直さない。
// やり直すと、履歴やブックマークがそろうまで候補がコマンドとタブだけに戻り、選んでいた行が消える。
// 入力欄が空なら、まだ候補を出していないことがあるので出す。
export function mergeBufferedKeys(keys: string[], typed: string) {
  const { text, submit } = applyBufferedKeys(keys);
  return { value: text + typed, search: text !== "" || typed === "", submit };
}

// 開いていれば閉じる。ページの外にフォーカスがあれば、何もせずに返す。
// パレットの iframe とは chrome.runtime のメッセージでやり取りし、ページからは偽装できないようにする。
// colorScheme は iframe の color-scheme。パレットのテーマと揃える（theme.ts の colorScheme）。
declare global {
  interface Window {
    // 開いているパレットを閉じる関数。同じページで 2 回目に呼ばれたときに使う。
    __commandPalette?: { close(): void } | null;
  }
}

export function toggleOverlay(src: string, colorScheme = "light dark") {
  if (window.__commandPalette) {
    window.__commandPalette.close();
    return "closed";
  }
  // フォーカスのあった iframe が消えると（重ねたパレットを閉じた直後など）、ページにフォーカスが残っていても hasFocus は false になる。
  // window.focus() で直してから判定する。アドレスバーにあるフォーカスは奪えないので、そのときは false のまま。
  if (!document.hasFocus()) window.focus();
  // 重ねてもフォーカスを移せないので、background.ts が新しいタブで開く。
  if (!document.hasFocus()) return "unfocused";

  const html = document.documentElement;
  const active = document.activeElement;
  const previousFocus = active instanceof HTMLElement || active instanceof SVGElement ? active : null;
  const previousOverflow = html.style.overflow;
  const keys: string[] = [];
  let ready = false;

  // ページの CSS が届かないよう、独自の要素名と閉じた Shadow DOM に入れる。
  const host = document.createElement("command-palette-overlay");
  host.style.cssText = "all: initial !important";
  const root = host.attachShadow({ mode: "closed" });
  const style = document.createElement("style");
  style.textContent = `
    dialog {
      position: fixed;
      inset: 0;
      width: 100vw;
      height: 100vh;
      max-width: none;
      max-height: none;
      margin: 0;
      padding: 0;
      overflow: hidden;
      border: 0;
      outline: 0;
      background: transparent;
    }
    dialog::backdrop {
      background: transparent;
    }
    iframe {
      display: block;
      width: 100%;
      height: 100%;
      border: 0;
      background: transparent;
      /* パレットと揃えないと、Chrome が iframe を不透明に塗る。 */
      color-scheme: ${colorScheme};
    }
  `;
  const dialog = document.createElement("dialog");
  // 読み込み途中の iframe がフォーカスを受けるとその間のキーが消えるので、ダイアログ自身にフォーカスを置く。
  dialog.tabIndex = -1;
  const frame = document.createElement("iframe");
  frame.allow = "clipboard-write";
  frame.src = src;
  root.append(style, dialog);

  // 読み込みが終わるまでのキーはページへ渡さず、ためておいてパレットへ渡す。
  const holdKeys = (event: KeyboardEvent) => {
    if (ready) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.type !== "keydown" || event.isComposing || event.repeat) return;
    if (event.key === "Escape") close();
    else if (!event.metaKey && !event.ctrlKey && !event.altKey) keys.push(event.key);
  };
  const keyEvents = ["keydown", "keypress", "keyup"] as const;

  const onMessage = (message: { type?: string }, _sender: chrome.runtime.MessageSender, sendResponse: (response: string[]) => void) => {
    if (message.type === "palette-ready") {
      ready = true;
      frame.focus();
      sendResponse(keys);
    } else if (message.type === "close-palette") {
      close();
    }
  };

  function close() {
    window.__commandPalette = null;
    chrome.runtime.onMessage.removeListener(onMessage);
    keyEvents.forEach((type) => window.removeEventListener(type, holdKeys, true));
    dialog.close();
    host.remove();
    html.style.overflow = previousOverflow;
    previousFocus?.focus({ preventScroll: true });
  }

  chrome.runtime.onMessage.addListener(onMessage);
  keyEvents.forEach((type) => window.addEventListener(type, holdKeys, true));
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    close();
  });
  html.append(host);
  // モーダルにすると最前面に出て、ページの残りはクリックもフォーカスも受け付けなくなる。
  dialog.showModal();
  // 開くときに iframe へフォーカスが移らないよう、開いてから入れる。
  dialog.focus();
  dialog.append(frame);
  html.style.overflow = "hidden";
  window.__commandPalette = { close };
  return "opened";
}
