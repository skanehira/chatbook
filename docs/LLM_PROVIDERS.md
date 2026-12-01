# 接続先とモデルを差し替える

- 種別: 手順書
- 対象: 回答を書く LLM の接続先（プロバイダ）・モデル・Web 検索の可否の設定と、その乗り換え。ローカル開発で Claude Code / Codex に答えさせる設定
- 想定読者: 自分のインスタンスを既定の DeepSeek 以外へ向けたい人と、ローカルで API キー無しに回答を試したい人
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

## ローカルでは Claude / Codex に答えさせる

`vp dev` で動かすときに限り、ログイン済みの Claude Code と Codex に回答を書かせられる。API キーは要らず、それぞれのアカウントの利用枠を使う。

`.dev.vars` の 4 行を次のように書く。

```bash
LLM_API_KEY=dummy
LLM_BASE_URL=http://127.0.0.1:8790/claude
LLM_MODEL=sonnet
LLM_WEB_SEARCH_SUPPORTED=
```

| 変数           | Claude                                            | Codex                                 |
| -------------- | ------------------------------------------------- | ------------------------------------- |
| `LLM_BASE_URL` | `http://127.0.0.1:<ポート>/claude`                | `http://127.0.0.1:<ポート>/codex`     |
| `LLM_MODEL`    | `sonnet` / `opus` / `haiku` などの別名かモデル ID | Codex のモデル名（例: `gpt-6.2-sol`） |

`LLM_API_KEY` は使わないが、空にするとチャットが 500 で返るので値を入れておく。ポートは空いていれば何でもよい。ホストは `127.0.0.1` と書く（`localhost` は中継の対象として扱わない）。

**`LLM_MODEL` を空にしないこと。**空だと Worker は DeepSeek の既定モデル名を送り、Claude も Codex もそのモデルを知らないのでチャットが失敗する。`vp dev` は起動時にこの状態を警告する。

`vp dev` は起動時に `.dev.vars` を読み、`LLM_BASE_URL` が上の形なら、そのポートに OpenAI 互換の中継を立てる。Worker は workerd の上で動くため、SDK が必要とする CLI のサブプロセスを起動できない。そこで SDK は `vp dev` のプロセス（Node）の中で動き、Worker は中継をふつうのプロバイダとして呼ぶ。`.dev.vars` を書き換えると dev サーバが再起動し、中継も新しい設定で起動し直す。

使う方の CLI（`claude` / `codex`）にログインしておく。SDK は `devDependencies` に入っているので、`pnpm install` で揃う。

Web 検索のトグルはそのまま効く。オンのときは Claude が WebSearch ツールを、Codex が Web 検索を使い、回答まで数十秒かかることがある。

**Codex の回答はまとめて届く。**Codex SDK は文章を少しずつ流さないため、考え中の表示のあと回答が一度に出る。Codex が途中で書く「〜を確認します」のような前置きは回答に含めない。Claude は文章を少しずつ流すので、検索の前に書いた前置きも回答に残る（検索の後の文とは空行で区切る）。

### エージェントに許していること

回答を書く以外のことをさせないよう、どちらも次の制限の中で動く。

- `~/.cache/chatbook-local-agent/` の下にある空の作業ディレクトリ（`workdir`）で動き、Web 検索以外のツールを持たない
- Claude は、ユーザーの設定（`CLAUDE.md`・hooks・settings）を読まず、セッションも保存しない
- Codex は、同じ場所にある専用のホーム（`codex-home`）で動く。ユーザーの `~/.codex` から共有するのはログイン情報（`auth.json` への symlink）だけで、`AGENTS.md`・hooks・`config.toml` は読まない。シェル・プラグイン・hooks・サブエージェントなどの機能と、`/etc/codex` などホームの外で設定された MCP サーバも無効にする

### 中継が答えないとき

| 見え方                                                     | 原因                                                                                                                      |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `vp dev` のログに `Could not listen on 127.0.0.1:<ポート>` | ポートを別のプロセスが使っている。dev サーバはそのまま起動し、チャットはそのプロセスに届く                                |
| チャットパネルに `400 …` のエラー                          | エージェントが断った。モデル名違い・未ログイン・利用枠切れなど、理由は文言にそのまま出る                                  |
| `vp dev` のログに `Could not start codex`                  | Codex の準備（専用ホームの作成と MCP サーバの一覧の取得）に失敗した。理由は括弧の中に出る。dev サーバは中継なしで起動する |
| ログに `[local-agent]` の行が出ない                        | `LLM_BASE_URL` が上の形になっていない                                                                                     |

E2E（`pnpm run test:e2e`）は LLM を呼ばないので、`.dev.vars` が中継を指していても中継を立てない。中継は dev サーバの中だけで動くので、デプロイには関係しない。本番の `vars` に `127.0.0.1` を書いても届く先は無い。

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
