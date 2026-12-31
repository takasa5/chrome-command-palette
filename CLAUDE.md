# CLAUDE.md

## 開発

* 拡張機能は `extension/` に TypeScript で書き、`npm run build` で `build/extension/` に出したものを Chrome に読み込む。テスト、E2E、開発用のスクリプトも TypeScript で書き、`extension/` の外に置く（Node が型を取り除いて動かすのでビルドは要らない）
* Chrome API に依存しない処理は純粋関数にして、`tests/` にテストを書く
* 「パレットかどうか」のような同じ判定は共通の関数にして使い回す。対になるコマンド（group と ungroup など）は、除外の条件が揃っているか見比べる
* Chrome の挙動（`url` と `pendingUrl` の違い、閉じたタブとして記録される URL など）を推測で書かない。ドキュメントか実際の Chromium で確かめ、決まっていない挙動よりドキュメントにある値（`chrome.runtime.id` など）を使う

## 動作確認

`npm test` では画面の動作を確認できないので、UI を変えたら実際に拡張機能を読み込んで確認する。

起動とパレットを開くのは、`npm run build` のあと、E2E の `launch()`（`e2e/support/browser.ts`）でできる。使い方は `pr-media` スキルの例にある。

見た目や表示が変わる PR には、変更前と変更後の操作を撮った GIF を本文に貼る。打鍵ごとのちらつきのような描画の退行は静止画では分からないため。見た目を変えるつもりがない変更（検索の高速化など）でも、表示のタイミングが変わるなら付ける。手順は `pr-media` スキル（[.claude/skills/pr-media/SKILL.md](.claude/skills/pr-media/SKILL.md)）に従う。

## E2E

画面の主な流れは `npm run e2e` で確かめる（`e2e/`、CI でも動く）。E2E を書く、直す、足すか判断する、パレットの状態遷移モデルを変えるときは、`e2e` スキル（[.claude/skills/e2e/SKILL.md](.claude/skills/e2e/SKILL.md)）に従う。

## ミューテーションテスト

`npm run mutation`（CI の `mutation` ジョブ、main の必須チェック）で、単体テストがコードの変更に気づけるかを測る。スコアが 99% を下回ると失敗し、マージされない。失敗したとき、生き残った変異を減らすとき、計測から外すものを変えるときは、`mutation` スキル（[.claude/skills/mutation/SKILL.md](.claude/skills/mutation/SKILL.md)）に従う。

## テストの書き方の決まり

テストの悪い傾向（別の理由で落ちて通る、何も確かめていない など）は `eslint.config.ts` のルールで止めている。止めた書き方をどうしても使うときは、理由つきの `eslint-disable` を書く。例外を増やす PR と、守りの設定（`eslint.config.ts`、`eslint-rules/`、ミューテーションテストの設定と受け入れた変異、`tests/support/` など）を変える PR は、merge-gate が人間に回す。

* ok と reason を返す判定は、`tests/support/judged.ts` の `accepted` と `rejected` で落ちた理由まで確かめる

## デモ GIF

`docs/demo.gif`（英語）と `docs/demo.ja.gif`（日本語）は `scripts/demo` で `npm install` のあと `npm run record` で作り直せる。片方だけなら `npm run record:en` か `npm run record:ja`。Playwright の Chromium と ffmpeg が必要。Linux では文字の形が変わるので、デモ GIF とストアの画像（`npm run store-assets`）は Mac で撮る。

## ストア公開

申請に使う zip、アイコン、スクリーンショット、ダッシュボードに入力する文面は [docs/store/listing.md](docs/store/listing.md)（Chrome ウェブストア）と [docs/store/edge.md](docs/store/edge.md)（Edge アドオン）にまとめてある。扱うデータが変わったら、`PRIVACY.md`（英語）と `PRIVACY.ja.md`（日本語）も直す。説明文を変えたら、`edge.md` の説明も揃える。

ユーザーに見える機能を足す、変える、消す PR では、説明文と画像も同じ PR で直す。どこを直すかと画像の撮り方は `feature-docs` スキル（[.claude/skills/feature-docs/SKILL.md](.claude/skills/feature-docs/SKILL.md)）に従う。リリースするときは `release` スキル（[.claude/skills/release/SKILL.md](.claude/skills/release/SKILL.md)）に従う。

## Git

* コミットメッセージは Conventional Commits 形式（`type: 件名`、`type(scope): 件名`）にする。type は英語の小文字（feat, fix, docs, refactor, test, chore, ci など）、件名と本文は日本語で書く。例: `fix: 履歴が空のときにクラッシュする問題を直す`
* `main` へ直接 push しない。ブランチを切って PR を作る
* PR の本文は [.github/pull_request_template.md](.github/pull_request_template.md) の書式で書く（API で作る PR にはテンプレートが自動で入らないので、読んで写す）。レビューする人が最初に読む量を減らすため、見出しは足さず、`<details>` の外は 500 字くらいまでにして、残りは中に入れる
* PR を作ったら `gh pr merge --auto --merge` で auto-merge をオンにする（クラウドのセッションでは `gh api -X PUT repos/{owner}/{repo}/pulls/<番号>/ccr/auto_merge -f merge_method=merge`）。CI と merge-gate（`.github/merge-gate/`）が通ると GitHub がマージする
* merge-gate が「レビューをお願いします」と判定した PR は、ユーザーにそう伝えて承認を待つ。承認（merge-gate のコメントのチェックボックスか `/approve`）はユーザーがするもので、Claude はしない。`gh pr merge` で直接マージもしない
* レビューのスレッドがすべて resolve されるまでマージされない（ブランチ保護）。merge-gate の判定にかかわらず、スレッドが付いたら指摘に対応する。スレッドの resolve はレビューした側がするもので、Claude はしない。手順は `pr-review` スキル（[.claude/skills/pr-review/SKILL.md](.claude/skills/pr-review/SKILL.md)）に従う

## README

README は英語の `README.md` と日本語の `README.ja.md` がある。どちらかを変えたら、もう片方も同じ内容に直す。

README は機能の概要だけを短く書く。機能を足すときも、次の方針で全体が長くならないようにする。

* コマンドを 1 つ足しただけなら書かない。コマンド一覧は `extension/commands.ts` で分かる
* 特徴は 1 項目 1〜2 文で、何ができるかだけを書く
* 例外、条件、上限、内部の仕組みは書かない。設定画面やコードで分かることも書かない
* キー操作は「使い方」の表に書き、特徴で繰り返さない
* 同じ話題の機能は、項目を増やさず既存の項目にまとめる
* 文末は「〜することができる」ではなく「〜できる」「〜する」にする
