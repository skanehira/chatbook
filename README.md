# chatbook

<img width="2032" height="1162" alt="image" src="https://github.com/user-attachments/assets/fcb35a29-3f7a-47c0-86bb-94ee4fcc79dc" />

技術書を読みながら、気になった箇所を選択して AI に質問できる PDF リーダーです。
Cloudflare Workers 上で動くセルフホスト型のアプリで、**利用者 1 人**を前提に作られています。

読んでいる本文をドラッグで選ぶと、その一節を引用したまま AI に質問できます。回答は
ストリーミングで流れ、回答が挙げた出典は本文中のページ番号に解決されるので、そこから
本文へ飛び戻れます。選んだ箇所はハイライトとして残り、読んでいた場所は端末をまたいで
引き継がれます。

## できること

- **本棚に PDF を並べる** — 表紙は 1 ページ目から自動生成。中身が同じなら同じ本として
  扱うので、追加し直しても読書位置とハイライトは残ります
- **本文を選んで質問する** — 選んだ一節が質問に付いて送られるので「これはどういう意味?」で
  通じます。本文は選んだ箇所が属する章（目次の無い PDF では前後 10 ページ）だけを渡し、
  トークンを節約しています
- **本そのものに聞く** — 本文を選ばずに要約を頼んだり、目次の章を選んでその章について
  聞いたりできます（本ごとに 1 本の会話。選んだ章のページだけが渡ります）
- **Web 検索は既定で ON** — 設定メニューの「チャット > Web検索」で切り替えられます
- **出典から本文へ飛ぶ** — 本からの引用にはページ番号が付きます。引用文が本文に見つから
  なかったときはその旨が出るので、AI が本文どおりに引用しなかったことに気付けます
- **ハイライトと会話が残る** — ページ上のハイライトか一覧から、そのときの会話を開き直せます
- **続きから読める** — ページと開いていた会話が保存されるので、PC で読んでいた本の続きを
  スマホで開けます
- **読み方を調整できる** — 目次、幅が余れば自動で見開き、拡大縮小（倍率は本ごとに記憶）、
  ページ送りはクリック / スワイプ / キーボード（Vim・Emacs のキーバインドを選べます）
- **スマホ・タブレットでも読める** — 狭い画面は 1 カラムとチャットのシート。指で触る端末は
  画面幅によらず指向けの操作になります

操作の詳細は [`docs/USAGE.md`](docs/USAGE.md) にあります。

## 使う前に知っておくこと

- **利用者 1 人向けです。** ログインした人が全データの持ち主で、アカウントを分ける仕組みは
  ありません。複数人で使うにはスキーマから設計し直す必要があります
- **AI の回答には LLM の API キーが要ります。** 自分で用意して、自分で使った分を払う
  形になります。キーが無くても PDF を読む・ハイライトを付けるところまでは動きます。
  既定の接続先は DeepSeek ですが、OpenAI 互換の API なら環境変数だけで差し替えられます
  （下記「接続先とモデルを差し替える」）
- **公開環境には HTTPS の URL でアクセスしてください。** ブラウザはセッション Cookie を
  HTTPS で送信します。`vp dev` で動かす開発環境には、LAN から HTTP でログインできます
- **端末を失くしたときの取り消し手段は `AUTH_SESSION_SECRET` の入れ替えだけです。**
  セッションはサーバに記録を持たないので個別には失効させられず、入れ替えると自分の端末も
  含めて全部ログアウトになります

## 必要要件

- Node.js 24
- pnpm 11（`packageManager` フィールドで固定してあります）
- Cloudflare アカウント（Workers / D1 / R2）
- OpenAI 互換の LLM API キー（AI への質問を使う場合。既定の接続先は DeepSeek。
  差し替えは下記「接続先とモデルを差し替える」）

