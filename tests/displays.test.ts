import assert from "node:assert/strict";
import { test } from "vitest";
import { boundsOnDisplay, displayOf, nextDisplayMove, usableDisplays, windowBounds } from "../extension/displays.ts";
import { COMMANDS } from "../extension/commands.ts";
import { fakeContext, recordChrome, recordLeave } from "./support/fakes.ts";

const display = (id: string, left: number, top: number, width: number, height: number, extra: { mirroringSourceId?: string; isEnabled?: boolean } = {}) => ({ id, workArea: { left, top, width, height }, ...extra });
// 左に 1920x1040 のメイン、右に 1280x680 のサブ。
const main = display("main", 0, 0, 1920, 1040);
const sub = display("sub", 1920, 0, 1280, 680);

test("移動先のディスプレイは左から並べ、ミラーリングしている側と無効なものは除く", () => {
  const above = display("above", 0, -1080, 1920, 1040);
  const mirror = display("mirror", 0, 0, 1920, 1040, { mirroringSourceId: "main" });
  const off = display("off", 4000, 0, 800, 600, { isEnabled: false });
  assert.deepEqual(usableDisplays([sub, mirror, main, off, above]).map((d) => d.id), ["above", "main", "sub"]);
});

test("ウィンドウは重なる面積が一番大きいディスプレイにいるとみなす", () => {
  assert.equal(displayOf([main, sub], { left: 1500, top: 0, width: 800, height: 600 }), main);
  assert.equal(displayOf([main, sub], { left: 1800, top: 0, width: 800, height: 600 }), sub);
  assert.equal(displayOf([main, sub], { left: -5000, top: 0, width: 800, height: 600 }), main);
});

test("次のディスプレイへ移し、最後のディスプレイからは先頭へ戻る", () => {
  const third = display("third", 3200, 0, 1920, 1040);
  const bounds = (left: number) => ({ left, top: 100, width: 800, height: 600 });
  assert.deepEqual(nextDisplayMove([main, sub, third], bounds(100)), { from: main, to: sub });
  assert.deepEqual(nextDisplayMove([main, sub, third], bounds(2000)), { from: sub, to: third });
  assert.deepEqual(nextDisplayMove([main, sub, third], bounds(3300)), { from: third, to: main });
});

test("ディスプレイが 1 つしかなければ移さない", () => {
  const mirror = display("mirror", 0, 0, 1920, 1040, { mirroringSourceId: "main" });
  assert.equal(nextDisplayMove([main], { left: 0, top: 0, width: 800, height: 600 }), null);
  assert.equal(nextDisplayMove([main, mirror], { left: 0, top: 0, width: 800, height: 600 }), null);
});

test("workArea の中での位置と大きさの割合を保って移す", () => {
  assert.deepEqual(boundsOnDisplay({ left: 480, top: 260, width: 960, height: 520 }, main, sub), {
    left: 2240,
    top: 170,
    width: 640,
    height: 340,
  });
  assert.deepEqual(boundsOnDisplay({ left: 0, top: 0, width: 1920, height: 1040 }, main, sub), sub.workArea);
});

test("移した先の workArea からはみ出さない", () => {
  // 元のディスプレイから右下へはみ出していたウィンドウ。
  assert.deepEqual(boundsOnDisplay({ left: 1500, top: 900, width: 2400, height: 300 }, main, sub), {
    left: 1920,
    top: 484,
    width: 1280,
    height: 196,
  });
});

test("左端が同じディスプレイは上から並べる", () => {
  const upper = display("upper", 0, -1080, 1920, 1040);
  const lower = display("lower", 0, 0, 1920, 1040);
  assert.deepEqual(usableDisplays([lower, upper]).map((d) => d.id), ["upper", "lower"]);
  assert.deepEqual(usableDisplays([upper, lower]).map((d) => d.id), ["upper", "lower"]);
});

test("上下に並んだディスプレイでも、重なる面積が大きいほうにいるとみなす", () => {
  const upper = display("upper", 0, 0, 1920, 1040);
  const lower = display("lower", 0, 1040, 1920, 1040);
  assert.equal(displayOf([upper, lower], { left: 0, top: 900, width: 800, height: 600 }), lower);
  assert.equal(displayOf([upper, lower], { left: 0, top: 700, width: 800, height: 600 }), upper);
});

