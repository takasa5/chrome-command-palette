// コマンドパレットの画面の状態遷移。
// scripts/build.ts がここから操作列を作り、replay.e2e.ts が実物のパレットで再生して、画面がこの状態と一致するかを確かめる。
// 状態や操作を変えたら npm run model で generated/ の palette.md と paths.json を作り直す。
module palette {
  // closed: 閉じている / newTab: 新しいタブで開いている / overlay: ページに重ねて開いている
  var mode: str
  // 入っているブックマークのフォルダ。外側から順に並ぶ
  var folders: List[str]
  // 入っている絞り込み。none: なし / commands: コマンド（Tab） / gh: サイト内検索（キーワード + Tab）
  // group: 新しいグループの名前（コマンドから入る。リーディングリストも同じ形で、キーワードを持たない）
  var scope: str
  // 入力欄の文字
  var query: str

  // 入れるフォルダの順。テストでは Work / Docs / Specs の階層を用意する。
  // フォルダの名前を打つと直下のフォルダが出るので、最初は work と打って Docs に入り、Docs の中では specs と打って Specs に入る
  pure val FOLDERS = ["Docs", "Specs"]
  pure val FOLDER_QUERIES = ["work", "specs"]
  // テストで登録するサイト内検索のキーワード
  pure val SITE_KEYWORD = "gh"

  val isOpen = mode != "closed"
  val atTop = isOpen and folders == [] and scope == "none"

  // 開いた直後の状態にする。m が closed なら閉じた状態
  action start(m) = all { mode' = m, folders' = [], scope' = "none", query' = "" }
  action reset = start("closed")

  action init = reset

  // ---- 開く ----

  // Cmd+T で新しいタブを開く
  action openNewTab = all { mode == "closed", start("newTab") }
  // Cmd+Shift+S で見ているページに重ねる
  action openOverlay = all { mode == "closed", start("overlay") }
  // アドレスバーにフォーカスがあるときに Cmd+Shift+S を押すと、重ねずに新しいタブで開く
  action openFromAddressBar = all { mode == "closed", start("newTab") }

  // ---- 画面の中の操作 ----

  // 入力欄を空にする
  action clearQuery = all { isOpen, query != "", query' = "", mode' = mode, folders' = folders, scope' = scope }

  // FOLDER_QUERIES の文字を打ち、Enter で次のフォルダに入る
  action enterFolder = all {
    isOpen, scope == "none", folders.length() < FOLDERS.length(),
    folders' = folders.append(FOLDERS[folders.length()]),
    query' = "", mode' = mode, scope' = scope,
  }

  // 入力が空のとき Backspace で一つ外のフォルダへ戻る。入る前に打っていた文字が戻る
  action exitFolder = all {
    isOpen, scope == "none", folders.length() > 0, query == "",
    folders' = folders.slice(0, folders.length() - 1),
    query' = FOLDER_QUERIES[folders.length() - 1], mode' = mode, scope' = scope,
  }

  // 入力が空のとき Tab でコマンドに絞り込む
  action enterCommandScope = all { atTop, query == "", scope' = "commands", query' = "", mode' = mode, folders' = folders }

  // キーワードを打ち、Tab でサイト内検索に入る
  action enterSiteScope = all { atTop, scope' = SITE_KEYWORD, query' = "", mode' = mode, folders' = folders }

  // 「タブをグループに入れる」コマンドを選んで Enter で、グループの名前の入力に入る。
  // 一番上で打っても、コマンドに絞り込んだ中で打っても入れる
  action enterGroupScope = all {
    isOpen, folders == [], (scope == "none" or scope == "commands"),
    scope' = "group", query' = "", mode' = mode, folders' = folders,
  }

  // 入力が空のとき Backspace で絞り込みから出る。キーワードが入力欄に戻る（キーワードのない絞り込みなら空のまま）
  action exitScope = all {
    isOpen, scope != "none", query == "",
    scope' = "none", query' = if (scope == SITE_KEYWORD) SITE_KEYWORD else "", mode' = mode, folders' = folders,
  }

  // いちばん奥のフォルダでブックマークを選び、Ctrl+Enter（Mac は Cmd+Enter）でバックグラウンドのタブに開く。
  // パレットは閉じず、打った文字も残る
  action openBookmarkInBackground = all {
    isOpen, scope == "none", folders.length() == FOLDERS.length(),
    query' = "guide", mode' = mode, folders' = folders, scope' = scope,
  }

  // ---- 押せるが何も変えない ----
  // キーはどの状態でも押せるので、効かない状態でも押したときの振る舞い（何も変わらない）を書いておく。

  action unchanged = all { mode' = mode, folders' = folders, scope' = scope, query' = query }

  // 入力が空でも、戻る先のフォルダや絞り込みがなければ、Backspace は何も変えない
  action ignoredBackspace = all { atTop, query == "", unchanged }

  // Tab で入れる絞り込みがなければ（フォルダの中、絞り込みの中、入力がキーワードでない）、Tab は何も変えない
  action ignoredTab = all { isOpen, not(atTop and (query == "" or query == SITE_KEYWORD)), unchanged }

  // ---- 閉じる ----

  // Esc で閉じる
  action escape = all { isOpen, reset }
  // 開いているタブを検索して Enter で移る
  action switchTab = all { atTop, reset }
  // 履歴を検索して Enter でページを開く
  action openHistory = all { atTop, reset }
  // いちばん奥のフォルダでブックマークを選んで開く
  action openBookmark = all { isOpen, scope == "none", folders.length() == FOLDERS.length(), reset }
  // サイト内検索で検索語を打ち、Enter で検索結果を開く
  action runSiteSearch = all { isOpen, scope == SITE_KEYWORD, reset }
  // グループの名前を打ち、Enter で対象のタブを新しいグループに入れる
  action groupTab = all { isOpen, scope == "group", reset }

  action step = any {
    openNewTab, openOverlay, openFromAddressBar,
    clearQuery, enterFolder, exitFolder, enterCommandScope, enterSiteScope, enterGroupScope, exitScope, openBookmarkInBackground,
    ignoredBackspace, ignoredTab,
    escape, switchTab, openHistory, openBookmark, runSiteSearch, groupTab,
  }

  // ---- 不変条件 ----

  // 閉じたら、フォルダも絞り込みも入力も残らない
  val closedIsClean = mode == "closed" implies (folders == [] and scope == "none" and query == "")
  // フォルダの中と絞り込みには同時に入らない
  val folderOrScope = not(folders.length() > 0 and scope != "none")
}
