<h1 align="center">
  <img src="docs/logo.svg" alt="" width="128" /><br />
  Command Palette
</h1>

<p align="center"><a href="README.md">English</a> | 日本語</p>

<p align="center">
  <a href="https://chromewebstore.google.com/detail/command-palette/jdlhbhfaboadmockabjooddhdcogggln"><img src="docs/chrome-web-store-badge.png" alt="Available in the Chrome Web Store" height="58" /></a>
  <a href="https://microsoftedge.microsoft.com/addons/detail/agmjaaiokeicfoddncoeghilmhjcmceh"><img src="docs/edge-badge.png" alt="Get it from Microsoft Edge" height="58" /></a>
</p>

Arc のコマンドパレットの操作感を、Chrome のまま使うための拡張機能。`Cmd+T`（Windows は `Ctrl+T`）でパレットを開き、ブラウザ操作、タブ切り替え、ブックマーク、履歴、最近閉じたタブの検索、URL を開く、Web 検索をキーボードで行える。

![Command Palette のデモ](docs/demo.ja.gif)

## 使い方

| キー | 動作 |
|---|---|
| `Cmd+T` / `Ctrl+T` | パレットを開く |
| `Cmd+Shift+S` / `Ctrl+Shift+S` | 今のページの上にパレットを開く |
| `↑` `↓` / `Ctrl+P` `Ctrl+N` | 候補を移動 |
| `Enter` | 実行 |
| `Option+1`〜`9` / `Alt+1`〜`9` | 1〜9 番目の候補を実行 |
| `Shift+Enter` / `Shift+クリック` | 別ウィンドウのタブを、今のウィンドウへ移動して開く |
| `Cmd+Enter` / `Ctrl+Enter` | ページをバックグラウンドのタブで開き、パレットは開いたままにする |
| `Cmd+Shift+Enter` / `Ctrl+Shift+Enter`（クリックでも可） | ページをシークレットウィンドウで開く |
| `Shift+Delete` | 選んでいる履歴、ブックマーク、スペースの候補を削除、タブの候補なら閉じる（消したブックマークは `Ctrl+Z` で元に戻す） |
| `Tab` | 空の入力でコマンドの絞り込み、登録したキーワードでサイト内検索に入る。薄い字で出た入力の続きを確定する（`→` でも可） |
| `Backspace` | 入力が空のとき、1 つ前に戻る |
| `Esc` | 閉じて元のタブに戻る |

## 特徴

### Arc のような操作感

* **新しいタブがパレットになる**: 新しいタブを開くと、アドレスバーの代わりにパレットが開く
* **30 以上のブラウザ操作**: タブやウィンドウの操作、ズーム、Chrome の設定ページを開くなどを、パレットから名前で実行できる
* **タブの掃除**: `Archive Stale Tabs` でしばらく見ていないタブを、`Close Duplicate Tabs` で同じ URL のタブを、全ウィンドウからまとめて閉じる
* **サイト内検索**: Chrome のカスタム検索のように、キーワードを入れてそのサイトを検索する
* **スペース**: Arc の Space のように、今のウィンドウのタブに名前をつけて保存し、後でまとめて開き直せる。複数のウィンドウで開いたスペースを、コマンドで同期できる
* **お気に入りとピン**: Gmail のように開いておくサイトを、名前や `メール` などの別名で上位に出し、開いているタブがあればそこへ移る。Chrome のピンを Arc のお気に入りのように扱い、新しいウィンドウにも引き継ぐ

### Chrome の機能をそのまま使う

* **ブックマークをフォルダでたどる**: Chrome のブックマークを、フォルダ名で絞り込んだり、フォルダの中に入って一覧したりできる
* **リーディングリスト**: Chrome のリーディングリストへの追加、既読にする、一覧から開くをパレットから行える
* **Chrome のデータをそのまま使う**: タブ、ブックマーク、履歴、リーディングリストは Chrome のものを使うので、移行の手間がなく、拡張機能を外しても元のまま残る
* **タブ移動**: 別ウィンドウのタブを、ページの状態を保ったまま今のウィンドウへ移動できる

### そのほか

* **日本語と英語**: 画面はブラウザの言語に合わせて日本語か英語で表示する。どちらでも英語、日本語、ひらがなで検索できる
* **入力の続きを予測**: 「京都」に続けて「旅行」のように、履歴、ブックマーク、タブなどのタイトルから入力の続きを予測して薄い字で出す
* **意味で探す**: 「旅行」で航空券のページのように、入力した言葉がタイトルになくても意味の近いタブや履歴が見つかる
* **候補の出し方**: パレットでよく選ぶページやコマンドほど、候補の上に出す。打ち間違いや略し打ちでも、コマンド、タブ、ブックマーク、履歴が見つかる。タブ、ブックマーク、履歴などのうち、候補に出す種類を選べる

設定は `Command Palette Settings` コマンドで開く。

## テスト

```sh
npm test
```

## Inspired by [Arc](https://arc.net/)

Rest in peace.

## ライセンス

[MIT](LICENSE)
