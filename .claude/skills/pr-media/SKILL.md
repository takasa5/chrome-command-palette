---
name: pr-media
description: このリポジトリで、見た目や表示が変わる PR を作るときに使う。変更前と変更後の画面を GIF に撮り、PR 本文に貼る。
---

# 見た目が変わる PR に GIF を付ける

静止画では、打鍵ごとに候補がちらつく、表示が一瞬遅れる、といった描画の退行が分からない（v1.4.0 で、検索を速くした PR がちらつきを入れたまま出た）。
見た目や表示が変わる PR には、変更前と変更後の操作を GIF にして本文に貼り、レビューで動きを見比べられるようにする。

## 付ける PR

パレット、設定画面、ページに重ねるパレットのどれかで、表示が変わりうる PR に付ける。

* 表示、レイアウト、スタイル、文言、アイコンを変える
* 候補の並び、絞り込み、描き直しの仕方やタイミングを変える（検索の高速化のように、見た目を変えるつもりがない変更も含む）
* 開く、閉じる、フォルダに入る、などの画面の切り替えを変える

内部の処理、テスト、ドキュメントだけの変更には付けない。迷ったら付ける。

## 撮る

撮るためのシナリオはリポジトリの外（スクラッチパッドなど）に書き、コミットしない。
拡張機能の起動は E2E の `launch()`（`e2e/support/browser.ts`）を、GIF への書き出しは `recordGif()`（`scripts/pr-media/record.ts`）を使う。
`recordGif()` は画面が描き変わるたびのコマを残すので、一瞬だけの表示も GIF に写る。PATH の `ffmpeg` を使う。

```ts
import { launch } from "<リポジトリ>/e2e/support/browser.ts";
import { recordGif } from "<リポジトリ>/scripts/pr-media/record.ts";

// await using で受けると、終わったときにブラウザと一時フォルダを片付ける
await using browser = await launch();
await browser.openPage("GitHub");
const palette = await browser.openPalette();
await palette.setViewportSize({ width: 800, height: 480 });
await recordGif(palette, "after.gif", async () => {
  await palette.waitForTimeout(300);
  await palette.keyboard.type("github", { delay: 150 });
  await palette.waitForTimeout(500);
}, { width: 640 });
```

* `npm run build` のあと、`node <シナリオ>.ts` で動かす。playwright-core の求める Chromium がない環境では、`E2E_EXECUTABLE_PATH` に入っている Chromium のパスを渡す
* 変更前（`main` をビルドしたもの）と変更後で、同じシナリオを撮る
* 変わったところを操作する。描き直しに関わる変更なら、1 文字ずつ間を空けて打つ（`delay`）
* ライトとダークの片方だけに関わる変更ならそのテーマで、両方に関わるなら両方で撮る
* 外部サイトにはつながない。`launch()` はどの URL にもその場で作ったページを返す
* 1 本は数秒、1 MB 程度までに収める。長くなるなら場面ごとに分ける
* 撮れたら、GIF を自分でも開いて（コマを PNG に書き出すなど）、変わったところが写っているか確かめる

## 置く

GitHub の画像添付は API から使えないので、全 PR で共用する 1 本のブランチ `claude/screenshots` に置き、その URL を貼る。PR のブランチには入れない（`main` に残さないため）。

* 今の作業ツリーを崩さないよう、`git worktree` で別のディレクトリに用意する。`git fetch origin claude/screenshots` が成功したら `git worktree add <ディレクトリ> FETCH_HEAD`、ブランチがまだなければ `git worktree add --orphan -b claude/screenshots <ディレクトリ>` で作る（`main` の履歴を持たない、画像だけのブランチにする）
* Issue から作る PR は `screenshots/issue-<番号>/`、それ以外は `screenshots/<PR のブランチ名から claude/ を除いたもの>/` に置く（例：`before.gif`、`after.gif`、`after-dark.gif`）。ほかのディレクトリには触れない
* コミットメッセージは `chore: <PR の内容> の GIF を足す` のようにし、`git push origin HEAD:claude/screenshots` で push する。拒否されたら `git fetch origin claude/screenshots` して `git rebase FETCH_HEAD` してから push し直す。force push はしない
* 終わったら `git worktree remove <ディレクトリ>` で片付ける

## 貼る

* PR 本文に「画面」の節を作り、変更前と変更後を表で左右に並べる
* URL は、そのコミットのハッシュを使った `https://github.com/takasa5/chrome-command-palette/blob/<コミットのハッシュ>/<パス>?raw=true` を `![<何の操作か>](<URL>)` で貼る。ブランチ名ではなくハッシュを使う
* 撮れなかったら（Chromium が動かないなど）、PR 本文の「確かめられなかったこと」にその理由を書く
* レビューの指摘などで見た目が変わる修正をしたら撮り直し、同じ手順で新しいコミットを足して、本文の URL を新しいハッシュに差し替える

人が手元で作る PR では、この手順の代わりに、画面を録った動画を PR 本文にドラッグして貼ってもよい。
