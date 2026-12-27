# 接続先とモデルを差し替える

- 種別: 手順書
- 対象: 回答を書く LLM の接続先（プロバイダ）・モデル・Web 検索の可否の設定と、その乗り換え
- 想定読者: 自分のインスタンスを既定の DeepSeek 以外へ向けたい人
- 最終更新: 2026-12-27

デプロイそのものの手順は [README の「デプロイ」](../README.md#デプロイ) にある。

## 何で決まるか

回答を書くのは、**接続先（プロバイダ）とモデル**の組み合わせ。4 つの環境変数で決まり、
**接続先とモデルが空（または既定値）なら DeepSeek** になる。

| 変数                       | 値の例                      | 空 / 未設定のとき                                          |
| -------------------------- | --------------------------- | ---------------------------------------------------------- |
| `LLM_API_KEY`              | `sk-…`                      | チャットが 500（`CONFIG_ERROR`）で返る                     |
| `LLM_BASE_URL`             | `https://api.openai.com/v1` | `https://api.deepseek.com`                                 |
| `LLM_MODEL`                | `gpt-5.2`                   | `deepseek-v4-flash`                                        |
| `LLM_WEB_SEARCH_SUPPORTED` | `"false"`                   | 対応しているものとして扱う（`"false"` / `"0"` だけが否定） |

（既定値の正は `src/server/services/llmService.ts` の `resolveLlmConfig`。この表はその写し。）

**すべて文字列。**とくに `LLM_WEB_SEARCH_SUPPORTED` は文字列 `"false"` / `"0"` との
完全一致でしか否定として読まないので、`"False"` や真偽値 `false` は「対応あり」に落ちる。

`LLM_BASE_URL` は **`/chat/completions` や `/responses` を後ろに繋ぐ 1 つ手前まで**を書く
（`/v1` が要るかはプロバイダの流儀次第。OpenAI は要り、DeepSeek は要らない）。
**末尾にスラッシュを付けないこと**——通常のチャットは SDK が吸収するが、Web 検索は
文字列を繋ぐだけなので `…/v1//responses` になって Web 検索だけが壊れる。

差し替え先に求める条件は 2 つ。**OpenAI 互換の `/chat/completions` を持つこと**と、
**`stream_options: { include_usage: true }` を受け付けること**（毎回送るので、未知の
パラメータを拒む実装では通らない）。プロバイダごとの差を吸収する層は持っていない。

## どこに書くか

4 つとも `cloudflare.config.ts` が secret として宣言しています。値は
`pnpm exec cf workers secrets update <名前> --worker chatbook --type secret_text` で入れます
（`--text` を省くと値の入力を求めてくる）。

```bash
# 接続先とモデル（DeepSeek 以外に向けるとき）
pnpm exec cf workers secrets update LLM_BASE_URL --worker chatbook --type secret_text --text https://api.openai.com/v1
pnpm exec cf workers secrets update LLM_MODEL --worker chatbook --type secret_text --text gpt-5.2
pnpm exec cf workers secrets update LLM_WEB_SEARCH_SUPPORTED --worker chatbook --type secret_text --text false

# API キー（対話プロンプトで入れる）
pnpm exec cf workers secrets update LLM_API_KEY --worker chatbook --type secret_text
```

**値は git に入りません。** `cloudflare.config.ts` に書くのは secret の名前だけで、
`LLM_API_KEY` も含めてここに値を書き込まないこと。`cloudflare.config.ts` は
`bindings.secret()` で宣言した名前を `secrets.required` として扱うので、**7 つの secret
すべてが本番の Worker に無いとデプロイが失敗します**。DeepSeek の既定値のままでよければ、
`LLM_BASE_URL` に `https://api.deepseek.com`、`LLM_MODEL` に `deepseek-v4-flash`、
`LLM_WEB_SEARCH_SUPPORTED` に `true` を入れておきます。

ローカルで試すときは `.dev.vars` に書く（`vp dev` が secret として読み、値が空なら
既定値に落ちる）。`.dev.vars` の行は消さずに、使わないときは値だけ空にしておくこと
（行を消すと起動時に `Missing required secrets` の警告が出る）。

## Web 検索を持たないプロバイダ

Web 検索は Responses API（`/responses` + `web_search` ツール）を使う。これを持たない
プロバイダでは `LLM_WEB_SEARCH_SUPPORTED` を `"false"` にする。設定メニューから
Web 検索のトグルが消え、サーバも常に `/chat/completions` で尋ねるようになる。

**対応しているか分からなければ `"false"` にしておくのが安全。**間違いの代償が非対称で、
不要に `"false"` にしても回答は出るが、非対応なのに対応ありのままにすると Web 検索を
有効にした質問がすべて失敗する。あとから外せる。

## 乗り換えの手順

Worker が既にあるので、secret の更新だけで済む。

```bash
# 1. 接続先とモデルを更新する（上記「どこに書くか」）
pnpm exec cf workers secrets update LLM_BASE_URL --worker chatbook --type secret_text --text https://api.openai.com/v1
pnpm exec cf workers secrets update LLM_MODEL --worker chatbook --type secret_text --text gpt-5.2
pnpm exec cf workers secrets update LLM_WEB_SEARCH_SUPPORTED --worker chatbook --type secret_text --text false
# 2. 新しいプロバイダのキーを入れる（対話プロンプトで入れる）
pnpm exec cf workers secrets update LLM_API_KEY --worker chatbook --type secret_text
# 3. 古いキーを片付ける
pnpm exec cf workers secrets delete DEEPSEEK_API_KEY --worker chatbook   # 旧バージョンから移ってきた場合のみ
```

`cf workers secrets update` は既存の Worker に新しいバージョンを配るので、再デプロイは要らない。
**1 と 2 の間は接続先とキーが揃わず、チャットが失敗する。** 1 の 3 回の更新は 1 つずつ
新しいバージョンを配るので、途中の版も失敗しうる。

## うまくいったかの確認と、失敗の切り分け

**本を 1 冊開いて 1 問投げるのが唯一の確認方法。**接続先とモデル名は
`GET /api/config` にも出さない（画面が必要とするのは Web 検索の可否だけ）ので、
デプロイ時の 401 に相当する外形チェックはない。回答がストリームで流れてくれば成功。
`"false"` にしたなら、設定メニューから Web 検索のトグルが消えていることも証拠になる
（**開いたままのタブでは変わらない。リロードしてから見ること**）。

失敗したときの切り分けは 3 通り。

| 見え方                                | 原因                                                            |
| ------------------------------------- | --------------------------------------------------------------- |
| 500（`CONFIG_ERROR`）                 | `LLM_API_KEY` が空。ほかは全部届いている                        |
| チャットパネルにエラー（HTTP は 200） | キー違い / 接続先の打ち間違い / モデル名違い / Web 検索の非対応 |
| 401                                   | ログインが切れている。設定とは無関係                            |

2 行目はサーバまでは届いていて、上流が断ったか届かなかったケース。中身は
`pnpm exec cf observability tail --worker chatbook` でサーバのログから読める。

## 元に戻す

secret を既定値に戻す。`LLM_BASE_URL` に `https://api.deepseek.com`、`LLM_MODEL` に
`deepseek-v4-flash`、`LLM_WEB_SEARCH_SUPPORTED` に `true` を入れ、DeepSeek のキーで
`LLM_API_KEY` を入れ直す。

## 旧バージョンから移ってくる場合

キーの名前が `DEEPSEEK_API_KEY` から `LLM_API_KEY` に変わった。**接続先とモデルは
既定値のままで今までどおり DeepSeek に向くが、キーだけは入れ直しが要る**
（入れないままだとチャットが 500 で止まる）。本番は `LLM_API_KEY` を入れ直し
（上記「乗り換えの手順」の 2）、古い `DEEPSEEK_API_KEY` を消す（3）。
`cloudflare.config.ts` が secret として宣言しているので、`LLM_BASE_URL` / `LLM_MODEL` /
`LLM_WEB_SEARCH_SUPPORTED` も既定値で入れておく。ローカルは `.dev.vars` の
`DEEPSEEK_API_KEY=` を `LLM_API_KEY=` に書き換える。
