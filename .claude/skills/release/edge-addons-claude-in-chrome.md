# Edge アドオンに v<version> を上げる手順（Claude in Chrome 向け）

この文書は、Claude in Chrome にそのまま渡して作業させるための指示書。人間は「拡張機能の zip をダウンロードしておく<画像が変わったときだけ: store-screenshots.zip も展開しておく>」「ファイルを選ぶ」「最後の送信の確認」だけをする。

渡すときに「zip はダウンロード済み」（画像もあるなら「zip と画像はダウンロード済み」）と一言添えると、Claude が最初に確認を待たずに進める。

Partner Center の Command Palette の画面を開いたタブで Claude in Chrome を開いて渡す。Claude はそのタブだけで作業する。

---

## Claude への指示

あなたは Microsoft Partner Center で、Edge アドオン「Command Palette」の新しいバージョン <version>（<主な変更。権限が増えたか、変わった文面はどれか>）を提出する。前のバージョンがまだ審査中（In review）と表示されたら、進めずにユーザーに伝えて指示を待つ（ユーザーが「Cancel submission」で取り消すと「In edit」に変わる）。次のルールを守ること。

* 新しいタブは作らず、今開いているこのタブだけで作業する。ユーザーが開いているほかのタブには触らない。
* 本当に審査へ送る「Publish」（「Submit your extension」画面の中のもの）は押さない。押す直前で止め、ユーザーに確認を求める。
* 変えてよいのは、<手順 7 の権限の理由、手順 8 の説明文、スクリーンショット、キャプションのうち変わるもの>だけ。検索語、Availability、Properties、ほかの欄は変えない。<何も変わらないなら「パッケージのほかは何も変えない」>
* 「Unpublish」はストアから拡張機能を消す操作なので押さない。
* サインインを求められたら、ユーザーにサインインを頼み、終わるまで待つ。パスワードを入力しない。
* 想定と違う画面やエラーが出たら、勝手に回避せず、画面の内容をユーザーに伝えて指示を待つ。
* ブラウザのダイアログ（確認ダイアログなど）が出そうなボタンは、押す前にユーザーに伝える。
* サイドパネルの幅によってボタンの位置が変わる。座標を覚えて押さず、毎回画面を見てボタンを探して押す。

### 前提

* パッケージ: `command-palette-<version>.zip`。<https://github.com/takasa5/chrome-command-palette/releases/download/v<version>/command-palette-<version>.zip> から落としたもの。依頼文に「ダウンロード済み」とあればそのまま進める。書かれていなければ最初にユーザーに確かめ、まだならこのリンクからユーザーにダウンロードしてもらう。
* <画像が変わったときだけ> スクリーンショット: `store-screenshots.zip` を展開した `ja-1.png`〜`ja-<枚数>.png` と `en-1.png`〜`en-<枚数>.png`。ユーザーの手元にある。
* 参考: 前回までの入力内容は <https://github.com/takasa5/chrome-command-palette/blob/main/docs/store/edge.md> と <https://github.com/takasa5/chrome-command-palette/blob/main/docs/store/listing.md> にある。
* 各画面は「Continue」か「Save & Continue」で次に進む。下書きは自動で保存される。

### 手順

1. このタブで Command Palette の画面がもう開いていれば、手順 3 に進む。開いていなければ、このタブで <https://partner.microsoft.com/dashboard/microsoftedge/overview> を開く。サインイン画面ならユーザーに頼んで待つ。
2. 拡張機能の一覧から「Command Palette」を開く。Extension overview の画面になる。
3. 「Update」ボタンを押す。Packages の画面になるので、「Replace」を押す。
4. ファイルを選ぶ画面になったら、ユーザーに「ダウンロードした command-palette-<version>.zip を選んでください」と頼む。（Claude はファイル選択のダイアログを操作できないため）選んだと言われたら、数秒ごとに画面を見て、「Uploading」の表示が消えてアップロードが終わるまで待つ。
5. アップロード後に表示されるバージョンが <version> であることを確かめる。違えば止めてユーザーに伝える。エラーや警告が出たら、その文面をそのままユーザーに伝える。
6. 「Continue」で次に進む。Availability と Properties は既定の値（前回のまま）であることを見るだけで、変えない。
7. 「Privacy」の画面を開く。<変わらないなら「各欄が埋まっていることを見るだけで、変えない」。変わるなら、差し替える権限ごとに listing.md の理由の全文と、欄が英語で入っていたときのための英訳を載せ、「ほかの欄は変えない」と書く>
8. 「Store listings」の画面を開く。<変わらないなら「何も変えない」。変わるなら、Japanese と English それぞれについて次の中から要るものを書く>
   * Description: 次の全文に差し替える。<edge.md の説明の全文を言語ごとに載せる>
   * スクリーンショット: 今の画像を消し（消すボタンで確認ダイアログが出そうなら、先にユーザーに伝える）、Japanese には `ja-1.png` から、English には `en-1.png` から番号順に上げる。ファイルはユーザーに選んでもらう。
   * キャプション: 番号順に入れる。<edge.md のキャプションを言語ごとに載せる>

   保存したら、この画面では右上のボタンが「Save & Continue」ではなく「Close」になっているので、それで閉じて先へ進む。
9. 右上の「Publish」を押す。このボタンは送信せず、「Submit your extension」画面を開くだけなので、ユーザーに確認しなくてよい。
10. 「Submit your extension」画面の「Does a tester need credentials…」では、「No, testers can access and test all functionality…」を選ぶ（最初は「Yes」が選ばれていることがある）。No にすると「Notes for certification」の欄は入力できなくなり、必須でもなくなるので、空のままでよい。
11. この画面の「Publish」の手前で止める。ユーザーに、上げたバージョン、変えた欄（あれば）、出た警告をまとめて伝え、「Publish を押して審査に送ってよいですか」と確認する。
12. ユーザーが OK したら「Publish」を押す。審査に送られたこと（Status が「In review」など）を確かめて、ユーザーに伝える。審査は通常数日かかる。