test("重なりは幅と高さを掛けた面積で比べる", () => {
  // 左は 100x700、右は 200x200 だけ重なる
  const left = display("left", 0, 0, 1000, 1000);
  const right = display("right", 1000, 500, 1000, 1000);
  assert.equal(displayOf([left, right], { left: 900, top: 0, width: 300, height: 700 }), left);
});

test("原点にないディスプレイからも、workArea の中での位置を保って移す", () => {
  const lowered = display("lowered", 1920, 200, 1280, 680);
  assert.deepEqual(boundsOnDisplay({ left: 2240, top: 370, width: 640, height: 340 }, lowered, main), {
    left: 480,
    top: 260,
    width: 960,
    height: 520,
  });
});

const command = COMMANDS.find((c) => c.id === "move-to-next-display")!;

// テストのウィンドウ。normal は、最大化を解いたときに戻る大きさ。
interface FakeWindow extends chrome.system.display.Bounds {
  id: number;
  state: string;
  normal?: chrome.system.display.Bounds;
}

async function run(win: FakeWindow, displays: ReturnType<typeof display>[]) {
  let current = { ...win };
  const calls = recordChrome({
    "system.display.getInfo": () => displays,
    "windows.get": () => ({ ...current }),
    "windows.update": (_: number, props: chrome.windows.UpdateInfo) => {
      // 最大化を解くと、最大化する前の大きさに戻る。
      current = props.state === "normal" ? { ...current, ...win.normal, state: "normal" } : { ...current, ...props };
      return { ...current };
    },
  });
  const { left, leave } = recordLeave(calls);
  await command.run(fakeContext({ self: { windowId: win.id }, leave }));
  const updates = calls.filter(([name]) => name === "windows.update").map(([, id, props]) => (assert.equal(id, win.id), props));
  return { updates, left, overlapped: calls.overlapped() };
}

test("Move Window to Next Display は次のディスプレイへ動かしてからパレットを閉じる", async () => {
  const { updates, left } = await run({ id: 1, state: "normal", left: 480, top: 260, width: 960, height: 520 }, [main, sub]);
  assert.deepEqual(updates, [{ left: 2240, top: 170, width: 640, height: 340 }]);
  assert.deepEqual(left, [undefined]);
});

test("Move Window to Next Display は最大化を解いて動かし、最大化し直す。1 つずつ終えてからパレットを閉じる", async () => {
  const win = { id: 1, state: "maximized", ...main.workArea, normal: { left: 480, top: 260, width: 960, height: 520 } };
  const { updates, left, overlapped } = await run(win, [main, sub]);
  assert.deepEqual(updates, [{ state: "normal" }, { left: 2240, top: 170, width: 640, height: 340 }, { state: "maximized" }]);
  assert.deepEqual(overlapped, []);
  assert.deepEqual(left, [undefined]);
});

test("Move Window to Next Display はディスプレイが 1 つならエラーにして動かさない", async () => {
  await assert.rejects(run({ id: 1, state: "normal", left: 0, top: 0, width: 800, height: 600 }, [main]), /noOtherDisplay/);
});

test("Move Window to Next Display はフルスクリーンも解いて動かし、フルスクリーンに戻す", async () => {
  const win = { id: 1, state: "fullscreen", ...main.workArea, normal: { left: 480, top: 260, width: 960, height: 520 } };
  const { updates } = await run(win, [main, sub]);
  assert.deepEqual(updates, [{ state: "normal" }, { left: 2240, top: 170, width: 640, height: 340 }, { state: "fullscreen" }]);
});

test("windowBounds はウィンドウの位置と大きさを取り出し、ないものは 0 にする", () => {
  assert.deepEqual(windowBounds({ left: 10, top: 20, width: 800, height: 600 }), { left: 10, top: 20, width: 800, height: 600 });
  assert.deepEqual(windowBounds({}), { left: 0, top: 0, width: 0, height: 0 });
});

test("Move Window to Next Display は最大化を解いたウィンドウが返らなければ、動かさずに落とす", async () => {
  const calls = recordChrome({ "system.display.getInfo": () => [main, sub], "windows.get": () => ({ id: 1, state: "maximized", ...main.workArea }), "windows.update": () => undefined });
  const { left, leave } = recordLeave(calls);
  await assert.rejects(command.run(fakeContext({ self: { windowId: 1 }, leave })) as Promise<unknown>, { message: "ウィンドウ がない" });
  assert.deepEqual(calls.filter(([name]) => name === "windows.update"), [["windows.update", 1, { state: "normal" }]]);
  assert.deepEqual(left, []);
});
