import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { fakeContext, fakeTab, recordChrome } from "./support/fakes.ts";
import { addToReadingList, markAsRead, readingListScope } from "../extension/reading-list.ts";
import { deviceTabsScope } from "../extension/device-tabs.ts";
import { runItem } from "./support/items.ts";

const entry = (url: string, title: string, hasBeenRead = false, creationTime = 1) => ({ url, title, hasBeenRead, creationTime, lastUpdateTime: 1 });

describe("リーディングリストに追加する", () => {
  it("まだなければ未読で追加し、タイトルがなければ URL をタイトルにする", async () => {
    const calls = recordChrome({ "readingList.query": () => [] });
    await addToReadingList(fakeTab({ url: "https://a.test/", title: "" }));
    assert.deepEqual(calls, [
      ["readingList.query", { url: "https://a.test/" }],
      ["readingList.addEntry", { title: "https://a.test/", url: "https://a.test/", hasBeenRead: false }],
    ]);
    assert.equal(calls.pending(), 0);
  });

  it("すでにあれば追加しない", async () => {
    const calls = recordChrome({ "readingList.query": () => [entry("https://a.test/", "A")] });
    await addToReadingList(fakeTab({ url: "https://a.test/", title: "A" }));
    assert.deepEqual(calls.map(([name]) => name), ["readingList.query"]);
  });

  it("http と https 以外のページは追加できないと知らせる", async () => {
    const calls = recordChrome();
    await assert.rejects(addToReadingList(fakeTab({ url: "chrome://settings" })), /readingListCannotAdd/);
    assert.deepEqual(calls, []);
  });
});

describe("既読にする", () => {
  it("未読なら既読にし、既読なら何もしない", async () => {
    let calls = recordChrome({ "readingList.query": () => [entry("https://a.test/", "A")] });
    await markAsRead(fakeTab({ url: "https://a.test/" }));
    assert.deepEqual(calls, [
      ["readingList.query", { url: "https://a.test/" }],
      ["readingList.updateEntry", { url: "https://a.test/", hasBeenRead: true }],
    ]);
    assert.equal(calls.pending(), 0);
    calls = recordChrome({ "readingList.query": () => [entry("https://a.test/", "A", true)] });
    await markAsRead(fakeTab({ url: "https://a.test/" }));
    assert.deepEqual(calls.map(([name]) => name), ["readingList.query"]);
  });

  it("リーディングリストになければ知らせる", async () => {
    recordChrome({ "readingList.query": () => [] });
    await assert.rejects(markAsRead(fakeTab({ url: "https://a.test/" })), /readingListNotFound/);
  });
});

describe("リーディングリストの一覧（readingListScope）", () => {
  it("未読か既読かと URL を添えて出し、選ぶとそのページを開く", async () => {
    recordChrome({ "readingList.query": () => [entry("https://www.a.test/x", "A", true, 1), entry("https://b.test/", "", false, 2)] });
    assert.equal(readingListScope.title, "readingListTitle");
    const items = await readingListScope.search("");
    assert.deepEqual(
      items.map(({ kind, key, title, subtitle, url }) => ({ kind, key, title, subtitle, url })),
      [
        { kind: "readingList", key: "readingList:https://b.test/", title: "https://b.test/", subtitle: "readingListUnread · b.test/", url: "https://b.test/" },
        { kind: "readingList", key: "readingList:https://www.a.test/x", title: "A", subtitle: "readingListRead · a.test/x", url: "https://www.a.test/x" },
      ],
    );
    const opened: string[] = [];
    await runItem(items[1]).run(fakeContext({ navigate: async (url) => void opened.push(url) }));
    assert.deepEqual(opened, ["https://www.a.test/x"]);
  });

  it("入力で絞り込み、空のときは空であることを知らせる", async () => {
    let calls = recordChrome({ "readingList.query": () => [entry("https://a.test/", "Alpha"), entry("https://b.test/", "Beta")] });
    assert.deepEqual((await readingListScope.search("beta")).map((item) => item.title), ["Beta"]);
    assert.deepEqual(calls, [["readingList.query", {}]]);
    calls = recordChrome({ "readingList.query": () => [] });
    const [empty] = await readingListScope.search("");
    assert.deepEqual([empty.kind, empty.key, empty.title, empty.subtitle], ["readingList", "readingList:empty", "readingListEmpty", "readingListEmptyHint"]);
  });
});

describe("他のデバイスのタブの一覧（deviceTabsScope）", () => {
  const devices = [{ deviceName: "Pixel", sessions: [{ window: { tabs: [{ url: "https://www.a.test/x", title: "Alpha" }, { url: "https://b.test/", title: "Beta" }] } }] }];

  it("デバイス名と URL を添えて出し、選ぶとそのページを開く", async () => {
    recordChrome({ "sessions.getDevices": () => devices });
    assert.equal(deviceTabsScope.title, "deviceTabsTitle");
    const items = await deviceTabsScope.search(" ");
    assert.deepEqual(
      items.map(({ kind, key, title, subtitle, url }) => ({ kind, key, title, subtitle, url })),
      [
        { kind: "deviceTab", key: "deviceTab:https://www.a.test/x", title: "Alpha", subtitle: "Pixel · a.test/x", url: "https://www.a.test/x" },
        { kind: "deviceTab", key: "deviceTab:https://b.test/", title: "Beta", subtitle: "Pixel · b.test/", url: "https://b.test/" },
      ],
    );
    const opened: string[] = [];
    await runItem(items[0]).run(fakeContext({ navigate: async (url) => void opened.push(url) }));
    assert.deepEqual(opened, ["https://www.a.test/x"]);
  });

  it("タイトル、URL、デバイス名のあいまいな一致で絞り込む", async () => {
    recordChrome({ "sessions.getDevices": () => devices });
    assert.deepEqual((await deviceTabsScope.search("bta")).map((item) => item.title), ["Beta"]);
    assert.deepEqual((await deviceTabsScope.search("b.test")).map((item) => item.title), ["Beta"]);
    assert.deepEqual((await deviceTabsScope.search("pixel")).map((item) => item.title), ["Alpha", "Beta"]);
    assert.deepEqual(await deviceTabsScope.search("zzz"), []);
  });

  it("他のデバイスのタブがなければ知らせる", async () => {
    recordChrome({ "sessions.getDevices": () => [{ deviceName: "Pixel" }] });
    const [empty] = await deviceTabsScope.search("");
    assert.deepEqual([empty.kind, empty.key, empty.title, empty.subtitle], ["deviceTab", "deviceTab:empty", "deviceTabsEmpty", "deviceTabsEmptyHint"]);
  });
});
