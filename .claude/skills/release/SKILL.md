---
name: release
description: このリポジトリで新しいバージョンをリリースするときに使う。「リリースしたい」「1.6.0 を作って」「バージョンを上げて」と頼まれたら、バージョンを決め、説明文と画像が古くないか確かめ、バージョンを上げる PR と、Chrome ウェブストアと Edge アドオンへの提出手順書を作る。ストアの提出手順書だけを作る、直すときも使う。
---

# リリース

`extension/manifest.json` の `version` を上げる PR をマージすると、`release` ワークフローがタグ、GitHub のリリース、zip を作る。タグとリリースは手で作らない。
ストアへの提出はユーザーがする。Claude は、ユーザーがそのまま使える手順書を渡すところまでをする。

## 1. 前のリリースからの変更を読む

```bash
git fetch origin main --tags
prev=$(git describe --tags --abbrev=0 --match 'v*' origin/main)
git log --first-parent --format='%h %s%n   %b' $prev..origin/main
git diff $prev origin/main -- extension/manifest.json docs/store/listing.md docs/store/edge.md extension/_locales PRIVACY.md
```

## 2. バージョンを決める

* 拡張機能の変更が不具合の修正だけなら patch、機能を足したら minor を上げる
* major はユーザーが決める。大きな機能が入っていれば提案してよい
* ユーザーがバージョンを指定したらそれを使う。上の決め方と違うなら、そのことを伝える

## 3. 説明文と画像が古くないか確かめる

バージョンを上げる PR の承認を頼む前に済ませる。後から画像を足すと、push で承認がやり直しになる（v2.0.0 では、色付けの機能が写っていないことが承認の後で問題になり、2 回撮り直した）。

* 1. で見た機能のうち、README、`listing.md`、`edge.md` に書くべきなのに書かれていないものを探す
* 画像を最後に撮ってから、候補の行や画面の見た目を変えた変更を探す

  ```bash
  for f in docs/store/ja/screenshot-1.png docs/demo.ja.gif; do
    shot=$(git log -1 --format=%h origin/main -- $f)
    echo "== $f ($shot)"
    git log --oneline $shot..origin/main -- extension/palette.css extension/palette.html extension/palette.ts extension/highlight.ts extension/search.ts
  done
  ```

  出たコミットが画像の場面に写るかは、`feature-docs` スキルの「試し撮り」をして、今の画像と見比べて決める

足りないものがあれば、`feature-docs` スキル（[../feature-docs/SKILL.md](../feature-docs/SKILL.md)）で直してから進む。撮り直しは 4. の PR に入れてよいが、画像が入るまで承認を頼まない。

## 4. バージョンを上げる PR を作る

* 変えるのは `extension/manifest.json` の `version`。コミットと PR の件名は `chore: バージョンを <version> に上げる`
* `npm test` と `npm run package` を通し、`dist/` の zip の中の `manifest.json` の version が合っていて、`.ts` が入っていないことを確かめる
* PR の本文の「詳しい説明」に次を書く
  * 前のリリースからの主な変更（PR の番号を添える）と、そのバージョンにした理由
  * 権限、ストアの説明文、権限の理由、画像、プライバシーポリシーのうち、変わったものと変わっていないもの
  * 確かめたこと
* `manifest.json` を変えるので、merge-gate は必ず承認を求める。CLAUDE.md の「Git」のとおり、承認はユーザーに頼む

## 5. 提出手順書を作る

ひな形を写して `<…>` を埋め、2 つのファイルにする。リポジトリには入れず、ユーザーに渡すフォルダ（Claude のプロジェクトなら共有フォルダの `release-<version>/`）に置く。

* [chrome-web-store.md](chrome-web-store.md): 人が読んで作業する
* [edge-addons-claude-in-chrome.md](edge-addons-claude-in-chrome.md): Claude in Chrome にそのまま渡す

書くときは次に気をつける。

* 貼る文面は `docs/store/listing.md`（Chrome）と `docs/store/edge.md`（Edge）から写し、書き換えない。説明は全文を載せる（一部だけを足す指示にすると、前の提出を飛ばしていたときにずれる）。Chrome と Edge では説明の文面が少し違うので、取り違えない
* 変わっていない欄は「変えない」と書き、その文面は載せない
* ストアの公開版が前のリリースより古ければ、公開版のタグからの差分で、変わった欄を決める。どこまで提出したか分からなければユーザーに聞く
* 画像が変わったら、`ja-1.png`、`en-1.png` のように言語と順番の分かる名前で `store-screenshots.zip` にまとめて添える
* ひな形にない画面や欄を手順に書き足すときは、ユーザーか Claude in Chrome が実際に見たものだけを書く。推測なら推測と書く

## 6. マージされたら確かめて渡す

* リリースができ、zip が添付されていることを確かめる。落として、中の `manifest.json` の version を見る

  ```bash
  gh api repos/{owner}/{repo}/releases/tags/v<version> --jq '.html_url, .assets[].browser_download_url'
  ```

  できていなければ `release` ワークフローの結果を見る。やり直し方は [listing.md の「GitHub のリリース」](../../../docs/store/listing.md#github-のリリース)
* ユーザーに、zip のリンク、手順書 2 つ、画像の zip（変わったとき）を渡す。Edge の手順書を渡すときは、「zip はダウンロード済み」と添えると Claude in Chrome が確認で止まらないことも伝える

## 7. 提出で分かったことを戻す

ユーザーや Claude in Chrome から、手順と違った画面や迷った箇所を聞いたら、その回の手順書だけでなく、このスキルのひな形も直す。入力する内容の話なら `listing.md` と `edge.md` も直す。
