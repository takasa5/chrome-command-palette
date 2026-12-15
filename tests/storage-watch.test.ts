import { test } from "vitest";
import assert from "node:assert/strict";
import { watchStorage } from "../extension/storage-watch.ts";

type Listener = (changes: Record<string, chrome.storage.StorageChange>) => void;

// 読み出しを手で返せる chrome.storage の代わり。
function fakeArea() {
  const listeners: Listener[] = [];
  let resolveRead!: (items: Record<string, unknown>) => void;
  const read = new Promise<Record<string, unknown>>((resolve) => (resolveRead = resolve));
  const keys: unknown[] = [];
  const area = {
    get: (key: unknown) => (keys.push(key), read),
    onChanged: { addListener: (listener: Listener) => listeners.push(listener) },
  } as unknown as chrome.storage.StorageArea;
  return { area, keys, resolveRead, change: (changes: Record<string, chrome.storage.StorageChange>) => listeners.forEach((l) => l(changes)) };
}

test("読み出した値を渡し、そのあとの変更も渡す", async () => {
  const { area, keys, resolveRead, change } = fakeArea();
  const applied: unknown[] = [];
  const done = watchStorage(area, "theme", (value) => applied.push(value));
  resolveRead({ theme: "dark" });
  await done;
  change({ theme: { newValue: "light" } });
  assert.deepEqual(keys, ["theme"]);
  assert.deepEqual(applied, ["dark", "light"]);
});

test("読み出しを待つ間に届いた変更を、古い読み出しで上書きしない", async () => {
  const { area, resolveRead, change } = fakeArea();
  const applied: unknown[] = [];
  const done = watchStorage(area, "theme", (value) => applied.push(value));
  change({ theme: { newValue: "dark" } });
  resolveRead({ theme: "light" });
  await done;
  assert.deepEqual(applied, ["dark"]);
});

test("他のキーの変更は渡さず、読み出した値を使う", async () => {
  const { area, resolveRead, change } = fakeArea();
  const applied: unknown[] = [];
  const done = watchStorage(area, "theme", (value) => applied.push(value));
  change({ favorites: { newValue: [] } });
  resolveRead({ theme: "light" });
  await done;
  assert.deepEqual(applied, ["light"]);
});

test("値を消したときは undefined を渡す", async () => {
  const { area, resolveRead, change } = fakeArea();
  const applied: unknown[] = [];
  const done = watchStorage(area, "theme", (value) => applied.push(value));
  resolveRead({});
  await done;
  change({ theme: { oldValue: "dark" } });
  assert.deepEqual(applied, [undefined, undefined]);
});
