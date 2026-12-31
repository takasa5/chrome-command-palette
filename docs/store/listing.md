# Chrome Web Store への申請

デベロッパー ダッシュボードに入力する内容と、上げるファイルをまとめる。Microsoft Edge アドオンへの申請は [edge.md](edge.md) にまとめてある。

## 上げるファイル

| 項目 | ファイル | 作り方 |
|---|---|---|
| パッケージ | `command-palette-<version>.zip` | GitHub のリリース `v<version>` に添付されたものを落とす（下の「GitHub のリリース」） |
| アイコン（128×128） | `extension/icons/icon-128.png` | `npm run icons`（`extension/icon.svg` から作る） |
| スクリーンショット（1280×800） | `docs/store/<lang>/screenshot-1.png` 〜 `screenshot-5.png` | `npm run store-assets` |
| 小さいプロモーション タイル（440×280） | `docs/store/<lang>/promo-small.png` | `npm run store-assets` |

スクリーンショットとタイルは、日本語（`ja/`）と英語（`en/`）で文言が違う。ダッシュボードで言語ごとに上げられるなら、その言語のものを上げる。1 組しか上げられないときは英語のものを上げる。

手元で確かめるときは `npm run package` で `dist/` に同じ zip を作れる。ストアに上げるのはリリースの zip にする。

`npm run package` は先に `npm run build` で `build/extension/` を作り、その中身を zip に入れる。manifest.json や HTML、JS が指すファイルが zip に入らないときは、zip を作らずに止まる。

### GitHub のリリース

ストアに上げる zip は GitHub のリリースで管理する。バージョンを上げるときは、`extension/manifest.json` の `version` を変える PR を作る。

`extension/manifest.json` の `version` を上げる PR をマージすると、`release` ワークフローが `v<version>` のタグでリリースを作り、`npm run package` で作った zip を添付する。タグもリリースも手で作らない。

`v<version>` のタグがもうあるときは何もしない。失敗したときや、まだリリースのないバージョンのリリースを作るときは、Actions から `release` を手で動かす（`gh workflow run release.yml`）。

## ストアの掲載情報

**カテゴリ**: 仕事効率化 > ツール

**言語**: 日本語、英語。ダッシュボードの「ストアの掲載情報」で言語を切り替え、それぞれに下の名前、概要、説明を入れる。名前と言語の一覧は `extension/manifest.json` と `extension/_locales/` から読まれる。

Arc の名前は説明の中で 1 回だけ出し、関係がないことを書き添える。名前、アイコン、画像には入れない（なりすましやキーワードの詰め込みと見られないため）。

### 日本語

**名前**: Command Palette

**概要**（132 文字まで）:

> Cmd+T（Windows は Ctrl+T）で開くコマンドパレット。タブ切り替え、ブックマークと履歴の検索、ブラウザ操作をキーボードだけで行う。

**説明**:

> 新しいタブを開くと、コマンドパレットが表示されます。キーボードだけで、ブラウザのよく使う操作をすばやく実行できます。
>
> Arc ブラウザのコマンドバーの操作感を、Chrome で使えるようにします（The Browser Company とは関係ありません）。
>
> ・開いているタブ、ブックマーク、閲覧履歴をまとめて検索し、Enter で移動
> ・入力した言葉がタイトルになくても、意味の近いタブや履歴を表示（端末の中だけで調べます）
> ・履歴、ブックマーク、タブなどのタイトルから入力の続きを予測し、Tab で確定（端末の中だけで調べます）
> ・タブを閉じる、ピン留め、ミュート、別ウィンドウへ移動などのブラウザ操作を、英語でも日本語でも検索して実行
> ・ブックマークをフォルダ名で絞り込み、フォルダの中へ入ってたどる
> ・Gmail やカレンダーなどのお気に入りを別名でも呼び出し、開いているタブがあればそこへ移動
> ・キーワード + Tab で、登録したサイトの中を検索
> ・別ウィンドウのタブを、ページの状態を保ったまま今のウィンドウへ移動
> ・今のウィンドウのタブに名前を付けてスペースとして保存し、後でまとめて開き直す。複数のウィンドウで開いたスペースを、コマンドで同期する
> ・Cmd+Shift+S（Windows は Ctrl+Shift+S）で、見ているページの上にパレットを重ねて開く
>
> 読み取ったタブ、履歴、ブックマークはブラウザの中だけで使い、外部へは送りません。
>
> インストールすると、新しいタブページがコマンドパレットに置き換わります。Chrome から確認が出たら「変更を維持」を選んでください。

### 英語

**名前**: Command Palette

**概要**（132 文字まで）:

> A command palette that opens with Cmd+T (Ctrl+T on Windows). Switch tabs, search bookmarks and history, and control the browser.

**説明**:

> Open a new tab and the command palette appears. Run the browser actions you use most, right from the keyboard.
>
> Brings the feel of Arc browser's command bar to Chrome. (Not affiliated with The Browser Company.)
>
> • Search open tabs, bookmarks, and history in one place, and press Enter to jump there
> • Find open tabs and history by meaning, even when the title doesn't contain your words (runs entirely on your device)
> • Get the rest of your input predicted from the titles of your history, bookmarks, and tabs, and press Tab to accept (runs entirely on your device)
> • Find and run browser actions like closing, pinning, muting, or moving a tab to a new window
> • Narrow bookmarks by folder name, and step into a folder to browse it
> • Open Favorites like Gmail or Calendar by name or alias, and switch to the tab if it's already open
> • Type a keyword and press Tab to search a site you've added
> • Move a tab from another window into the current one without losing its state
> • Save the tabs in the current window as a named space, and reopen them all later. When a space is open in several windows, sync it with a command
> • Press Cmd+Shift+S (Ctrl+Shift+S on Windows) to open the palette over the page you're viewing
>
> Tabs, history, and bookmarks are used only inside your browser and are never sent anywhere.
>
> After you install, the command palette replaces the New Tab page. If Chrome asks, choose "Keep it".

**プライバシー ポリシーの URL**: <https://github.com/takasa5/chrome-command-palette/blob/main/PRIVACY.md>

**ホームページの URL**: <https://github.com/takasa5/chrome-command-palette>

**サポートの URL**: <https://github.com/takasa5/chrome-command-palette/issues>

## プライバシーへの取り組み

### 単一用途の説明

> キーボードから開くコマンドパレットで、タブ、ブックマーク、履歴の検索とブラウザの操作を行う。

### 権限ごとの理由

| 権限 | 理由 |
|---|---|
| `tabs` | 開いているタブの URL とタイトルを検索の候補に出し（意味の近いタイトルのタブも端末の中だけで探して出し）、タイトルから入力の続きを予測し、選んだタブへの移動、閉じる、ピン、ミュート、別ウィンドウへの移動などのコマンドを実行するため |
| `history` | 入力した語に合う閲覧履歴を候補に出すため（意味の近いタイトルの履歴も端末の中だけで探して出す）。履歴のタイトルと訪問回数から、入力の続きを端末の中だけで予測するため。候補で選んだページを履歴から消すため。履歴から消したページを、パレットで選んだ記録からも消すため |
| `bookmarks` | ブックマークをタイトルやフォルダ名で検索し、タイトルから入力の続きを予測し、今のページをブックマークに加えるため。候補で選んだブックマークを消し、消したものを元に戻すため |
| `sessions` | 入力した語に合う最近閉じたタブを候補に出し、選んだタブを開き直すため。「Reopen Closed Tab」コマンドで、直前に閉じたタブを開き直すため。同期している他のデバイスで開いているタブを候補に出し、今のデバイスで開くため。そのタイトルから入力の続きを予測するため |
| `search` | 入力した語を、ユーザーがブラウザで設定した既定の検索エンジンで検索するため |
| `favicon` | 候補の横に、各ページの favicon を表示するため |
| `clipboardWrite` | 「Copy URL」コマンドで、今のページの URL をクリップボードにコピーするため |
| `storage` | 設定画面の内容、タブを最後に見た時刻、パレットで候補を選んだ回数と時刻、スペースとして保存したタブを保存するため |
| `scripting` | ショートカットで、見ているページの上にパレットを重ねて表示するため |
| `activeTab` | ショートカットを押したタブにだけ、パレットを重ねるスクリプトを入れるため |
| `readingList` | リーディングリストの検索、ページの追加、既読にするため |
| `tabGroups` | タブを、入っているタブグループの名前でも検索できるようにするため。「Group Tab」「Group Tabs by Domain」コマンドで作ったタブグループに名前を付け、ドメインごとにまとめるときに同じ名前のグループを探すため |
| `system.display` | 「Move Window to Next Display」コマンドで、つながっているディスプレイの位置と大きさを調べ、ウィンドウを次のディスプレイへ動かすため |

### リモートコード

> いいえ。すべてのスクリプトはパッケージに含まれています。

### データの使用

収集するデータの種類は、ダッシュボードで次をチェックする。どれも拡張機能の中で使うだけで、外部へは送らない。

* **ウェブ履歴**: 閲覧履歴を検索の候補に出し、入力の続きの予測に使う
* **ユーザーのアクティビティ**: タブを最後に見た時刻を、しばらく見ていないタブを閉じるコマンドに使う。パレットで候補を選んだ回数と時刻を、よく選ぶ候補を上に出すのに使う

次の 3 つの宣言にはすべてチェックを入れる。

* 承認されている用途以外で、ユーザーデータを第三者に販売、転送しない
* 単一用途と関係のない目的で、ユーザーデータを使用、転送しない
* 信用力の判断や融資の目的で、ユーザーデータを使用、転送しない
