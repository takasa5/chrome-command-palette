// 同期している他のデバイスで開いているタブ。chrome.sessions.getDevices の結果を、候補にするタブへ平らにする。

import { t } from "./i18n.ts";
import { scoreFields, stripUrl, type Item, type Scope } from "./search.ts";

export interface DeviceTab {
  deviceName: string;
  title: string;
  url: string;
}

// 候補に出す他のデバイスのタブの上限。デバイスとタブが多いときに、一覧が埋まらないようにする。
export const DEVICE_TAB_LIMIT = 300;

// デバイスごとに、開いているウィンドウのタブを順に取り出す。http と https のページだけを、同じ URL は 1 つにして、上限まで。
// chrome://、拡張機能のページ、about:blank などは今のデバイスで開けない、または開く意味がないので外す。
export function deviceTabs(devices: chrome.sessions.Device[] | null | undefined, limit = DEVICE_TAB_LIMIT) {
  const seen = new Set<string>();
  const tabs: DeviceTab[] = [];
  for (const device of devices ?? []) {
    for (const session of device.sessions ?? []) {
      for (const tab of session.window?.tabs ?? []) {
        const url = tab.url;
        if (!url || !/^https?:\/\//i.test(url) || seen.has(url)) continue;
        seen.add(url);
        tabs.push({ deviceName: device.deviceName, title: tab.title || url, url });
        if (tabs.length >= limit) return tabs;
      }
    }
  }
  return tabs;
}

// 読み直した他のデバイスのタブが前と同じか。同じなら描き直さない。
export function sameDeviceTabs(a: DeviceTab[], b: DeviceTab[]) {
  return a.length === b.length && a.every((tab, i) => tab.url === b[i].url && tab.title === b[i].title && tab.deviceName === b[i].deviceName);
}

export async function loadDeviceTabs() {
  return deviceTabs(await chrome.sessions.getDevices());
}

function filterDeviceTabs(query: string, tabs: DeviceTab[]) {
  if (!query.trim()) return tabs;
  return tabs.filter((tab) => scoreFields(query, [{ text: tab.title }, { text: stripUrl(tab.url), weight: 0.7 }, { text: tab.deviceName, weight: 0.5 }], { fuzzy: true }) > 0);
}

// 「Open tabs on other devices」コマンドから入る。キーワードはないので、Backspace で戻ると入力は空になる。
export const deviceTabsScope: Scope = {
  keyword: "",
  get title() {
    return t("deviceTabsTitle");
  },
  search: async (query): Promise<Item[]> => {
    const tabs = await loadDeviceTabs();
    if (tabs.length === 0) {
      return [{ kind: "deviceTab", key: "deviceTab:empty", title: t("deviceTabsEmpty"), subtitle: t("deviceTabsEmptyHint"), run: () => {} }];
    }
    return filterDeviceTabs(query, tabs).map((tab) => ({
      kind: "deviceTab",
      key: `deviceTab:${tab.url}`,
      title: tab.title,
      subtitle: `${tab.deviceName} · ${stripUrl(tab.url)}`,
      url: tab.url,
      run: (ctx) => ctx.navigate(tab.url),
    }));
  },
};
