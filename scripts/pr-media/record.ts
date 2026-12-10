// 見た目が変わる PR に付ける GIF を撮る。手順は .claude/skills/pr-media/SKILL.md にある。
// 画面が描き変わるたびのコマ（CDP の screencast）をそのまま並べるので、打鍵ごとのちらつきのように、一瞬だけ出る表示も GIF に残る。
// Playwright の recordVideo は専用の ffmpeg を要るので使わず、PATH にある ffmpeg で GIF にする。
import type { Page } from "playwright-core";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

interface Options {
  // GIF の幅（px）。高さは縦横比を保つ。省略すると撮ったままの大きさ。
  width?: number;
  // 最後のコマを表示しておく秒数
  hold?: number;
}

// action を実行する間の page の画面を、GIF にして out に書き出す。
export async function recordGif(page: Page, out: string, action: () => Promise<void>, { width, hold = 1 }: Options = {}) {
  const dir = mkdtempSync(join(tmpdir(), "command-palette-pr-media-"));
  const frames: { file: string; time: number }[] = [];
  const cdp = await page.context().newCDPSession(page);
  cdp.on("Page.screencastFrame", (frame) => {
    const file = join(dir, `${String(frames.length).padStart(5, "0")}.png`);
    writeFileSync(file, Buffer.from(frame.data, "base64"));
    frames.push({ file, time: frame.metadata.timestamp ?? Date.now() / 1000 });
    void cdp.send("Page.screencastFrameAck", { sessionId: frame.sessionId });
  });
  try {
    // 既定では小さく縮められるので、表示している大きさのまま撮る。
    const size = page.viewportSize() ?? (await page.evaluate(() => ({ width: innerWidth, height: innerHeight })));
    await cdp.send("Page.startScreencast", { format: "png", maxWidth: size.width, maxHeight: size.height });
    await action();
    await cdp.send("Page.stopScreencast");
    if (frames.length === 0) throw new Error("画面のコマが 1 枚も届かなかった");
    // 各コマを、次のコマが届くまで表示する。
    const list = frames.flatMap((f, i) => [`file '${f.file}'`, `duration ${((frames[i + 1]?.time ?? f.time + hold) - f.time).toFixed(3)}`]);
    list.push(`file '${frames.at(-1)!.file}'`);
    writeFileSync(join(dir, "frames.txt"), list.join("\n"));
    // 撮り始めのコマは大きさが違うことがあるので、すべて同じ大きさにそろえる。
    const w = width ?? size.width;
    const h = Math.round((size.height * w) / size.width / 2) * 2;
    execFileSync("ffmpeg", [
      "-loglevel", "error", "-y",
      "-f", "concat", "-safe", "0", "-i", join(dir, "frames.txt"),
      // コマごとの表示時間を GIF にそのまま残す。
      "-fps_mode", "vfr",
      "-filter_complex", `scale=${w}:${h}:flags=lanczos,split[a][b];[a]palettegen=stats_mode=full[p];[b][p]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle`,
      out,
    ]);
  } finally {
    await cdp.detach().catch(() => {});
    rmSync(dir, { recursive: true, force: true });
  }
}
