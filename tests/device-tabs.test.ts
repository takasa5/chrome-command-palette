import assert from "node:assert/strict";
import { test } from "vitest";
import { translator } from "./support/i18n.ts";
import { deviceTabs, sameDeviceTabs } from "../extension/device-tabs.ts";
import { rankResults } from "../extension/search.ts";
import { fakeTab } from "./support/fakes.ts";

const t = translator("ja");
const device = (deviceName: string, ...urls: (string | [string, string])[]) =>
  ({ deviceName, sessions: [{ window: { tabs: urls.map((u) => (typeof u === "string" ? { url: u, title: u } : { url: u[0], title: u[1] })) } }] }) as unknown as chrome.sessions.Device;

test("デバイスごとのタブを平らにし、http と https だけを同じ URL は 1 つにして残す", () => {
  const tabs = deviceTabs([
    device("Pixel", ["https://a.example/", "A"], "chrome://settings/", "about:blank", "https://a.example/"),
    device("Mac", ["http://b.example/", "B"], "https://a.example/"),
  ]);
  assert.deepEqual(tabs, [
    { deviceName: "Pixel", title: "A", url: "https://a.example/" },
    { deviceName: "Mac", title: "B", url: "http://b.example/" },
  ]);
});

test("タイトルがないタブは URL をタイトルにする", () => {
  const [tab] = deviceTabs([{ deviceName: "Pixel", sessions: [{ window: { tabs: [{ url: "https://a.example/" }] } }] } as unknown as chrome.sessions.Device]);
  assert.equal(tab.title, "https://a.example/");
});

test("上限を超えては取り出さない。デバイスがないときは空", () => {
  assert.equal(deviceTabs([device("Pixel", "https://1.example/", "https://2.example/", "https://3.example/")], 2).length, 2);
  assert.deepEqual(deviceTabs(undefined), []);
  assert.deepEqual(deviceTabs([{ deviceName: "x", sessions: [] } as unknown as chrome.sessions.Device]), []);
});

test("同じかどうかを順番も含めて比べる", () => {
  const a = deviceTabs([device("Pixel", "https://1.example/", "https://2.example/")]);
  assert.ok(sameDeviceTabs(a, [...a]));
  assert.ok(!sameDeviceTabs(a, [a[1], a[0]]));
  assert.ok(!sameDeviceTabs(a, a.slice(1)));
  assert.ok(!sameDeviceTabs(a.slice(0, 1), a));
  // タイトルや端末の名前だけが変わっても描き直す
  assert.ok(!sameDeviceTabs(a, [{ ...a[0], title: "changed" }, a[1]]));
  assert.ok(!sameDeviceTabs(a, [{ ...a[0], deviceName: "iPhone" }, a[1]]));
});

const remote = [{ deviceName: "Pixel", title: "Release notes", url: "https://remote.example/notes" }];

test("入力に当たる他のデバイスのタブを、デバイス名を添えて候補に出す", () => {
  const item = rankResults("release", { t, deviceTabs: remote }).find((r) => r.kind === "deviceTab");
  assert.equal(item?.url, "https://remote.example/notes");
  assert.match(item!.subtitle, /^Pixel · /);
  assert.ok(!rankResults("zzz", { t, deviceTabs: remote }).some((r) => r.kind === "deviceTab"));
});

test("同じ当たり方なら、開いているタブや閉じたタブより下に出す", () => {
  const results = rankResults("notes", {
    t,
    tabs: [fakeTab({ id: 1, windowId: 1, title: "Release notes", url: "https://tab.example/" })],
    closedTabs: [fakeTab({ sessionId: "1", title: "Release notes", url: "https://closed.example/" })],
    deviceTabs: remote,
  });
  const kinds = results.map((r) => r.kind);
  assert.ok(kinds.indexOf("tab") < kinds.indexOf("closedTab"));
  assert.ok(kinds.indexOf("closedTab") < kinds.indexOf("deviceTab"));
});

test("今のデバイスで開いている同じ URL は、他のデバイスのタブを出さない", () => {
  const results = rankResults("notes", { t, tabs: [fakeTab({ id: 1, windowId: 1, title: "Release notes", url: "https://remote.example/notes" })], deviceTabs: remote });
  assert.ok(!results.some((r) => r.kind === "deviceTab"));
});

test("http と https はスキームが先頭にあるものだけを、大文字小文字を問わず残す", () => {
  const tabs = deviceTabs([device("Pixel", "HTTPS://A.EXAMPLE/", "view-source:https://b.example/")]);
  assert.deepEqual(tabs.map((tab) => tab.url), ["HTTPS://A.EXAMPLE/"]);
});

test("URL、タイトル、デバイス名のどれかが変われば同じとみなさない", () => {
  const first = { deviceName: "Pixel", title: "A", url: "https://a.example/" };
  const second = { deviceName: "Pixel", title: "B", url: "https://b.example/" };
  const a = [first, second];
  assert.ok(!sameDeviceTabs(a, [first, { ...second, url: "https://c.example/" }]));
  assert.ok(!sameDeviceTabs(a, [first, { ...second, title: "C" }]));
  assert.ok(!sameDeviceTabs(a, [first, { ...second, deviceName: "Mac" }]));
});
