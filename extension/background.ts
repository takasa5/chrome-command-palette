import { toggleOverlay } from "./overlay.ts";
import { isPaletteTab, paletteUrlOf } from "./palette-url.ts";
import { colorScheme, getTheme } from "./theme.ts";
import { SPACES_KEY, SPACE_WINDOWS_KEY, forgetSpace, forgetWindow, removeSpace, upsertSpace, withSavedWindow, type Space, type SpaceLink, type SpaceWindows } from "./spaces.ts";
import { USAGE_STORAGE_KEY, forgetUrls, recordUsage, type Usage } from "./usage.ts";

// タブや履歴に残るパレットの URL。拡張機能の ID が入る。
const paletteUrl = paletteUrlOf(chrome.runtime.id);
// ページに重ねる iframe の URL。use_dynamic_url により、ID の代わりに起動ごとに変わる値が入るので、
// サイトが palette.html を読み込んで拡張機能を入れているか調べることはできない。
const embedUrl = chrome.runtime.getURL("palette.html");

// 今のページの上にパレットを開く。次のときは、新しいタブで開く。
// - chrome:// など、スクリプトを入れられないページ
// - アドレスバーなど、ページの外にフォーカスがあるとき。Chrome はページにフォーカスを奪わせないので、重ねても入力できない
// パレットには一度だけ使える合言葉で開いたタブを渡し、他のサイトに埋め込まれたときは動かないようにする。
chrome.commands.onCommand.addListener((command, tab) => void openPalette(command, tab));

async function openPalette(command: string, tab: chrome.tabs.Tab | undefined) {
  if (command !== "open-palette" || !tab?.id) return;
  if (isPaletteTab(tab, paletteUrl)) return;
  const token = crypto.randomUUID();
  const key = `overlay:${token}`;
  // ページに重ねたパレットは localStorage が分けられることがあるので、テーマは URL で渡す。
  const [theme] = await Promise.all([getTheme(), chrome.storage.session.set({ [key]: tab.id })]);
  const result = await runToggleOverlay(tab.id, [`${embedUrl}?overlay=${token}&theme=${theme}`, colorScheme(theme)]);
  if (result === "opened") return;
  await chrome.storage.session.remove(key);
  if (result === "closed") return;
  await chrome.tabs.create({ url: `${paletteUrl}?focus`, windowId: tab.windowId, index: tab.index + 1 });
}

// スクリプトを入れられないページでは "blocked" を返す。
async function runToggleOverlay(tabId: number, args: Parameters<typeof toggleOverlay>) {
  try {
    const [{ result }] = await chrome.scripting.executeScript({ target: { tabId }, func: toggleOverlay, args });
    return result;
  } catch {
    return "blocked";
  }
}

// タブを離れた時刻を記録する。Chrome が閉じると消えるが、再起動後は lastAccessed も起動時刻に戻るので問題ない。
// onActivated は直前のタブを教えてくれないので、最後に表示し始めたタブを直前のタブとみなす。
chrome.tabs.onActivated.addListener((activeInfo) => void recordLeftTab(activeInfo));

async function recordLeftTab({ tabId, windowId }: { tabId: number; windowId: number }) {
  const others = (await chrome.tabs.query({ windowId })).filter((tab) => tab.id !== tabId);
  if (others.length === 0) return;
  const previous = others.reduce((a, b) => (b.lastAccessed > a.lastAccessed ? b : a));
  await chrome.storage.session.set({ [String(previous.id)]: Date.now() });
}

chrome.tabs.onRemoved.addListener((tabId) => void chrome.storage.session.remove(String(tabId)));

// パレットで選んだ記録とスペースは、ここだけで順番に書き換える。
// パレットと履歴の削除が同時に書くと、片方の変更が古い記録で上書きされる（消したページが残るなど）ため。
let storageWrites: Promise<unknown> = Promise.resolve();

function updateStored<T>(area: chrome.storage.StorageArea, key: string, empty: T, change: (value: T) => T) {
  const write = storageWrites.then(async () => {
    const { [key]: value = empty } = (await area.get(key)) as Record<string, T | undefined>;
    const next = change(value);
    if (next !== value) await area.set({ [key]: next });
    return next;
  });
  storageWrites = write.catch(() => {});
  return write;
}

function updateUsage(change: (usage: Usage) => Usage) {
  return updateStored<Usage>(chrome.storage.local, USAGE_STORAGE_KEY, {}, change);
}

function updateSpaces(change: (spaces: Space[]) => Space[]) {
  return updateStored<Space[]>(chrome.storage.local, SPACES_KEY, [], change);
}

function updateSpaceWindows(change: (windows: SpaceWindows) => SpaceWindows) {
  return updateStored<SpaceWindows>(chrome.storage.session, SPACE_WINDOWS_KEY, {}, change);
}

chrome.runtime.onMessage.addListener((message: { type?: unknown; key?: unknown }, _sender, sendResponse) => {
  if (message.type !== "record-usage") return;
  updateUsage((usage) => recordUsage(usage, message.key, Date.now())).then(sendResponse, () => sendResponse(null));
  return true;
});

// 閲覧履歴から消したページは、パレットで選んだ記録からも消す。
chrome.history.onVisitRemoved.addListener((removed) => void updateUsage((usage) => forgetUrls(usage, removed)));

// スペースの保存、削除と、どのウィンドウでどのスペースを開いているかの記録（spaces.ts）。
type SpaceMessage =
  | { type: "save-space"; space: Space; windowId: number; tabs: SpaceLink[] }
  | { type: "open-space"; name: string; windowId: number; tabs: SpaceLink[] }
  | { type: "sync-space"; space: Space; windows: SpaceWindows }
  | { type: "delete-space"; name: string };
const SPACE_MESSAGES = new Set<unknown>(["save-space", "open-space", "sync-space", "delete-space"] satisfies SpaceMessage["type"][]);

async function handleSpaceMessage(message: SpaceMessage) {
  if (message.type === "save-space") {
    await updateSpaces((spaces) => upsertSpace(spaces, message.space));
    await updateSpaceWindows((windows) => withSavedWindow(windows, message.windowId, { name: message.space.name, tabs: message.tabs }));
  } else if (message.type === "open-space") {
    await updateSpaceWindows((windows) => ({ ...windows, [String(message.windowId)]: { name: message.name, tabs: message.tabs } }));
  } else if (message.type === "sync-space") {
    await updateSpaces((spaces) => upsertSpace(spaces, message.space));
    await updateSpaceWindows((windows) => ({ ...windows, ...message.windows }));
  } else {
    await updateSpaces((spaces) => removeSpace(spaces, message.name));
    await updateSpaceWindows((windows) => forgetSpace(windows, message.name));
  }
}

chrome.runtime.onMessage.addListener((message: { type?: unknown }, _sender, sendResponse) => {
  if (!SPACE_MESSAGES.has(message.type)) return;
  handleSpaceMessage(message as SpaceMessage).then(
    () => sendResponse({ ok: true }),
    (error: unknown) => sendResponse({ error: String(error) }),
  );
  return true;
});

chrome.windows.onRemoved.addListener((windowId) => void updateSpaceWindows((windows) => forgetWindow(windows, windowId)));
