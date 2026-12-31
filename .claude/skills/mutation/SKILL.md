---
name: mutation
description: このリポジトリでミューテーションテスト（npm run mutation、CI の mutation ジョブ）が失敗したとき、生き残った変異を減らしたいとき、mutator の設定や計測から外すものを変えるときに使う。
---

# ミューテーションテスト

`tests/` の単体テストに mizchi/mutator をかける。`extension/` のコードを 1 か所ずつ壊し（変異）、テストが落ちるかを見る。
スコアは「壊したうち、テストが気づいた割合」で、99% を下回ると失敗する（`mutator.config.ts` の `thresholds.break`）。
CI では PR で変えたところの変異だけ、週 1 回は全部を試す（`.github/workflows/mutation.yml`）。main の必須チェックなので、失敗した PR はマージされない。

## 動かす

Node 24 以上が要る。

```bash
npm run mutation                                         # 全部
npx mutator --include extension/search.ts                # ファイルを絞る
npx mutator --since origin/main                          # CI の PR と同じく、変えたところだけ
npx mutator --reporter agent --include extension/x.ts    # 生き残った変異をキーと場所つきの JSON で出す
```

結果は `.mutator/report/`（`index.html` と `mutation.json`）に出る。CI では artifact の `mutation-report`。

## 生き残った変異の直し方

1 件ずつ、次の順に当てはまるものを選ぶ。直したら、そのファイルだけ `--include` で流し直して、スコアが上がったことを確かめてから入れる。上がらないテストは入れない。

1. **テストで捕まえられる** → テストを足す。たいていはこれ
   * 純粋関数なら、境界の値や、既定値を使う呼び方（引数を省く）を足す
   * Chrome API を呼ぶ処理は、`tests/support/fakes.ts` の `recordChrome` と `recordLeave` で確かめる。呼んだ API と引数の順に加え、次の 2 つも見られる
     * `recordLeave`：API の終わりを待たずにパレットを閉じた
     * `calls.overlapped()`：1 つずつ順に呼ぶべき API を、前の呼び出しが終わる前に呼んだ
   * 値を書き写すだけのテストにしない。「何が起きるか」を名前にする
2. **どの入力でも結果が変わらない**（等価変異） → `npx mutator accept <キー> --reason "<理由>"` で `mutator.accepted.json` に記録する。理由には、なぜ結果が変わらないかを書く（例：「URL の protocol は必ず : で終わるので $ の有無で結果は変わらない」「recentlyClosedTabs が URL のあるものだけにするので、この既定値には届かない」）
   * 入力によっては結果が変わるものは accept しない。テストを書けない事情があるなら、生き残りのまま残し、ユーザーに伝える
   * 実行の最後に `accepted, but the mutant no longer exists`（コードが変わって変異がなくなった）か `accepted, but detected now`（テストが捕まえるようになった）と出たキーは、要らなくなった記録なので `mutator.accepted.json` から消す。CI の mutation ジョブは、これが出ると失敗する
3. **データ**（コマンドのタイトルや別名、初期値、設定の既定値） → `scripts/mutation/ignore.ts` のプラグインで計測から外す
   * コマンドの定義は、キーの名前（`title`、`keywords` など）で外している
   * 初期値などの宣言は、`IGNORED_DECLARATIONS` に名前と理由を足すと、その宣言の中を丸ごと外す
   * 外す形を足したら `tests/mutation-ignore.test.ts` も直す
4. **Chrome API を 1 回呼ぶだけの処理** → プラグインが外す（`isApiOnlyRun`）。分岐があるなら 1. にする
5. **DOM の処理で E2E が確かめている**（`overlay.ts` の `toggleOverlay` など） → `IGNORED_DECLARATIONS` に足し、理由にどの E2E が見ているかを書く。E2E がないなら、外す前に e2e スキルで足すか判断する

`extension/` のコードには `mutator-disable` などのコメントを書かない。範囲で外すものはプラグイン、1 件ずつ外すものは `mutator.accepted.json` に置く。

迷ったら外さずにテストを書く。外すのは、テストを書いても値や実装を写すだけになるものに限る。