以下のコマンドに出てくる `vp` は [Vite+](https://viteplus.dev) のことで、devDependency として
同梱しているのでグローバルへの install は要りません（`pnpm exec vp <サブコマンド>` で呼べます）。

## デプロイ

初回は**順番が重要**です。`cloudflare.config.ts` は 7 つの秘密を `bindings.secret()` で
宣言しており、**デプロイにはすべての secret が Worker に必要**です。Worker がまだ無い
初回だけは secret を事前に入れられないので、`--secrets-file` で同時に渡します。

```bash
# 1. Cloudflare にログイン
pnpm exec cf auth login

# 2. D1 と R2 を作る
pnpm exec cf d1 create --name chatbook-db
pnpm exec cf r2 buckets create --name chatbook-pdfs
```

`d1 create` が出力した D1 の ID を次の 4 か所に書きます。**初期値は作者の環境の ID なので、
必ず自分の値へ置き換えてください**（D1 の ID はアカウントの API トークンが無ければ使えないため
秘密ではありませんが、そのままでは自分のデータベースに繋がりません）。Worker 名やバケット名を
変えたい場合は `cloudflare.config.ts` を編集してください。

- `cloudflare.config.ts` の `DB` の `id`
- `package.json` の `db:migrate:local`
- `e2e/playwright.config.ts` の `webServer.command`
- `.github/workflows/deploy.yml` の `Apply D1 migrations`

```bash
# 3. マイグレーションをリモートの D1 に当てる
#    デプロイより先に。列の無い D1 に新しいコードを載せると本を開く経路ごと 500 になる。
#    列の追加は旧コードに無害なので、先に当てるのが常に安全——ただし 0005_book_chat.sql
#    (chat_messages の作り直し) だけは旧コードが書けなくなる。当ててからデプロイまでの
#    数十秒、その間に届いた回答が 1 件保存できなくなるだけで、データは失われない
pnpm exec cf d1 migrations apply <D1 の ID>

# 4. 秘密を書いた一時ファイルを用意して、最初のデプロイで渡す
#    （例: /tmp/chatbook-secrets.json。リポジトリに置かないこと）
cat > /tmp/chatbook-secrets.json <<'JSON'
{
  "LLM_API_KEY": "sk-...",
  "LLM_BASE_URL": "https://api.deepseek.com",
  "LLM_MODEL": "deepseek-v4-flash",
  "LLM_WEB_SEARCH_SUPPORTED": "true",
  "AUTH_USERNAME": "あなたのユーザー名",
  "AUTH_PASSWORD": "長いパスワード",
  "AUTH_SESSION_SECRET": "ランダムな長い値"
}
JSON
pnpm exec vp build
pnpm exec cf deploy --prebuilt --secrets-file /tmp/chatbook-secrets.json
rm /tmp/chatbook-secrets.json

# 5. 2 回目以降は秘密のファイルは要らない（Worker の secret を引き継ぐ）
pnpm run deploy
```

`LLM_BASE_URL` / `LLM_MODEL` / `LLM_WEB_SEARCH_SUPPORTED` は DeepSeek の既定値を入れて
あります（DeepSeek 以外に向けるときは値を差し替えます。下記「接続先とモデルを差し替える」）。

**既存の Worker を wrangler から移行する場合**、この 3 つはこれまで secret ではなかったので
Worker にありません。`cloudflare.config.ts` は 7 つとも必須として宣言するため、
**デプロイの前に** 3 つを入れてください（DeepSeek のままなら既定値、別のプロバイダなら
その値）。入れずにデプロイすると `The following required secrets have not been set` で止まります。

```bash
pnpm exec cf workers secrets update LLM_BASE_URL --worker chatbook --type secret_text --text https://api.deepseek.com
pnpm exec cf workers secrets update LLM_MODEL --worker chatbook --type secret_text --text deepseek-v4-flash
pnpm exec cf workers secrets update LLM_WEB_SEARCH_SUPPORTED --worker chatbook --type secret_text --text true
```

`AUTH_USERNAME` / `AUTH_PASSWORD` がログインに使う ID とパスワード、`AUTH_SESSION_SECRET` は
セッション Cookie の署名鍵です（ランダムな長い値にしてください）。
**この 3 つのどれかが空だと API はすべて閉じたまま**になります。設定を忘れたまま公開して
しまう事故を防ぐためで、3 つを空のままデプロイすると閉じた状態で出ます。
`.dev.vars` はローカル専用で、デプロイには乗りません。

鍵がかかっていることの確認は、公開 URL に対する 401 が唯一の証拠です:

```bash
curl -s -o /dev/null -w "%{http_code}\n" https://<worker 名>.<アカウント>.workers.dev/api/pdfs  # 401
```

2 回目以降の更新は `pnpm run deploy` だけです（マイグレーションを足したときは、先に
`pnpm exec cf d1 migrations apply <D1 の ID>` を実行してください）。

秘密を入れ直すときは `pnpm exec cf workers secrets update <名前> --worker chatbook --type secret_text`
です（`--text` を省くと値の入力を求めてくる）。`--worker` は `cloudflare.config.ts` の
Worker 名です。

## 接続先とモデルを差し替える

**OpenAI 互換の API なら secret だけで差し替えられます。**接続先とモデルが空（または既定値）
なら DeepSeek に向きます。キー（`LLM_API_KEY`）と接続先・モデル・Web 検索の可否
（`LLM_BASE_URL` / `LLM_MODEL` / `LLM_WEB_SEARCH_SUPPORTED`）はどちらも
`pnpm exec cf workers secrets update` で入れます（`cloudflare.config.ts` が 7 つとも
secret として宣言しています）。

変数の一覧と既定値、乗り換えの手順、Web 検索を持たないプロバイダの設定、失敗したときの
切り分けは [`docs/LLM_PROVIDERS.md`](docs/LLM_PROVIDERS.md) にあります。旧バージョンの
`DEEPSEEK_API_KEY` から移ってくる場合もそちらです。

## ローカル開発

```bash
pnpm install
cp .dev.vars.example .dev.vars   # ログインは demo / demo（ローカル専用の値）
pnpm run db:migrate:local        # D1 のマイグレーション（初回と migrations 追加時のみ）
pnpm exec vp dev                 # http://localhost:5173
```

`.dev.vars` は**必ず用意してください**。`AUTH_*` が無いと API はすべて 401 になり、画面も
E2E も動きません。`LLM_API_KEY` はダミー値なので、PDF を読む・ハイライトを付けるところまでは
そのまま動きますが、**AI の回答を生成するには実キーが要ります**。ログイン済みの Claude Code か
Codex があれば、キーの代わりにそちらに答えさせることもできます（[`docs/LLM_PROVIDERS.md`](docs/LLM_PROVIDERS.md)
の「ローカルでは Claude / Codex に答えさせる」）。

**`.dev.vars` の行は消さないでください。** `cloudflare.config.ts` が 7 つとも secret として
宣言しているので、`AUTH_*` が無いとログインできず、`LLM_*` の行が無いと起動時に
`Missing required secrets` の警告が出ます。値は空でもダミーでも構いません。
`LLM_BASE_URL` / `LLM_MODEL` / `LLM_WEB_SEARCH_SUPPORTED` が値の空いた行で並べてあるのは
そのためで、別のプロバイダをローカルで試すときはここに値を入れて `pnpm exec vp dev` で
確かめられます（上記「接続先とモデルを差し替える」）。

型は `cf workers types` が `cloudflare.config.ts` から `.cloudflare/types/index.d.ts` に
生成します（`pnpm install` の `postinstall` が回し、`vp dev` / `vp build` も同じファイルを
作り直します）。`.cloudflare/` は gitignore 済みなので commit しません。

## テスト

```bash
pnpm test              # 単体（jsdom と、ローカルの中継を見る node）
pnpm run test:worker   # Worker 単体（@cloudflare/vitest-plugin）
pnpm run test:e2e      # E2E（Playwright。サーバーは自動起動するので vp dev は不要）
pnpm exec vp check     # フォーマット + lint + 型チェック（--fix で自動修正）
```

E2E は `desktop` / `tablet` / `mobile` の 3 プロジェクトに分かれています
（`pnpm run test:e2e --project=tablet` で 1 つだけ実行）。ウィンドウ幅がレイアウトを、
ポインタの種類が入力の経路を決めるため、意味のある組み合わせごとに実行を分けています。

## 技術スタック

React 19 の SPA と Hono の Worker を **1 つの Cloudflare Workers プロジェクト**にまとめ、
`@cloudflare/vite-plugin` で両方を同じ開発サーバーから動かしています。

| 領域                   | 使っているもの                                                                             |
| ---------------------- | ------------------------------------------------------------------------------------------ |
| フロントエンド         | React 19 / React Router / Jotai（クライアント状態）/ SWR（サーバのデータ）/ Tailwind CSS 4 |
| PDF                    | pdfjs-dist 6（描画・テキスト抽出・表紙生成はすべてブラウザ側）                             |
| サーバー               | Hono（Cloudflare Workers）                                                                 |
| データベース           | Cloudflare D1 + Drizzle ORM                                                                |
| オブジェクトストレージ | Cloudflare R2                                                                              |
| LLM                    | OpenAI 互換 API（既定は DeepSeek。OpenAI SDK 経由。→ `docs/LLM_PROVIDERS.md`）             |
| バリデーション         | zod（`src/shared/schemas/` にフロント・サーバ共通のスキーマ）                              |
| エラーの運搬           | neverthrow（`ResultAsync`）                                                                |
| ツールチェーン         | [Vite+](https://viteplus.dev)（`vp`）/ Vitest / Playwright                                 |

設計上の判断とその理由は [`CLAUDE.md`](CLAUDE.md) に、テキスト選択とハイライトの実装
（pdf.js の座標変換や DOM 契約など、見た目では気付きにくい落とし穴）は
[`docs/PDF_TEXT_SELECTION.md`](docs/PDF_TEXT_SELECTION.md) にまとめてあります。

## 貢献

作者 1 人が自分のために作っているアプリなので機能追加の採否は読めませんが、バグ報告と
その修正は歓迎します（[CONTRIBUTING.md](CONTRIBUTING.md)）。**脆弱性は公開の Issue では
なく** [SECURITY.md](SECURITY.md) の手順で報告してください。

## ライセンス

[MIT](LICENSE)
