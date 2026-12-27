# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

技術書を読みながら、気になった箇所を選択して AI に質問できる PDF リーダー。利用者は 1 人。
React 19 (SPA) + Hono (Worker) + D1 + R2 を単一の Cloudflare Workers プロジェクトにまとめ、
`@cloudflare/vite-plugin` で SPA と Worker を同一の `vp dev` で動かす。

**公開先は `https://<worker 名>.<アカウント>.workers.dev`**（`cloudflare.config.ts` の `name` と
Cloudflare アカウントのサブドメインで決まる）で、API はログインの内側にある
（下記「ログインとセッション」）。ローカルだけで動かしていた頃の前提（ログイン不要）は
もう成り立たない。

## コマンド

`vp`（Vite+）に統一。生の `vite` / `vitest` は直接叩かない。

```bash
vp dev                    # SPA + Worker を同時起動 (http://localhost:5173)
pnpm run db:migrate:local # D1 マイグレーション適用（初回 / migrations 追加時のみ、自動適用はしない）

pnpm test                 # 単体 (jsdom と、ローカルの中継を見る node)
pnpm run test:worker      # Worker 単体 (@cloudflare/vitest-plugin)
pnpm run test:e2e         # E2E (Playwright)。サーバーは自動起動するので vp dev は不要

vp check                  # フォーマット + lint + 型チェック（--fix で自動修正）
vp exec cf workers types  # cloudflare.config.ts の bindings/entrypoint 変更後に Env 型を再生成
```

単体テストを1ファイルだけ走らせる: `vp exec vitest run src/front/lib/sseParser.test.ts`
1 つの project だけ走らせる: `pnpm run test:e2e --project=mobile`（`desktop` / `tablet` / `mobile`）
E2E を1件だけ走らせる: `pnpm run test:e2e -g "テスト名の一部"`（`--` を挟むと pnpm が
それをそのまま playwright へ渡し、`-g` が効かないまま全件走る）

`git push` 時に lefthook の `pre-push` が `vp check` + `vp build` を実行し、失敗すると push はブロックされる。

### worktree を作ったら最初に `.dev.vars` を用意する

`.dev.vars` は gitignore 済み（`.gitignore:4`）で **worktree には複製されない**。無いまま
`vp dev`（`pnpm run test:e2e` の自動起動を含む）を動かすと、`AUTH_*` が届かず API が 401 に
なる。worktree を切ったら実装を始める前に用意する:

```bash
cp .dev.vars.example .dev.vars
```

`.dev.vars.example` が実際に読む鍵をそのまま並べてあるので、コピーすればそのまま動く
（`LLM_API_KEY` はダミー、ログインは `demo` / `demo`）。

**`cloudflare.config.ts` は 7 つの秘密をすべて `bindings.secret()` で宣言している**ので、
`.dev.vars` のキーを消すと起動時に `Missing required secrets` の警告が出る
（`LLM_BASE_URL` / `LLM_MODEL` / `LLM_WEB_SEARCH_SUPPORTED` も含む）。**使わないときも
行は残して値だけ空にしておくこと**。値が空の `LLM_*` は既定値（DeepSeek）に落ちる。
型は `cloudflare.config.ts` から生成されるので `.dev.vars` のキーでは変わらない
（`.cloudflare/types/index.d.ts`。gitignore 済みで、`pnpm install` の `postinstall` が
`cf workers types` を回し、`vp dev` / `vp build` も同じファイルを作り直す）。
現在の E2E は LLM へ
問い合わせないので、実キーが要るのは手で回答の生成を確かめるときだけ。そのときはメインクローンの
`.dev.vars` からコピーするか、ログイン済みの Claude Code / Codex に答えさせる（下記「ローカルの中継で
Claude / Codex に答えさせる」）。**チャット送信を E2E に足すなら実キーが要る**——ダミー値では認証が
通らず、トークンが 1 つも届かないまま 60 秒のタイムアウトまで粘って落ちる。

**`AUTH_*` が無いと API は全部 401 になる**ので、`.dev.vars` を用意しないと E2E も画面も
何も動かない（上記「ログインとセッション」の「秘密が無ければ閉じる」）。

### `useEffect` の扱い

`vite.config.ts` の `no-restricted-imports` が `useEffect` の import を禁止している。
このアプリは canvas 描画・DOM 購読・pdf.js の命令的 API が本質なので使う場面が多いが、
ルールは**残したまま**、使う側が import 行に
`// oxlint-disable-next-line no-restricted-imports -- <理由>` を付けて理由を明記する運用にしている。
新しく足すときも同じように理由を書くこと。

現在 13 ファイルに理由コメントがあり、内訳は次の 5 つしかない。新しく足す `useEffect` も
このどれかに当てはまるはずで、当てはまらないなら書き方を疑うこと:

| 用途                                                    | ファイル                                                                                                                                                                                                                                                   |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| pdf.js という命令的ライブラリの呼び出しと後始末         | `PdfPage.tsx`（`RenderTask` / `TextLayer`）、`usePdfDocument.ts`（バイナリ取得とドキュメント構築）、`usePdfOutline.ts`（`pdfOutline.ts` の `readOutlineEntries` の呼び出しと後始末）、`usePageBaseSize.ts`（`getViewport({scale: 1})` でページの素の寸法） |
| `document` / `window` / `ResizeObserver` の購読         | `useKeyboardShortcuts.ts`、`SettingsMenu.tsx`、`SelectionPopover.tsx`、`PdfViewer.tsx`、`useSettledSelection.ts`（`document` の `selectionchange` と `window` の pointer 系）、`HtmlDiagram.tsx`（`document` の `keydown` で Escape を閉じる）             |
| 非 passive なジェスチャの購読（ブラウザの既定を止める） | `PdfViewer.tsx`（ctrlKey wheel のピンチ、touch と Safari の gesture イベント）                                                                                                                                                                             |
| DOM への命令的な書き込み（スクロール位置）              | `ChatMessageList.tsx`（最下部へ追随）、`PdfViewer.tsx`（ページ遷移時のリセット）                                                                                                                                                                           |
| URL とサーバという React の外の状態への同期             | `useReadingLocation.ts`、`useReadingStateSync.ts`（読書位置の保存と離脱時の書き残し）                                                                                                                                                                      |

**画面幅の購読には `useEffect` を使わない**。`useIsNarrow`（`src/front/hooks/useIsNarrow.ts`）が
`useSyncExternalStore` で `matchMedia` を購読する。購読するのは幅そのものではなく
メディアクエリの真偽なので、再レンダーはレイアウトが切り替わるときだけ起きる。

**データ取得は理由にならない**。一覧・本・ハイライト・引用箇所のページ解決は SWR へ
移してある（下記「状態管理とルーティング」）。

**SWR が持っているものを atom へ写すのも理由にならない**。写した瞬間に同じデータが
2 箇所に載り、更新のたびに 1 レンダー遅れる。読み手が少ないなら props で配る
（`AppPage` → `PdfViewer` / `ChatArea` の `book` がその形）。

これと紛らわしいものが 3 つある。どれも `useReadingLocation.ts` で、SWR が解いた値を
atom に一度だけ書く——`useSWRImmutable` が解いた「引用箇所のページ番号」を
`currentPageAtom` に、`useBook` が返した本の中から URL の `?selection=` が名指した
ハイライトを `activeSelectionAtom` に（`openChat` 経由。下記「リーダーの URL は
`useReadingLocation` が単独で書く」）、同じく `useBook` が返した本の `readingState` を
`currentPageAtom` / `activeSelectionAtom` / `outlineOpenAtom` / `chatPanelOpenAtom` に
（下記「読んでいた場所は本と一緒に運ぶ」）。これは写しではない: どの atom も「読者が今どこを
見ているか」というクライアント状態で、キーボード・ページ送りボタン・目次・URL・一覧の
クリックも書き込む。取得結果はその状態を**一度だけ動かすきっかけ**であって、サーバのデータを
atom に常駐させているわけではない。
**サーバの値がそのまま atom に載り続けるなら写し（禁止）、一度きりの入力なら可**。

## アーキテクチャ

### ログインとセッション

インターネットに出しているので、`/api/*` は**既定で閉じている**。素通しするのは
`/api/health` と `/api/auth/login` と `/api/auth/logout` の 3 つだけで、
`src/server/routes/auth.ts` の `requireSession` が**完全一致で**列挙する。前方一致にしないのは、
あとから足したパスが偶然素通りしないようにするため。middleware は
`src/server/index.ts` で全ルートより先に登録してあるので、新しいルートは黙って守られる。

**利用者が 1 人なので、D1 に所有者の列は無い**。「ログインした人＝全データの持ち主」で
正しい。アカウントを増やすときに初めて `schema.ts` とマイグレーションと全クエリに波及する。

| 何を                                        | どこに                                                 |
| ------------------------------------------- | ------------------------------------------------------ |
| セッションの署名・検証・Cookie の組み立て   | `src/server/auth/session.ts`（純関数。単体テストあり） |
| ログイン・ログアウト・在籍確認と middleware | `src/server/routes/auth.ts`                            |
| front と server が交わす形                  | `src/shared/schemas/auth.ts`                           |
| 画面側のゲートとパスワード入力              | `src/front/components/RequireSession.tsx`              |
| 在籍を確かめるフック                        | `src/front/hooks/useSession.ts`                        |

**セッションは HMAC で署名した Cookie 1 本**（`chatbook_session`、30 日）。中身は失効時刻
だけで、誰であるかを持たない。**署名を先に検証してから失効を読む**ので、失効時刻を書き換えた
トークンは長いセッションではなく偽物として落ちる。D1 にテーブルは無い。

**公開環境ではセッション Cookie に `Secure` を付ける**。ブラウザは HTTPS でのみ Cookie を送る。
`vp dev` を HTTP で開く場合に限り `Secure` を外す。これにより、LAN 内のホスト名でも
開発サーバーにログインできる。

**秘密が設定されていなければ全部閉じる**。`AUTH_USERNAME` / `AUTH_PASSWORD` /
`AUTH_SESSION_SECRET` のどれかが空だと、ログインは 500 (`CONFIG_ERROR`)、保護対象は 401 の
まま。設定を忘れたまま公開してしまう事故を防ぐためで、**3 つの secret を空のまま
デプロイすると閉じた状態で出る**（下記「デプロイ」）。

画面側は `/login` へ飛ばさず、`RequireSession` がその場でパスワードを聞く。読者の居場所は
アドレスに載っている（`?page=` / `?selection=`）ので、別ルートへ送ると
戻り先を持ち回る仕掛けが要る。**401 とそれ以外は区別する**——401 はサーバーが「まだログインして
いない」と言っているのでパスワードを聞き、それ以外（回線断・500）は「確かめられなかった」
と出す。後者でパスワードを聞くと、読者のせいでないことを読者のせいにしてしまう。

**端末を失くしたときの取り消し手段は `AUTH_SESSION_SECRET` の入れ替え 1 つだけ**。
セッションは stateless なので個別には失効させられず、入れ替えると自分の端末も含めて
全部ログアウトになる。

### デプロイ

```bash
pnpm run deploy   # vp build してから cf deploy --prebuilt
```

**main への push では `.github/workflows/deploy.yml` が同じことをする**（build →
リモートのマイグレーション適用 → deploy）。手で叩くのは、それ以外のリモート操作
（`cf workers secrets update` など）か、workflow が落ちたときだけ。

リモートに触る cf のコマンドは Cloudflare の API トークンが要る。トークンは
1Password の個人アカウント（`my.1password.com`）の `Personal` vault にある項目
**`chatbook-deploy`** が正で、Deploy workflow はリポジトリの secrets から同じトークンを読む
（`CI` workflow はトークンを使わない）:

| フィールド   | 入れ先（環境変数・secrets 名） | 取り出し方                                                                      |
| ------------ | ------------------------------ | ------------------------------------------------------------------------------- |
| `credential` | `CLOUDFLARE_API_TOKEN`         | `op read --account my.1password.com 'op://Personal/chatbook-deploy/credential'` |
| `account_id` | `CLOUDFLARE_ACCOUNT_ID`        | `op read --account my.1password.com 'op://Personal/chatbook-deploy/account_id'` |

```bash
export CLOUDFLARE_API_TOKEN="$(op read --account my.1password.com 'op://Personal/chatbook-deploy/credential')"
export CLOUDFLARE_ACCOUNT_ID="$(op read --account my.1password.com 'op://Personal/chatbook-deploy/account_id')"
```

**`--account` は省かない**。`op` には仕事用のアカウントも sign in してあり、そちらが現在の
アカウントだと `Personal` vault が見つからずに失敗する。**値は標準出力に出さない**——確かめるのは
長さ（`${#CLOUDFLARE_API_TOKEN}`）か、
`https://api.cloudflare.com/client/v4/user/tokens/verify` が `active` を返すかだけにする。
secrets を入れ直すときは `gh secret set CLOUDFLARE_API_TOKEN` に標準入力で渡す。

`cloudflare.config.ts` の `bindings.d1({ id })`（と `package.json` の `db:migrate:local`、
`e2e/playwright.config.ts` の `webServer.command`、`.github/workflows/deploy.yml` の
`Apply D1 migrations`）には作者の環境の D1
（`chatbook-db`。R2 は `chatbook-pdfs`）の実 ID が入っている。**fork したら README の
「デプロイ」の手順で自分の値に置き換える**（D1 の ID はアカウントの API トークンが無ければ
使えないので秘密ではないが、そのままでは他人のデータベースを指す）。
**マイグレーションを足したらリモートにも当てる。順番は
デプロイより先**——列を足したマイグレーションが当たっていない D1 に新しいコードを載せると、
本を開く経路ごと 500 になる（理由は下記「読んでいた場所は本と一緒に運ぶ」）:

```bash
vp exec cf d1 migrations apply 95640ec2-d069-40c4-94a5-63fc625e1c8f
```

`cf d1 migrations apply` は D1 の ID を位置引数で受け取り、`./migrations` を読むので build は要らない。

Worker が読む秘密は 7 つ、`cf workers secrets update <名前> --worker chatbook --type secret_text`
で入れる（`.dev.vars` はローカル専用でデプロイには乗らない）: `LLM_API_KEY` /
`LLM_BASE_URL` / `LLM_MODEL` / `LLM_WEB_SEARCH_SUPPORTED` / `AUTH_USERNAME` / `AUTH_PASSWORD` /
`AUTH_SESSION_SECRET`。`cloudflare.config.ts` が 7 つとも `bindings.secret()` で宣言するので、
**値はすべて secret として入れる**（git には名前しか入らない）。接続先とモデルの 3 つは
**DeepSeek 以外に向けるときだけ差し替える**（既定値のままなら `https://api.deepseek.com` /
`deepseek-v4-flash` / `true` を入れる。下記「LLM の呼び分け」）。
`DEEPSEEK_API_KEY` から移ってきたデプロイは、同じ鍵を `LLM_API_KEY` として入れ直す必要がある。
**`secrets.required` があるため、デプロイには 7 つの secret が Worker に必要**——既存 Worker に
足りない secret があるとデプロイが失敗する。**Worker がまだ無い初回**は secret を事前に
入れられないので、`cf deploy --prebuilt --secrets-file <file>` で同時に渡す（README の「デプロイ」）。
`cf workers secrets update` は既存 Worker に新しいバージョンを自動で配るので、
入れ終わったあとの再デプロイは要らない。

鍵がかかっていることの確認は、公開 URL に対する 401 が唯一の証拠:

```bash
curl -s -o /dev/null -w "%{http_code}\n" https://<worker 名>.<アカウント>.workers.dev/api/pdfs  # 401
```

### PDF の処理はブラウザ側で行う（重要）

pdf.js は workerd 上で動かない（native canvas を要求して落ちる）。そのため:

- **テキスト抽出・表紙生成・描画はすべてクライアント**（`src/front/lib/pdfLoader.ts`）
- クライアントが抽出済みの `fullText` / `pageCount` / 表紙 webp / 目次（トップレベル章の
  JSON、無い本は省略）を **multipart** で
  `POST /api/pdf/open` に送り、Worker は保存だけを担う

サーバ側で PDF を解析しようとしないこと。

### ストレージの分担

| 置き場所          | 内容                                                          |
| ----------------- | ------------------------------------------------------------- |
| D1 (`DB`)         | `pdfs` / `selections` / `chat_messages` のメタデータ          |
| R2 (`PDF_BUCKET`) | PDF 本体 `pdfs/<sha256>.pdf`、表紙 `thumbnails/<sha256>.webp` |

**チャットは本に属し、ハイライトに（任意で）ぶら下がる。** `chat_messages` は `pdf_id` を
必ず持ち、`selection_id` を持つのはハイライトの会話だけ。本そのものへの質問（要約・章ごとの
質問）は **`selection_id IS NULL`** の行で、本ごとに 1 本。所有者の列が 2 つあるのは、
ハイライトを消したときにその会話だけが CASCADE で落ち、本の会話は残るようにするため
（本を消せば `pdf_id` の CASCADE で全部落ちる）。本の会話を引く索引は部分索引
`idx_chat_messages_pdf_time`（`WHERE selection_id IS NULL`）で、ハイライトの会話は 1 行も
載らない。ハイライトの検索（`findSelections`）は `selection_id` で EXISTS を取るので、
本の会話は構造的に混ざらない。

同一性は **内容の SHA-256** で判定する。同じ本を開き直すと同じ `pdfs.id` を返しつつ、
`fileName` / `fullText` / `pageCount` / `outline` を最新の抽出結果で**上書き**する
(`src/server/services/pdfService.ts` の `openPdf`)。ここを「既存レコードをそのまま返す」に
戻すと、古いメタデータが残り続ける不具合になる。

#### 本を開くまでの往復を増やさない

実測で分かった要点が 4 つある（2 冊で測った——209 ページ・2.3MB の実書籍と、
449 ページ・22MB の実書籍。**効くのはページ数ではなくバイト数**で、449 ページの抽出も
1 秒足らずで終わる）。本番では各段が往復コストを払うので、**直列に足したものがそのまま
待ち時間になる**。

- **アップロードした本のバイト列は手渡しする**（`src/front/lib/uploadedFileHandoff.ts`）。
  `useOpenPdfBook` が成功時に読者の選んだ `File` を 1 枠だけ置き、`usePdfDocument` が
  `/file` を叩く前にそれを見る。**上げたばかりの本を下ろし直さないため**——22MB の本を
  スマホから足すと、上りに 76 秒かけた直後に同じ 22MB を 49 秒かけて落としていた
  （本番の `cf observability tail` で実測。サーバ側の処理は 1.3 秒しかかかっていない）。
  **バイト列ではなく `File` を持つ**のは、pdf.js が渡されたバッファを detach するのと、
  `StrictMode` が読み込みを 2 回走らせるため（`File` は何度でも読み直せる）。
  **枠は 1 つで、手放すのはドキュメントを組み立て終えたとき**——途中で中断した読み込みに
  備えて残し、2 冊分を抱えない（スマホのメモリに数十 MB が居座る）。E2E の
  「adding a PDF from the shelf opens the reader…」が `/file` へのリクエストが 0 件で
  あることを見張る
- **`GET /pdf/:pdfId/file` はブラウザに持たせる**。本は自身のバイト列のハッシュで保存
  されるので、ある id が指す中身は変わらない。`Cache-Control: private, max-age=31536000,
  immutable` と R2 の `httpEtag` を返し、`If-None-Match` は `onlyIf` で R2 に渡して 304 に
  する。**ヘッダをこちらで突き合わせてはいけない**——オブジェクトの取得自体は起きてしまう。
  `private` なのはセッションの内側にあるため（共有キャッシュに載ると次に尋ねた人へ本が渡る）
- **PDF バイナリの取得は本（`GET /pdf/:pdfId`）を待たない**。id は読者がたどったアドレスに
  載っているので、`usePdfDocument(pdfId, book)` は id だけで download を始め、`book` は表紙
  を作る要否にしか使わない。ここを `book` 待ちに戻すと、D1 を 2 回とハイライトと R2 の head
  を経る往復ぶん、download の開始が遅れる
- **応答に使わない列を select しない**。`/file` が要るのは `filePath` と `fileName` だけで、
  行ごと引くと `full_text`（実書籍で 213KB）まで D1 から読む。`readPdf` のハイライトと表紙の
  head は互いに独立なので `Promise.all` で並べる

**効かなかったもの**: `pdf.worker`（gzip 486KB）の先読み。`modulepreload` は destination が
script なので worker が同じファイルをもう一度落とし、`rel="preload" as="worker"` は Chromium
が認識せず preload 自体が発生しない。**計測して両方とも取り下げた**ので、同じことを試す前に
ここを読むこと。

### 外部入力のバリデーション（zod）

front と server が交わす形は `src/shared/schemas/` に zod スキーマとして 1 箇所だけ置き、
型は `z.infer` で導出する（`error.ts` / `book.ts` / `config.ts` / `selection.ts` / `citation.ts` /
`chat.ts` / `sse.ts`）。front・server どちらにも同じ概念の型を書かないこと。

- **サーバの受け口**は `src/server/routes/validation.ts` の `validate(target, schema)`
  （`@hono/zod-validator` のラッパ）を通す。素の `zValidator` は zod のレポートをそのまま
  400 で返すため、クライアントが読む `error.message` を持たない。`validate` は
  `{ error: { code: "VALIDATION_ERROR", message: "Invalid request body: pageNumber" } }`
  の形に揃える。メッセージは zod の文言ではなく違反フィールドのパスなので、zod の更新で
  変わらない
- **クライアントの受け口**は `src/front/lib/fetcher.ts` の `fetcher(url, schema, init?, fetchFn?)`。
  `schema.safeParse` を通った値だけを返す。**レスポンスが返ったあとの失敗 2 系統**——サーバが
  拒否した（`error.code` を載せる。取れないときは `"UNKNOWN"`）と、レスポンスがスキーマに
  合わない（`"INVALID_RESPONSE"`）——を `ApiError`（`message` / `code` / `status` / `kind`）に
  揃えて throw する。`fetch` 自体が reject するネットワーク断・abort はここでは包まず、
  `TypeError` / `AbortError` がそのまま呼び出し側へ伝わる（包む版は下記 `resultFetcher`）
- **`src/server/services/chatService.ts` の `LlmMessage`** は LLM 送信用で `system` role を
  含み、保存される `ChatMessage`（`src/shared/schemas/chat.ts`）とは別物。shared に混ぜないこと

エラー形式は 2 系統あり、**ペイロード `{ code, message }` だけを共通化して transport の差は
残している**。ストリーム開始前は HTTP ステータス + `{ error: { code, message } }`、開始後は
`event: error` + 裸の `{ code, message }`。SSE ではイベント名が判別子なので `error` で包む
意味がない。ワイヤ上の `code` は前方互換のため `z.string()` で受け（読み手は知らない code を
渡す以外にできることがない）、サーバ側の構築だけ `shared/schemas/error.ts` の `ErrorCode`
union + `satisfies` で固定する。

### 失敗の運び方（neverthrow）

**失敗はユーザーに見える形にするか、握りつぶす理由をコメントに書くかのどちらかにする。**
`console.error` だけで済ませない（それは前者でも後者でもない）。

- **D1 / R2 に触る service は `ResultAsync`**（現状 `pdfService.ts` の 6 関数）。エラー型は
  `src/server/services/serviceError.ts` の
  `ServiceError = { type: "NOT_FOUND" } | { type: "STORAGE"; cause }` の 2 つだけで、
  `notFound()` / `storageFailure(cause)` が作る。route が `.match()` で封筒に落とす
  （`src/server/routes/pdf.ts` の `serviceFailureResponse` が 404、`storageFailureResponse`
  が 500 を組み立てる。**名前が似ているが、`storageFailure` は service が返す値、
  `storageFailureResponse` は route が返すレスポンス**）。「無い」は各エンドポイントの言葉で
  404、「ストアが応答しない」は一律 `INTERNAL_ERROR` の 500 で、`cause` はサーバのログにだけ
  出す。バインディングに触らない service（`chatService.ts` は純粋関数、`llmService.ts`
  は throw + callbacks でストリームを運ぶ）はこの対象外
- **想定外の throw と未定義パスは `src/server/index.ts` の `app.onError` / `notFound` が拾う**
  （それぞれ `INTERNAL_ERROR` / `ROUTE_NOT_FOUND`。どちらも `shared/schemas/error.ts` の
  `ERROR_CODES` に載っており、`index.ts` が `satisfies ErrorCode` で固定して唯一発行する）。
  Hono の既定は `text/plain` の "Internal Server Error" を返し、これは封筒ではないので
  `fetcher` からは `UNKNOWN` にしか見えない。`/api/*` だけが Worker に来る
  （`cloudflare.config.ts` の `runWorkerFirst`）ので、`notFound` が SPA の直リンクを奪うことはない
- **フロントの読み取り（SWR）は throw ベースの `fetcher` のまま**。SWR の `error` state が
  その境界の Result そのもので、`Err` に変換して戻すのは往復の無駄
- **失敗を画面に出す mutation とイベントハンドラ起点の 1 回きりの取得は `resultFetcher`**
  （`ResultAsync<T, ApiError>`）。受け皿になる SWR が無いので、失敗は値で返さないと消える。
  現在の該当箇所は本の削除（`ShelfPage`）・ハイライトの作成（`useAskAboutSelection`）・
  ハイライトの削除（`useHighlights`）・チャット履歴の取得（`AppPage`）・読書位置の保存
  （`useReadingStateSync`）・ログイン（`RequireSession`）・ログアウト（`SettingsMenu`）の 7 つ。
  **例外は `usePdfDocument.ts` の `storeCoverIfMissing` / `storeOutlineIfMissing` の 2 つ**で、
  これらは失敗を出さないと決めた書き込み（下記「意図的に握りつぶす」）なので
  `fetcher` + try/catch のままでよい
- **アップロードだけ `postWithProgress`**（`fetcher.ts`。返すものは `resultFetcher` と同じ
  `ResultAsync<T, ApiError>`）。**`fetch` は上りの進捗を報せられない**ので、ここだけ
  `XMLHttpRequest` を通す。本はこのアプリが送る唯一の「進み具合を見せないと止まって
  見える大きさ」のもの（22MB を上げるだけで実測 76 秒。上記「本を開くまでの往復を
  増やさない」）。**上りの progress は `request` ではなく `request.upload` 側のイベント**。
  **拒否の言葉は `readRefusal` に戻して揃える**——XHR の応答を `Response` に組み直して
  から通すので、文言が二重にならない。**`load` リスナの中から例外を出さないこと**——
  あそこでの throw は Promise をどちらにも settle させず、読者は終わらない覆いの前に
  残される。ブラウザが畳んだリクエストが持つ 200〜599 の外のステータスは `Response` に
  組み直せないので、`networkFailure` に落とす（`fetcher.test.ts` の
  「hands back a failure rather than waiting forever…」が唯一の見張り）。
  呼ぶのは `useOpenPdfBook` 1 箇所で、抽出の失敗も同じ結果に載せるため公開型だけ
  `ApiError` ではなく `Error` に広げてある。`createRequest` はテストの差し替え口
- **`ApiError` の `kind`** は `http`（サーバが拒否した）/ `parse`（返ってきた形が違う）/
  `network`（応答が無い）。`parse` は `fetcher` も立てるので throw 経路にも現れる。
  `network` を作るのは `resultFetcher` と `postWithProgress` の 2 つだけ（`fetcher` は
  fetch の reject を包まない）。
  クライアント固有の `code` は `fetcher.ts` の `CLIENT_ERROR_CODES` に集約してあり
  （`UNKNOWN` / `INVALID_RESPONSE` / `NETWORK_ERROR` / `ABORTED`）、**リテラルで書かないこと**——
  `ApiError.code` は `string` なので typo しても型で落ちない
- **レンダー中の throw は Result では拾えない**ので、`src/front/routes.tsx` が両ルートに
  `errorElement`（`src/front/components/RouteErrorBoundary.tsx`）を張る

**表示する文言は、それを描くコンポーネントが組み立てる。**フックは理由（サーバや例外の
`message`）だけを返す——`usePdfDocument` / `usePdfOutline` / `useAskAboutSelection` /
`useReadingStateSync` / `PdfPage` の `onError` はすべてこの形で、前置きは `PdfViewer` /
`PdfOutline` / `AppPage` が付ける。
**例外は `chatErrorAtom` ただ 1 つ**で、書き手が複数（送信の失敗と履歴の取得失敗）・読み手が
1 つ（`ChatArea`）なので、完成した文を atom が持つ。

失敗の受け皿と表示場所は次のとおり。新しい失敗を足すときはこの表のどれかに合流させる:

| 失敗                                       | 受け皿                                                | 出る場所                                                                         |
| ------------------------------------------ | ----------------------------------------------------- | -------------------------------------------------------------------------------- |
| 本棚の読み込み・削除・追加・ドロップの拒否 | `ShelfPage` の `actionError` と SWR の `error`        | 本棚上部の赤い枠                                                                 |
| 本の読み込み                               | `useBook` の `error` → `bookError` prop               | ビューア中央とチャットパネル                                                     |
| PDF バイナリの取得・pdf.js の構築          | `usePdfDocument` の `error`                           | ビューア中央                                                                     |
| ページの描画                               | `PdfPage` の `onError` → `PdfViewer` の `renderError` | ビューア上部（ページを移ると消える）                                             |
| 目次の取得                                 | `usePdfOutline` の `error`                            | 目次パネル                                                                       |
| ハイライトの保存                           | `useAskAboutSelection` の `saveError`                 | ビューア上部（ポップオーバーは開いたまま。狭い画面では質問の入力欄が開いたまま） |
| ハイライトの削除                           | `HighlightListPanel` の `actionError`                 | ハイライト一覧の検索行の下（次の削除で消える。下記の例外あり）                   |
| ハイライトの検索                           | `useHighlightSearch` の `searchError`                 | 同じ枠。削除の失敗が出ている間はそちらが優先される                               |
| チャットの送信・履歴の取得                 | `chatErrorAtom`                                       | チャットパネル（狭い画面ではシート）                                             |
| リンク先の passage が見つからない          | `useReadingLocation` の `passageMiss`                 | ヘッダ直下の帯                                                                   |
| 読書位置の保存                             | `useReadingStateSync` の `saveError`                  | ヘッダ直下の帯                                                                   |

`chatErrorAtom` だけ二重の口がある。**atom が表示の正、`sendMessage` の戻り値
（`ResultAsync<string, ApiError>`。成功時の値は保存された回答の id）は呼び出し元の
フロー制御用**という分担で、戻り値を捨てた呼び出し元があっても画面が無言にならないように
してある。新しい送信の開始と、別のハイライトを開いたときにクリアする。

#### 意図的に握りつぶす

次の 12 行は失敗を画面に出さない（`HighlightListPanel.tsx` の行だけは、出す場所が残って
いれば出す）。いずれも理由をコメントに書いてあり、**理由を書かずに握りつぶしを増やさない
こと**:

| 箇所                                                               | 握りつぶす理由                                                                                                   |
| ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| `pdfLoader.ts` の表紙生成 / `usePdfDocument.ts` の表紙の後追い保存 | 表紙は装飾。本棚がタイトルで代替する                                                                             |
| `pdfLoader.ts` の目次抽出 / `usePdfDocument.ts` の目次の後追い保存 | 目次はチャットの抜粋を絞るだけ。読めなくても書けなくてもページ窓で動き、本を開くことを止める方が読者の損         |
| `sseParser.ts` / `llmService.ts` の断片パース                      | ストリームの 1 ブロックが壊れても残りは使える                                                                    |
| `routes/pdf.ts` のクライアント切断後の送信                         | throw を通すと回答の保存に届かない                                                                               |
| `pdfService.ts` の `readPositionData`                              | 壊れた 1 行で本ごと開けなくしない（下記「`positionData` の正準形」）                                             |
| `chatService.ts` の `readCitations`                                | 出典が読めなくても回答そのものは見せる                                                                           |
| `textFragment.ts` のリンク解析                                     | 解析できない = passage へのリンクではない、という正常系                                                          |
| `pdfOutline.ts` の `resolvePageNumber`                             | dest が解けない 1 項目はページ無しで並べ、残りは使える                                                           |
| `documentExcerpt.ts` の `readStoredOutline`                        | 壊れた目次 1 列でチャットを止めない。ページ窓で動く                                                              |
| `useReadingStateSync.ts` の離脱時の flush                          | 送る先の画面がもう無い（本棚へ戻る・タブを閉じる）                                                               |
| `HighlightListPanel.tsx` の削除失敗（一覧を離れていたとき）        | 出す場所がもう無い（チャットを開くと一覧ごと畳まれる）。消えなかったハイライトはそこに在るので、戻れば試し直せる |
| `useServerConfig.ts` の取得失敗                                    | Web 検索は「あり」と仮定して進む。送ってもサーバが落とす                                                         |

**報告しないためではなく報告する主体が別**という catch が 2 つある。`SelectionPopover` の
`onSubmit` を囲むもの（質問の失敗は `useAskAboutSelection` が受け持つ。ここで再 throw すると
イベントハンドラの外へ抜け、`errorElement` にも届かない）と、`usePageBaseSize` の
`getPage` を囲むもの（同じページを `PdfPage` も開こうとしていて、描けない理由はそちらが
読者に伝える。最後に分かっていた寸法を保つので、通りすがりにレイアウトが畳まれない）。

#### `positionData` の正準形

ハイライトの座標は `{ rects, pageWidth? }` が正準形で、**未知のキーは strip する**。

- 書き込み（`POST /api/pdf/:pdfId/selections`）は `validate("json", ...)` で厳格に検証する。
  ビューアは計測結果（`startIndex` / `endIndex` / `pageNumber` も持つ）を丸ごと送ってくるが、
  保存されるのは正準形だけ
- 読み出し（`pdfService.ts` の `readPositionData`）は `safeParse` + `{ rects: [] }`
  フォールバック。**ここを strict にすると正準形でない既存行のある本が開けなくなる**。
  JSON として壊れた行 1 件で本ごと 500 にしないためでもある

### pdf.js のランタイムアセット

`scripts/copy-pdfjs-assets.mjs`（`postinstall` で実行）が `cmaps` と `standard_fonts` を
`public/pdfjs/` に複製する。`src/front/lib/pdfjsConfig.ts` の `PDFJS_ASSET_OPTIONS` で
`cMapUrl` / `standardFontDataUrl` を渡す。

**`cMapUrl` が欠けると、出版された日本語 PDF が白紙になる**——CID-keyed フォントを描くには
CMap テーブルが要る。これを守っているのは E2E 1 本だけで（下記「E2E の前提」の
`cid-font-book.pdf`）、グリフを埋め込んだ PDF では再現しないので、cMap 周りに触ったら
そのテストを走らせること。
**`standardFontDataUrl`（埋め込まれていない標準 14 フォント）を守るテストは今のところ無い**。
ブラウザは黙ってシステムフォントに落とすため、自動で検出する手立てがない。

`src/index.css` の `.hiddenCanvasElement { display: none }` も必須。pdf.js が `<body>` に足す
計測用 canvas が既定の 300×150 でレイアウトに参加し、ページ下部に空白が出る。

**`pdfjsConfig.ts` は pdf.js の legacy ビルドを使い、そのうえで ReadableStream の
非同期イテレーションを自前で polyfill する**（`src/front/lib/readableStreamAsyncIterator.ts`）。
legacy ビルドの core-js が埋めるのは ECMAScript API だけで、非同期イテレーションは Web API
なので対象外。WebKit は iOS/iPadOS 26.x 現在（2026-08 確認）も未実装のため、polyfill を
外すと pdf.js v6 の `getTextContent` が `for await` の入口で落ち、iPad では Safari も
Chrome も（どちらも中身は WebKit）、ページ描画（`PdfPage`。全ページが
「このページを表示できません: undefined is not a function」）と本の追加（`pdfLoader` の
テキスト抽出。本棚上部の赤帯に出る）の両方が失敗する。デスクトップの Chrome / Firefox は
ネイティブ実装があるので polyfill は何もしない（Safari は 27 で実装。26 以前は polyfill が
効く）。**pdf.js の値 import は `pdfjsConfig.ts` 経由に限る**（現状それ以外は type import
のみ。直接 import すると legacy でないビルドが混入し、install より先に走りうるが、lint は
止めない）。legacy が要る理由と「本体と worker の両方が legacy でなければならない」制約は
`pdfjsConfig.ts` 冒頭のコメントが正。
テストは 2 段ある。**polyfill のループ挙動は `readableStreamAsyncIterator.test.ts`**
（完走で release・途中 break で cancel・エラーでも元のエラーのまま release・ネイティブ実装が
あれば触らない）、**install の配線は E2E の「a book still opens where ReadableStream cannot
be iterated…」**（ネイティブの iterator を消してから本を開く。Chromium にはネイティブ実装が
あるので、消さずに走る他の E2E では配線の欠落が隠れる）。**legacy ビルドの選択だけは
どのランナーも守れない**——jsdom は Node が、E2E は desktop Chromium が新しい ECMAScript API
を持つため、既定ビルドへ戻しても素通しする。そこは古い端末の実機だけが検出する。

### テキスト選択とハイライト

**この機能に手を入れる前に `docs/PDF_TEXT_SELECTION.md` を読むこと。** 選択位置のズレ・選択範囲の
暴走・ハイライトの欠けは、いずれも見た目では気付きにくく、原因も pdf.js の CSS 契約や DOM 順序と
いった非自明な箇所にある。実装の勘所と検証方法をそこにまとめてある。

以下は特に壊しやすい点の要約:

- テキストレイヤーは pdf.js 公式の `TextLayer` を使う（`src/front/components/PdfViewer/PdfPage.tsx`）。
  自前で span を並べると座標変換を誤って選択位置がずれる
- `src/index.css` の `.textLayer` は pdf.js 公式 CSS の移植。`--font-height` / `--scale-x` を
  `font-size` と `transform` に変換する定義を削ると、span が本文より狭くなり選択範囲がずれる
- `endOfContent` とその移動処理（`src/front/lib/textLayerSelectionGuard.ts`）が無いと、
  行末を越えたドラッグがページ全体を選択する
- 同じ canvas への並行 `render()` は pdf.js が例外を投げる。StrictMode の二重実行に備えて
  `RenderTask` を保持し再実行前に `cancel()` する
- `HighlightOverlay` はテキストレイヤーより上（`z-10`）に置きつつ、コンテナは
  `pointer-events-none`、ハイライト自身だけ `pointer-events-auto` にする。
  コンテナが pointer events を受け取るとページ全面が覆われ、選択が一切できなくなる
- 選択矩形はスクロールコンテナではなく**ページ要素**基準で保存する

**ページ要素とは `data-page-container` を持つ箱**（`PdfViewer.tsx`）で、1 ページ分の canvas・
テキストレイヤー・`HighlightOverlay`・ポップオーバーがそこに同居する。見開きではこれが 2 つ
並ぶので、**どのページで測るかは現在ページから決めつけず DOM から引く**——選択は
`selection.anchorNode`（読者が押し下げた側。範囲は常に文書順なので、右から左へのドラッグでは
`startContainer` が別のページになる）から、引用箇所の印は引用が名指したページ番号から
`data-page-container` を辿る。

**2 ページにまたがったドラッグは、押し下げたページの分だけを取る**
（`selectionRects.ts` の `rangeWithinPage` が範囲をそのページのテキストレイヤーで切り、
`pdfTextMatcher.getSelectionFromTextLayer` はその切った `Range` を受け取る）。矩形は 1 ページの
ピクセルで保存されるので、2 ページ目の分は行き場がない——切らずに測るとページの外まで伸びた
矩形がそのまま保存される。E2E の「keeps a drag that runs on to the next page…」が守る。

**質問ボックスが出ている間、コピーを答えるのは `SelectionPopover`**。あの入力欄が
フォーカスを取った時点でブラウザ自身の選択は collapse しており、`pendingOn` が描く
オーバーレイと `.textLayer ::selection` の透明化のせいで**選択されたままに見える**ので、
何もしないと Cmd+C はクリップボードを更新しない（読者には古い内容が貼り付く）。
ボックスは document の `copy` を購読し、渡された `quote`（＝ `popoverState.selectedText`）を
`clipboardData` に書いて `preventDefault` する。ガードは 2 つで、**入力欄の中に選択がある
とき**（読者が打った文をコピーしている）と、**どこかに生きた選択が残っているとき**
（チャットの回答など。ブラウザ自身がコピーできる）は手を出さない。
**外側クリックで閉じるのは左ボタンだけ**——右クリックはキーボードを使わずに
コピーする経路で、そこで閉じると `handlePopoverDismiss` の `removeAllRanges` が
メニューの出る前に選択を消す。守っているのは jsdom の `SelectionPopover.test.tsx`
（傍受・2 つのガード・解除・右クリック）と `PdfViewer.test.tsx` の配線 1 本、
そして E2E の「copies the passage a reader chose with the question box over it」。

### チャットのストリーミング

本は 2 種類の会話を持ち、どちらも SSE でイベントは `token` / `citation` / `done` / `error`:

| 会話                       | ルート                                                |
| -------------------------- | ----------------------------------------------------- |
| ハイライトにぶら下がる会話 | `POST /api/pdf/:pdfId/selections/:selId/chats`        |
| 本そのものの会話           | `POST /api/pdf/:pdfId/chats`（本文を `scope` で指定） |

**配管は 1 箇所**——`src/server/services/chatStream.ts` の `streamChatReply` が、イベントの
送り方・保存してから `done` を送ること・切断後も保存を完走させる `waitUntil` を持つ。ルートが
持つのは履歴の読み出し・質問の保存・抜粋とプロンプトの組み立てだけ。回答の書き込みは
`routes/pdf.ts` の `saveAnswerInto` が両ルートぶんを担う（所有者は `{ pdfId, selectionId }`
で、本の会話は `selectionId: null`）。

- クライアントは `src/front/lib/sseParser.ts` の `createSseParser` で読む。
  SSE は**空行がブロック境界**で、`event:` は同じブロックの `data:` と対にする。
  バッファ全体から `data:` を検索すると同時到着したイベントが混線する
- `createSseParser` が返すのは `{ event, data: unknown }` まで。そのあと
  `src/front/hooks/useChatStream.ts` が `src/shared/schemas/sse.ts` の
  `chatSseEventSchema`（4 イベントの discriminated union）で `safeParse` し、通ったものだけ
  扱う。**キャストで済ませないこと**——未知の種別の出典が `CitationBadge` の描画に届く
- 送信は **必ず `useChatStream` の `sendMessage` を通す**。ポップオーバーからの初回質問も
  `useAskAboutSelection` 経由でここに来る。生 `fetch` にすると質問文の即時表示と
  「考え中…」が出なくなる
- **送り先は `selectionId` が決める**。`null` なら本そのものの会話
  （`/api/pdf/:pdfId/chats`）、文字列ならハイライトの会話。本の会話には**本文の範囲を
  `options.scope`（`PageRange[]`）で渡し**、送信 body では `{ ranges }` に包まれる
  （`scope` を渡さない質問では `JSON.stringify` が丸ごと落とす）。範囲を作るのは
  `src/front/lib/chatScope.ts` の `scopeRanges`（空 = 本全体 = `[{1, pageCount}]`）
- **回答を保存できなかったときは `done` ではなく `event: error`（`CHAT_SAVE_FAILED`）を送る**。
  保存前に `done` を送ると、画面には回答が出そろっているのにリロードで消える。
  ここを `.catch(console.error)` に戻さないこと
- **`CHAT_SAVE_FAILED` だけは回答を画面に残す**。他の `event: error` は生成が途中で切れた
  ことを意味するので断片を捨てるが、これは回答が完成したうえで書き込みだけが落ちた場合で、
  消すと読むこともコピーすることもできなくなる（生成コストは既に払っている）。
  `useChatStream` がこのコードで分岐し、`chatFailureMessage` も「取得に失敗」ではなく
  「保存できませんでした」と言い換える
- ポップオーバーからの初回質問は**保存された回答を待たない**。`sendMessage` の完了を待つと
  ポップオーバーが 10 秒前後ページを覆う。閉じる合図はハイライトの保存が成功したこと
  （`useAskAboutSelection`）で、ストリーム自体の失敗は `chatErrorAtom` が受ける
- **ポップオーバーは保存が終わるまで開いたままなので、送信中フラグが要る**
  （`SelectionPopover` の `asking`）。無いと 2 回目の送信がハイライトを二重に作り、
  2 本目の回答が 1 本目を `abortChatStream` で殺す。`onSubmit` を await する型なのはこのため

#### 回答の追随はどこで止まるか

- **読者が上へスクロールしたら、その回答の間は最下部への追随を止める**
  （`src/front/components/ChatArea/ChatMessageList.tsx`）。回答を最初から読もうとした読者を、
  次のトークンで足元へ引き戻さないため。追うかどうかは `followingRef`（同ファイルのローカル
  ref。初期値は追う。書き手はスクロールの判定と再開の 2 つ、**読み手は追随の effect だけ**）で、
  atom ではないので `ChatMessageList` が unmount される操作——一覧に戻る・パネルを畳む・
  シートを閉じる——のたびに初期値へ戻る
- **止める判断は方向で行う**——最下部へ寄せるのはこちらの `scrollIntoView` だけで、それは
  下向きにしか動かない（実 Chrome で、トークンごとに `scrollIntoView` を呼びながら本文を
  伸ばしたときのスクロールイベント 116 件がすべて単調増加で、止まった先が最下部ちょうど
  だったことを実測。2026-08 確認）。だから直前の位置（`lastScrollTopRef`。誰が動かしたかに
  関わらず毎イベント控えるので、追随が刻む途中経過も基準を押し上げる）より `scrollTop` が
  減ったイベントは読者のものと分かる。フラグやタイマーで「自分が動かした最中か」を数えるより
  確かで、ホイール・スクロールバー・指・キーボードのどれで動かしても同じ 1 本の判定を通る
  （下記「狭い画面のリーダーは 1 カラム」の入力の表でいう「分けない」側）
- **最下部かどうかは方向より先に見る**（`ChatMessageList.tsx` の `AT_BOTTOM_EPSILON_PX` =
  4px の許容つき）。ペインの高さが変わる操作——シートの引き上げ・スプリッターのドラッグ・
  最大化——ではブラウザが `scrollTop` を切り詰め、読者が触っていない上向きのイベントが飛ぶ。
  **切り詰められた先は定義上いつも最下部**なので、先に最下部を見れば再開の側に落ちる。許容を
  0 にすると、小数でスクロールする画面では最下部と判定されず、戻しても二度と再開しなくなる
- **止めるのはストリーミング中の上スクロールだけ**（`ChatMessageList` の `isStreaming`。
  最下部での再開はいつでも走る）。書き終わった回答を読み返す上スクロールで止めると、
  **同じ会話で次に質問したときに、その質問も回答も画面の外に出たままになる**——送信は
  `isStreaming` を true にするので、次の箇条の再開が挟まらない
- **追随の再開はスクロールの後に置く**。確定回答の append と `isStreaming` が下りるのは同じ
  コミットなので、先に再開すると、途中まで読んでいた読者を最後の 1 回だけ引きずり下ろす。
  **再開が起きるのは `isStreaming` が false になるコミット全部**で、ストリームの終了のほかに
  `abortChatStream`（一覧に戻る・`openChat` で別の会話を開く）も通る。だから会話を替えれば
  停止は残らない

守っているのは jsdom の「following the answer as it streams」9 ケース（`it` 6 本と `it.each`
の 3 ケース）。`vp exec vitest run src/front/components/ChatArea/ChatMessageList.test.tsx -t
"following the answer as it streams"` で走る。**追随のスクロールが刻む途中経過を流すテストが
方向判定の唯一の見張り**で、無いと途中経過を読者と取り違える実装が素通りする。見ていないもの
が 2 つあり、**ペインの寸法が変わる経路**（jsdom は `clientHeight` を固定値で置くので切り詰めの
イベントが起きない）と、**実ブラウザのスクロールが本当に単調かどうか**（流すのは合成した
途中経過なので、上の実測だけが根拠）はどのテストも通らない。**E2E も無い**——チャットの送信には
実キーが要る（上記「worktree を作ったら最初に `.dev.vars` を用意する」）ので、手で見るなら
メインクローンの `LLM_API_KEY` を入れ、長い回答の途中で上へスクロールする。

#### 図解は mermaid と HTML の 2 通りで書かせる

**書き分けさせるのは system prompt**（`src/server/services/llmService.ts` の
`buildSystemPrompt`）。mermaid の行の直後に HTML の行がある。**位置はテストが 2 組で
押さえている**——`MERMAID_RULE`〜`TABLE_RULE` の間を見る 1 本が HTML の行を、
`TABLE_RULE`〜`CITATION_RULES` の間を見る既存 4 本が web search の指示を固定している。
だから**新しい指示は `MERMAID_RULE` の行より前か、`CITATION_RULES` の後ろ（プロンプトの
末尾）に足す**。2 つの区間の内側に足すと、どちらかの組が落ちる。

フェンスは 2 つだけ特別扱いする。どちらも `ChatMessageBubble.tsx` の `pre` レンダラ
（`fenceRenderer(streaming)`）が検出して差し替える。

| フェンス       | 差し替え先                        | 読者に見えるもの                                   |
| -------------- | --------------------------------- | -------------------------------------------------- |
| ` ```mermaid ` | `MermaidBlock.tsx`（`ChatArea/`） | 描かれた図（描けなければコードのまま）             |
| ` ```html `    | `HtmlDiagram.tsx`（`ChatArea/`）  | キャプション付きのリンク。押すとポップアップで開く |

`HtmlDiagram` が出すのは画面を覆う `role="dialog"` のモーダルで、ページ上の選択に貼り付く
`SelectionPopover` のポップオーバーとは別物である。

**フェンス本文は `textOf` が再帰的に集める。** `language-html` は highlight.js の `xml`
文法に当たるので、`<code>` の子は text ノード 1 つではなく、`hljs-*` の span 2 つと
その間の text 2 つに割れる（2026-09-14 実測）。素朴に `children[0].value` を読むと
（`children[0]` は span なので）`null` が返り、**リンクが出ないまま黙ってコードブロックに
落ちる**（エラーは出ない）。本文そのものを見張っているのは `ChatMessageBubble.test.tsx`
の「hands the popup the answer's own html…」で、リンクが出ること自体は同じファイルの
「shows an html fence as the link…」と「names the link 図解を見る…」も見張っている。

**キャプションはフェンスの info string**（` ```html title="…" `）。**書くのはモデル**で、
書式を指示しているのは system prompt の HTML の行。読むのは `ChatMessageBubble.tsx` の
`fenceCaption`（mdast-util-to-hast が `<code>` の `data.meta` に残したものを読む）と
`src/front/lib/htmlDiagram.ts` の `captionFromMeta`。読めなければ「図解を見る」——**文言の
既定を持つのは描く側**（`HtmlDiagram`）で、`fenceCaption` は null を返すだけ。

**回答の HTML はアプリの DOM に入らない。** 見せるのはリンクだけで、文書は `iframe` の
`srcdoc` に渡す。`sandbox` は `allow-scripts` のみで、**`allow-same-origin` を足しては
いけない**——足すとフレームがアプリと同一オリジンになり、Cookie も localStorage も DOM も
読め、自分の sandbox 属性も外せる。`allow-scripts` を残すのは図が自分で描けるようにする
ため。**`srcdoc` には doctype を補う**（`asStandaloneDocument`）。無いとブラウザが後方互換
モードで組み、回答が書いた幅・高さの意味が変わる（回答が自分で書いていればそのまま）。
**mermaid 側だけは非対称**で、`MermaidBlock.tsx` は `mermaid.render` の SVG を
`dangerouslySetInnerHTML` でアプリの DOM に置く（`src/` で唯一の使用箇所）。あちらは
mermaid 自身の sanitizer（既定 `securityLevel: "strict"`）に委ねてよく、回答が書いた生の
HTML はそこを通せない。

**ストリーミング中はリンクを出さない。** `ChatMessageList` が確定メッセージとは別に描く
ストリーミング用バブルが `streaming` を渡し、`pre` はそれを読んでコードブロックのまま
据え置く。書きかけの文書を開かせないためと、開いたポップアップが回答確定で unmount する
（＝閉じる）のを避けるため。**この配線だけは `ChatMessageList.test.tsx` の 1 本が見張って
いる**（外しても他は green のまま）。

**Escape は `document` の keydown で受ける**（`SettingsMenu` / `SelectionPopover` と同じ形）。
`ConfirmDialog` のラッパー `onKeyDown` を採らないのは、**ヘッダをクリックするとフォーカスが
`body` に落ち、React の根の外側なので合成イベントが届かない**ため。同じ購読で
`stopPropagation` し、`window` でページ送りキーを読む `PdfViewer` に背後のページを送らせない
（`preventDefault` はしないのでブラウザのショートカットは生きている）。**`ConfirmDialog` は
この限りではない**（開いている間も `←` / `→` がページを送る）。

割り切りが 1 つある。**フレームの中をクリックした後の Escape は届かない**——sandbox の別
ドキュメントなので原理的に届かない（Escape を `postMessage` で送る橋は、回答の文書にこちらの
スクリプトを混ぜることになるので足さない）。閉じるボタンが常に効く道。

**HTML 側の**見張りは jsdom の 4 ファイル。`src/front/lib/htmlDiagram.test.ts`（6 本。
キャプションの書式と doctype）、`HtmlDiagram.test.tsx`（10 本。リンク・sandbox と srcdoc・
開く前は閉じている・内側クリックで閉じない・Escape・外側クリック・既定文言・body に
フォーカスがあっても閉じること・ページ送りキーの対 2 本）、`ChatMessageBubble.test.tsx` に
4 本（フェンスの差し替え・ストリーミング中の据え置き・hljs が割った本文の回収・既定文言）、
`ChatMessageList.test.tsx` に 1 本（配線）。**E2E は無い**——チャットの送信に実キーが要るため。
**jsdom は iframe の中身を 1 ピクセルも描かず `srcdoc` も読み込まない**ので、テストは
`srcdoc` / `sandbox` / `title` という渡し方までしか見ていない。そこは手で見る——メイン
クローンの `.dev.vars` に実キーを入れて `vp dev` し、mermaid で描けない図（自由なレイアウト・
並置した対比）を求める質問を送り、リンクを押してフレームの中身と DevTools の Console を見る。
**2026-09-14 に実ブラウザで確かめた記録**（1280×800 px）: リンクの文言はモデルが書いた
`title` と一致し、フレーム内の要素が描画され、フレーム内の `<script>` が走り、開いている間の
`→` はページを送らず閉じると送り、console の error / warning は 0 件だった。390×844 px でも
ポップアップは画面に収まり（358×675 px）、console は静かだった。

### LLM の呼び分け

`src/server/services/llmService.ts`。**OpenAI 互換の API であることだけが前提**で、
プロバイダごとの差を吸収する層は持たない（あるのは下記の Web 検索の可否 1 つだけ）。

**プロンプトに指示を足すときは位置に制約がある**——上記「図解は mermaid と HTML の 2 通りで
書かせる」の `MERMAID_RULE` / `TABLE_RULE` / `CITATION_RULES` が区間の区切りで、テストが
その 2 つの区間の中身を固定している。

| モード      | エンドポイント                                                              |
| ----------- | --------------------------------------------------------------------------- |
| 通常        | `<LLM_BASE_URL>/chat/completions`（OpenAI SDK 経由）                        |
| Web 検索 ON | `<LLM_BASE_URL>/responses` に `tools: [{ type: "web_search" }]`（生 fetch） |

`/v1` を含めるかはプロバイダの流儀次第（既定の DeepSeek は付けない）。**`LLM_BASE_URL` に
末尾スラッシュを付けると Web 検索だけが壊れる**——通常モードは SDK が正規化するが、
あちらは文字列連結なので `//responses` になる。

**接続先・モデル・Web 検索の可否は env で決まり、解決するのは `resolveLlmConfig` 1 箇所**
（既定値もそこが持つ。**値の正はここで、docs の表は写し**）。値は 4 つとも secret として
`cf workers secrets update` で入れる（`cloudflare.config.ts` が名前を宣言する）。**別の
プロバイダに向けるときだけ 3 つを差し替える**——**既定値のままのデプロイは DeepSeek に向く**。
型は `cloudflare.config.ts` から生成されるので secret の値では変わらない
（`.cloudflare/types/index.d.ts` は gitignore 済み）。

| 変数                       | 空 / 未設定のとき                                          |
| -------------------------- | ---------------------------------------------------------- |
| `LLM_API_KEY`              | チャットが 500（`CONFIG_ERROR` / `"LLM_API_KEY not set"`） |
| `LLM_BASE_URL`             | `https://api.deepseek.com`                                 |
| `LLM_MODEL`                | `deepseek-v4-flash`                                        |
| `LLM_WEB_SEARCH_SUPPORTED` | 対応しているものとして扱う（`"false"` / `"0"` だけが否定） |

**Web 検索の可否はプロバイダの性質であって読者の設定ではない。** 読者のトグル
（`useWebSearchAtom`、既定 ON）は localStorage にあるので、プロバイダを替えても消えない。
そのため**サーバが最終決定する**——`routes/pdf.ts` が `readerWantsWebSearch &&
llmConfig.webSearchSupported` を `buildSystemPrompt` より前で解いており、プロンプトの
「document only」指示と実際に叩くエンドポイントが食い違うことはない。
**画面側は `GET /api/config`（`src/server/routes/config.ts`。返す形は
`src/shared/schemas/config.ts` の `webSearchAvailable` 1 つだけ）を見て設定メニューから
トグルごと消す**（`src/front/hooks/useServerConfig.ts` → `SettingsMenu`）。効かないトグルを
見せないためのもので、送信を止めているのはサーバ側。**`ChatArea` / `PdfViewer` は生の atom 値を
送ったままでよい**——決定者を 2 箇所にしないため。**このエンドポイントも `requireSession` の
内側**なので、curl で確かめるならログインの Cookie が要る。

`useServerConfig` は**答えが来るまでとエラー時は「対応あり」を返す**。無いと仮定すると、
メニューを開いた読者の前でトグルが遅れて生えることになる。サーバが強制するので外れても害はない。
SWR なので、**設定を変えたあとの反映は開いているタブをリロードしてから**見る
（`revalidateOnFocus` は切ってある）。

**usage のキャッシュ計上だけはプロバイダで形が違う**。通常モードは DeepSeek 独自の
`prompt_cache_hit_tokens`、Web 検索モードは `input_tokens_details.cached_tokens` を読み、
どちらも `StreamUsage.cachedInputTokens` に正規化する。どちらも optional なので、報告しない
プロバイダでは 0 になるだけで落ちない。行き先は `routes/pdf.ts` の `onDone` が書く D1 の
`chat_messages.cached_input_tokens` で、**画面には出ない**（あとから費用を見るための列）。

出典は system prompt で `## Sources` セクションを書かせ、`parseCitations` が抽出する。
PDF 引用は `fullText` 内の位置からページ番号を割り出してジャンプ可能にしている。

ページ解決は `src/server/services/chatService.ts` の `findPageNumber` が行い、
`src/shared/schemas/book.ts` の `LocatedPage`（`{found: true, pageNumber}` か
`{found: false, miss}`）を返す。**見つからない理由を潰さないこと**——`miss` は
`no-quote`（引用文が空）/ `not-in-book`（本文に無い）/ `single-page-book`（1 ページの本）の
3 つで、読者に伝える内容がそれぞれ違う。とくに `not-in-book` は、**AI が引用を本文どおりに
書かなかった可能性**を読者が知る唯一の手がかりになる。消費者は 2 つ:

- `GET /pdf/:pdfId/locate` がそのまま返し、`useReadingLocation` の `passageMiss`
  （lookup 自体が失敗した `lookup-failed` を加えた 4 値）を経て `AppPage` の
  `PASSAGE_MISS_MESSAGE` が文言にする
- `parseCitations` が `pageMiss` として引用に載せ、`CitationBadge` の `PAGE_MISS_TITLE` が
  title にする。**引用は JSON で保存される**ため、`pageMiss` は discriminated union ではなく
  任意フィールドにしてある（この列が無い既存の行も読めるようにするため）

**チャットに載せる本文は全文ではなく抜粋**。抜粋の形は `DocumentExcerpt` で、本文のほかに
**`ranges: PageRange[]`**（その本文がどのページのものか）と `isPartial` を持つ。ここは
`src/server/services/documentExcerpt.ts` の純関数 2 本が作る。総ページ数の正はどちらも
fullText の `\f` 区切りで、D1 の `page_count` は見ない。

| 会話             | 切り出し                                                                                               |
| ---------------- | ------------------------------------------------------------------------------------------------------ |
| ハイライトの会話 | `selectExcerpt(fullText, 選択ページ, outline)`——章、無ければ ±10 ページの窓（`FALLBACK_WINDOW_PAGES`） |
| 本そのものの会話 | `selectRanges(fullText, 範囲の配列)`——読者が選んだ章のページ範囲を、クランプ・ソート・マージして切る   |

章のページ範囲を解くのは **`chapterSpans(outline, totalPages)` 1 箇所**
（`GET /api/pdf/:pdfId/chapters` がそのまま返し、`selectExcerpt` の `chapterBounds` もその
上の `find`）。読者が選ぶ範囲と抜粋が切られる範囲が食い違わないのはこのため。守るべき
不変条件が 3 つ:

- **抜粋は必ず fullText の逐語的などこか**（ページを `\f` のまま繋ぐ）。ページ範囲
  （pages X-Y of Z）は `--- DOCUMENT START ---` マーカーの**外**にだけ書く——中に何かを
  注入すると、モデルの引用が `findPageNumber` の全文照合で見つからなくなり、出典が全部
  `not-in-book` になる。**複数範囲でも区切りを増やさない**（`\f` のまま繋ぐ）
- **`selectRanges` は接する範囲をマージする**。2 章続けて選べば 1 本の連続した範囲になり、
  継ぎ目自体が消える
- **`parseCitations` / `findPageNumber` / `locate` は従来どおり全文で照合する**。抜粋で
  照合すると、ページ番号が抜粋内の相対位置（章の 2 ページ目 = 本の 6 ページ目）にずれる

飛び飛びの範囲では**継ぎ目をまたぐ引用**が本文に無い文になるが、フラグメント探索が最初の
実在断片のページに着地する（モデルが言い換えた引用と同じ扱い）。プロンプト側で
「part ごとに引用せよ」と指示している（`chatService.test.ts` の 1 本が挙動を固定）。
**どの範囲も本の外なら本全体に落ちる**（保存されたページ数と本文の `\f` が食い違う本で、
読めない 400 を返さないため）。

抜粋が本全体と一致するとき（1 ページの本・`\f` の無い旧データ・窓が覆う小さい本・
「本全体」を選んだとき）はプロンプトは従来の文言そのままで、「抜粋である」とは言わない。
部分のときだけ「shown pages に無いと言い、document 全体に無いとは言わない」旨をモデルに
指示する（`buildSystemPrompt`。`llmService.test.ts` が文言を固定している）。**複数範囲の
ときだけ**、`Instructions:` の直後に「part ごとに引用せよ」の 1 行が増える——この位置は
`MERMAID_RULE` より前で、文言を固定している 2 組の区間の外側。
**ハイライトの無い質問（本そのものへの質問）では `selectedText` が `null`** で、
`--- HIGHLIGHTED PASSAGE ---` のブロックごと出さない（無いハイライトを探させない）。

目次はクライアント（`pdfLoader` → `pdfOutline.ts` の `toStoredOutline`）がアップロード時に
トップレベル章だけを送り、再アップロードで他のメタデータと同様に**上書き**される（目次の
無い抽出は NULL に戻す）。**既存の本（列が NULL）は窓で動くが、リーダーで開けば後追いで
章が入る**——表紙の後追い保存と同じ形で、`usePdfDocument` の `storeOutlineIfMissing` が、
開いているドキュメントから抽出した目次を `PUT /api/pdf/:pdfId/outline` に書く（本が目次を
持つかは `GET /api/pdf/:pdfId` の `hasOutline` が言う。アップロード直後のキャッシュ先充填も
この値を抽出結果から立てるので、足したばかりの本で二重に送らない）。目次の無い PDF は
何も書かず（サーバは空の目次を 400 で拒む）、窓のまま動き続ける。
**章の一覧が要るのは範囲メニューとサーバだけ**で、クライアントは
`src/front/hooks/useChapters.ts` が `GET /api/pdf/:pdfId/chapters` から読む（`chapterSpans`
と同じ目次が正なので、読者が選ぶ範囲と抜粋が食い違わない）。
選択ページは `selections.page_number` 列から読む（ビューアが計測結果ごと送ってきた
`pageNumber` は `positionData` の strip とは別に、この列として保存されている）。抜粋は
(fullText, outline, 選択ページ) または (fullText, 範囲) だけで決まる決定的な値なので、
同じ会話では system prompt のプレフィックスが安定し、DeepSeek の prompt cache は効き続ける
（範囲を変えると前置きが変わるので、そこだけ効かなくなる）。

全文を載せていた頃は 200 ページ級で最初のトークンまで 10 秒前後かかった。抜粋でも最初の
トークンまで数秒待つことはあるので、ストリーミングが壊れているのと区別すること
（`read()` が複数回に分かれるかで判別できる）。

#### ローカルの中継で Claude / Codex に答えさせる

**`vp dev` のときだけ、ログイン済みの Claude Code / Codex を OpenAI 互換のプロバイダとして見せる中継を立てられる**（`dev/localAgent/`）。使い方は `docs/LLM_PROVIDERS.md` の「ローカルでは Claude / Codex に答えさせる」が正。Worker 側は何も変えておらず、`llmService.ts` は中継をふつうのプロバイダとして呼ぶ。中継を Worker の外（Node）に置くのは、両 SDK が CLI をサブプロセスで起動し、workerd ではそれができないため。

| 何を                                           | どこに                                                    |
| ---------------------------------------------- | --------------------------------------------------------- |
| `vp dev` への組み込みと `.dev.vars` の読み取り | `dev/localAgent/vitePlugin.ts`（`vite.config.ts` が読む） |
| `LLM_BASE_URL` のどの形を中継とみなすか        | `relayTarget.ts`                                          |
| OpenAI 互換の 2 つのエンドポイント             | `relay.ts`（受け取る形は `agentRequest.ts`）              |
| SDK の出力の読み替え                           | `claudeAnswerer.ts` / `codexAnswerer.ts`                  |
| Codex の専用ホームと機能の無効化               | `codexHome.ts`                                            |

外してはいけない点:

- **エージェントが答える前に失敗したら 400 で返す。5xx にしない**。OpenAI SDK は 408 / 409 / 429 / 5xx を再試行するので、そのたびにエージェントがもう一度走る
- **途中で失敗したら接続を切る**（書いた分が送り出されるのを待ってから `destroy`）。`llmService.ts` は正常に終わったストリームを完成した回答として保存する。待たずに切るとヘッダより先に切れて、OpenAI SDK が接続の失敗として再試行する
- **Codex は最後の `agent_message` だけを回答にする**。Codex は回答の前に「〜を確認します」を別のメッセージで書く。delta は来ないので、回答は `turn.completed` で一度に送る
- **Claude はテキストのブロックの切れ目に空行を挟む**。Claude は検索の前にも文を書き、それは別のブロックで届く。挟まないと、前置きと検索後の文が 1 文に繋がる
- **Codex の system prompt は `--config` ではなく入力（stdin）に入れる**。SDK は config を CLI の引数で渡すので、本の抜粋が収まらない
- **Codex の `features.code_mode_host` は切らない**。Web 検索がこれを通る
- **無効にする MCP サーバは、同じ上書きを付けた `codex mcp list --json` が `enabled` と返したものだけ**。プラグインが持ち込む名前を `mcp_servers.<名前>.enabled=false` にすると、設定の読み込みが `invalid transport` で落ちる
- **動いている中継は `globalThis` に 1 つだけ持ち、新しい中継を立てる前に止める**。Vite は再起動のとき新しいサーバを作ってから古いサーバを閉じるので、古いサーバの close に任せると、新しい中継が listen する時点でポートがまだ埋まっている
- **`127.0.0.1` だけを中継の対象にする**。中継はそこでしか listen せず、`localhost` は `::1` に先に解決されうる
- E2E（`E2E_PERSIST_PATH` があるとき）では立てない
- **中継が立たなくても `vp dev` は止めない**。ポートが埋まっているときも、Codex の準備に失敗したときも、警告を出して中継なしで起動する

テストは vitest の `node` project で `dev/localAgent/*.test.ts` を走らせる（下記「テスト」）。**中継の契約は、本物の `streamChatCompletion` / `streamResponseWithWebSearch` を中継に当てて確かめる**（`relay.test.ts`）。SDK の部分は偽の SDK を渡して読み替えを確かめる。`vitePlugin.ts` と `codexHome.ts` には自動テストが無いので、触ったら手で見る。`.dev.vars` を中継に向けて `vp dev` し、本の会話を Web 検索のオンとオフで 1 問ずつ送る。

### 状態管理とルーティング

**画面に出しっぱなしにするサーバのデータは SWR、クライアントだけの状態は Jotai の atom**
（`src/front/atoms/`）。両方に同じものを載せないこと。

- `/` … 本棚（`ShelfPage`）。一覧は `useSWR("/api/pdfs")`
- `/books/:pdfId` … リーダー（`AppPage`）。本は `useBook(pdfId)` で読むので
  リロード・直リンクでも開ける。読んだ本は `PdfViewer` / `ChatArea` へ **props で**
  渡す（atom に写さない。読み手はこの 2 つだけなので prop drilling にならない）
- どちらのルートにも `errorElement` が付く（上記「失敗の運び方（neverthrow）」）

#### 本を足す口は本棚のグリッドにある

**追加はグリッド末尾のタイル（`ShelfPage.tsx` の `AddBookTile`）と本棚（`<main>`）への
ドロップの 2 つで、ヘッダーにボタンは無い**。本を足すことは本を並べることなので、本の隣に
置く。どちらの口も `ShelfPage` の `handleFile` に着地し、そこから `useOpenPdfBook`
（`src/front/hooks/useOpenPdfBook.ts`。抽出 → `POST /api/pdf/open` → キャッシュ先充填を
1 つの `ResultAsync` で運ぶ。先充填の中身と注意は下記「状態管理とルーティング」の SWR の
箇条）を通って `/books/:pdfId` へ出る。

- **ファイルを選ぶ口は隠した `<input type="file">` ただ 1 つ**。E2E は 3 spec とも
  `page.setInputFiles('input[type="file"]')` でこれを掴んでいるので、2 つ目を足すか
  別の方式（File System Access API 等）に替えると `openTestBook` ごと落ちる
- **タイルのアクセシブルネームは「PDFを追加」ちょうど**。「＋」は `aria-hidden` の
  `span`。Testing Library の `getByRole` は name を完全一致で見るので、ここに文字を
  足すと `ShelfPage.test.tsx` が落ちる。**Playwright の name は既定で部分一致**なので、
  E2E（`chatbook.spec.ts` の `app loads and shows the shelf` と `mobile.spec.ts` の
  `keeps the shelf shut until the password is typed`。2 つを一緒に拾う grep 文字列は
  無い）が落ちるのは「PDFを追加」が名前から消えたときだけ——jsdom の側が唯一の見張り
- **グリッドは一覧の結果によらず無条件に描く**（読み込み中も、読めなかったときも。
  `{(books ?? []).map(...)}`）。本を足すことは一覧を通らないので、エラーを返した本棚から
  入口を消さない。空状態の案内文はタイルだけのグリッドの上に併置する
- **ドロップの受け口は `<main>` 全体**（`<header>` は外なので、そこへ落とすとブラウザが
  ファイルを開く）。`dragenter` / `dragleave` は本のカードを通り過ぎるたびに飛んでくるので、
  深さのカウンタ（`dragDepth`）で数える——boolean だとグリッドの真ん中で合図が消える。
  **ドラッグ中に出す枠は `pointer-events-none`**（カーソルの下に現れると、それ自体が
  「離れた」ことになってカウンタが乱れる）
- **判定する主体は 2 つある**。ドラッグ中の合図は `carriesFiles`
  （`dataTransfer.types.includes("Files")`）が、落とされた中身は `pickDroppedPdf` が
  決める。**`dragover` の `preventDefault` は `carriesFiles` のときだけ**——無いと
  ブラウザがファイルを開いて本棚から出ていく
- **落とされたものの判定は `src/front/lib/droppedPdf.ts` の `pickDroppedPdf`**（純関数。
  拒否の文言もここが持ち、`droppedPdf.test.ts` が完全一致で照合する）。返すのは
  `pdf` / `refused` / `none` の 3 つで、**`none`（ファイルを運んでいないドラッグ。
  文字列の選択など）と `refused` は別物**——前者は読者の間違いではないので何も言わない。
  PDF かどうかは MIME 型で見て、型が空で届くファイルマネージャに備えて拡張子も見る。
  1 冊だけ受け付けるのは、本棚が受け取った本へ出ていくため
- **処理中は全画面の覆いを出し、どこまで進んだかを言う**（`role="status"`）。
  `importing`（`ShelfPage` の state。タイルの `disabled`・ドラッグとドロップの無視・
  この覆いの 3 つが読む）は `reading` / `uploading` + 割合 / `storing` の 3 状態で、
  文言は `importWording` が作る——「PDFを読み取り中...」「アップロード中 45%」「保存中...」。
  **`uploading` → `storing` は割合が 1 に達したことから `ShelfPage` が自分で決める**
  （送り終えたことを報せる合図は無い）。**ブラウザが本体の大きさを言わないときは割合が
  出ない**ので、その環境では覆いが直前の文言のまま送信が終わるのを待つ。
  **割合だけでは足りない**: 読み取りは何も送る前、`storing` は全部送り終えたあとの
  サーバの書き込みで、そこを 0% と 100% のまま見せると止まって見える。22MB の本は
  スマホからの送信だけで実測 76 秒かかるので、動いていることが分かる数字が要る
  （送信の割合を報せられるのは `XMLHttpRequest` だけ。下記「アップロードだけ
  `postWithProgress`」）。**成功したときに `importing` を戻さない**——遷移でこのページ
  ごと消え、ビューアの「PDFを読み込み中...」が続きを引き取る。戻すと本を開いている
  途中に本棚が 1 レンダー見える
- 失敗（読めない PDF・サーバの拒否・ドロップの拒否）は既存の `actionError` に合流し、
  本棚上部の赤帯に出る（上記「失敗の運び方（neverthrow）」の表）
- **幅では分けない**（グリッドの列数だけ `sm:` / `lg:` で刻む）。指の端末にドロップは
  無いので、そこではタイルが唯一の口になる

守っているテストは次のとおり:

| 何を                                             | どのテスト                                                                                   |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| 落とされたものの判定と拒否の文言                 | `src/front/lib/droppedPdf.test.ts`                                                           |
| キャッシュ先充填と拒否の運び方                   | `src/front/hooks/useOpenPdfBook.test.tsx`                                                    |
| 進捗・拒否・切断の運び方（XHR 側）               | `src/front/lib/fetcher.test.ts`                                                              |
| タイルの位置・枠の出入り・処理中の覆い・拒否表示 | `src/front/pages/ShelfPage.test.tsx`                                                         |
| 実際に本が開くこと                               | `e2e/chatbook.spec.ts`「adding a PDF from the shelf opens the reader and renders its pages」 |

**E2E にドロップのテストは無い**（Playwright からファイルのドラッグを合成できない）。
ドロップの経路を守っているのは jsdom だけ。

#### 狭い画面のリーダーは 1 カラム

リーダーは幅で 2 つの姿を持つ。**境界の数値を持つのは `src/front/lib/viewport.ts` だけ**
（`NARROW_MAX_WIDTH = 767`px と、そこから作る `NARROW_QUERY`。Tailwind の `md` の 1px 下）。
`useIsNarrow`（上記「`useEffect` の扱い」）も `outlineOpenAtom` もここを読む。
**同名の `src/test/viewport.ts` は別物**で、そちらは jsdom 用の `matchMedia` スタブ
（下記「jsdom に無いものは `src/test/setup.ts` が埋める」）。

**要素の親子関係が変わる分岐は `useIsNarrow` の JS で行う**（パネルがオーバーレイになる、
ページ操作の行が別の場所へ移る、など）。CSS では親子関係を書けないため。**見た目だけが変わる
ところは `md:` 接頭辞でよい**——本棚（`ShelfPage.tsx` の削除ボタン）と、リーダーのヘッダ
（`AppPage.tsx` の `md:block` / `md:ml-4` / `md:flex-none md:max-w-xs`。狭い画面で「本棚」への
リンクが折り返さないようにするためのもの）がそれ。本棚のグリッドの列数は `md:` ではなく
`sm:` / `lg:` で刻む。

**分岐の軸は 3 つあり、問いで選ぶ。**「何が置けるか」なら幅（`useIsNarrow` か `md:`）、
「誰のための飾りか」なら端末の能力（CSS の hover メディアクエリ。下記の入力の表）、
「どう触れたか」なら入力イベント自身（`pointerType` など。同じ表）。**親指のためのコントロールを
足すときに幅で消してはいけない**——タブレットは広い画面に入るので `md:hidden` はそこから消す。
消したい相手が「hover できる読者」なら hover で問う。

| 広い画面（768px 以上）                                        | 狭い画面（767px 以下）                                                                              |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| 目次は横に並ぶ（`PdfOutline` の `w-60`）                      | 左からのドロワー + 背後を覆う暗幕（タップで閉じる）。目次から飛んだときも閉じる                     |
| PDF + チャットの 2 ペイン                                     | PDF 全幅の 1 カラム                                                                                 |
| チャットは右のパネル（`chatPanelOpenAtom`）                   | 下から出るシート `ChatSheet`（`src/front/components/ChatArea/ChatSheet.tsx`）                       |
| 目次とチャットの開閉はヘッダーの 2 つ                         | `PageToolbar` の両端（目次 / チャット）                                                             |
| ページ送りは hover できない端末だけページの下（スクロール内） | `PageToolbar`（`components/PdfViewer/PageToolbar.tsx`。描くのは `AppPage`）。hover は問わず必ず出る |
| マウスで選んだら浮遊ポップオーバー                            | 下端の `SelectionActionBar` →「AIに質問」で `SelectionPopover`（`floating={false}`）                |
| ペイン境界のドラッグハンドルで幅を変える                      | ハンドルは出さない（分ける相手がいない）                                                            |
| チャットを最大化するトグル（パネルが開いている間だけ）        | トグルは出さない。シートの「チャットを広げる」が受け持つ                                            |

**この表は「何が画面に出るか」だけを決める**（ページ送りの行だけは、広い画面側が幅と端末の
能力の両方で決まる。下記「ページ送りの行を出すかどうかは…」の段落）。
**「どう触れるか」は幅で分けない**——タブレットは
幅が広く指しかないので、幅で分けると全部マウス向けの経路に落ち、本文を選ぶことすらできなく
なる。ノート PC の画面に触ることもタブレットにマウスを挿すこともあるので、端末単位の判定も
同じく取りこぼす。**入力の分岐はイベント自身で行う**（`touchstart` はマウスでは発火しない、
`PointerEvent.pointerType` は 1 件ごとに `"mouse"` / `"touch"` / `"pen"` を報せる）。
ジェスチャの配線は `useIsNarrow` を読まない。

| 入力                           | どう分けるか                                                                                                                                                          |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ピンチ・スワイプ               | `touchstart` / `gesturestart` の購読だけ。指のときしか発火しない                                                                                                      |
| 左右タップでのページ送り       | 分けない（マウスのクリックでも送る）                                                                                                                                  |
| 中央のダブルタップでの拡大     | `pointerType !== "mouse"` のときだけ（マウスには Ctrl+ホイールがある）                                                                                                |
| 選択の確定                     | 分けない。常に `useSettledSelection`（`src/front/hooks/useSettledSelection.ts`。`selectionchange` が止まり、**かつ**ポインタが離れてから `SELECTION_SETTLE_MS` 待つ） |
| 選択したあとに何を出すか       | 指なら `SelectionActionBar`、マウスなら入力欄（狭い画面はマウスでもバー。320px の入力欄が収まらないため）                                                             |
| ペイン境界のハンドル           | 分けない。pointer イベント + `setPointerCapture` で、マウス・指・ペンの 3 種が同じ 1 本のコードを通る                                                                 |
| hover の有無で出し入れするもの | CSS の hover メディアクエリだけ。`src/` に 2 箇所——本棚の削除ボタン（`[@media(hover:none)]:opacity-100`）と広い画面のページ送り（`[@media(hover:hover)]:hidden`）     |

最後の行だけは入力ではなく端末の能力の話で、**JS の分岐ではなく CSS で問う**——見た目の出し入れ
しか変わらず、能力そのものを尋ねる語彙は CSS 側にしかないため。

**何で選んだかは `useSettledSelection` が確定の合図と一緒に渡す**（`pointerdown` の
`pointerType`。一度も来なければ `null`——沈黙をマウスと決めつけると iOS がマウス扱いになる）。
`PdfViewer` はそれを `chosenByFinger` に控え、`offerFirst`（＝ `isNarrow || chosenByFinger`）で
振り分ける。**押し下げの時点で控えるのが要**——長押しを platform が自分の選択に取り上げると
`pointercancel` で終わり、そのあとハンドルを動かしても pointer イベントは来ない。
**指に入力欄を先に出してはいけない**のは、開いた瞬間にフォーカスを取って選択を畳み、読者が
広げようとしていたハンドルごと消してしまうため。バーはフォーカスを取らないので、出たあとも
範囲を広げ続けられ、バーが見せる引用がそれに追従する。

**ページ送りの行を出すかどうかは、広い画面だけが端末の能力で決める。**形はどちらも同じ
`PageStepper`（前 / 現在地 / 次。`components/PdfViewer/PageStepper.tsx`）で、置き場所と判定が
違う。狭い画面は幅だけで決まり、`PageToolbar` が窓の下端に必ず出す。広い画面は `PdfViewer` が
ページの下（スクロール内）に置くが、**hover できる端末には出さない**（ラッパーの
`[@media(hover:hover)]:hidden`）——ページを送るのは端のクリックとキーボード（方向キーの
`←` / `→` はモードを問わず、vim モードなら `h` / `l`、emacs モードなら `C-f` / `C-b`）で足り、
1 ページずつ送って読む本で今が何ページ目かを
知っても使いようがない。**今どこを読んでいるかは消えていない**——目次は現在のページを含む項目を
強調し（`PdfOutline` の `findActiveEntry` が選び、`aria-current="location"` で示す。見出しの文字列ではなく
エントリそのもので照合するので、章ごとに「はじめに」が並ぶ本でも点くのは 1 つ）、`?page=` はアドレスに残る。出ているときの表示は
出ている枚数に従い、見開きなら `11-12 / 12`、1 ページなら `12 / 12`（`step` prop。既定は 1 で、
狭い画面の `PageToolbar` は渡さない）。

**広い画面を幅ではなく端末の能力で分ける**のは、タブレットがそこに入るため（1024px は
`NARROW_MAX_WIDTH` の上）で、幅で消すとタブレットからページ送りが消える。この分け方の帰結は
2 つある——**hover を報せる端末はすべて出ない側に落ちる**（画面に触れるノート PC も、マウスを
挿したタブレットも。ポインタとキーボードがある前提で受け入れる）。そして**マウスの PC でも窓を
767px 以下に縮めればページ送りは出る**（あちらは電話のレイアウトそのもので、幅で選ぶ。1 カラムに
代わりの行は無い）。

**開閉のトグル（目次とチャット）はヘッダーに 2 つ並べる**（`AppPage`）——目次を畳むのと
チャットを畳むのは同じ種類の操作で、パネルの中に置くと戻る道を一緒に畳んでしまう。狭い画面に
この 2 つは出さず、`PageToolbar` の両端が兼ねる。**広い画面の開閉は本ごとにサーバへ残る**ので、
畳んだ本は次に開いても畳まれたまま（狭い画面は保存も復元もしない。下記「読んでいた場所は本と
一緒に運ぶ」）。

**回答だけを読みたいときはチャットを最大化する**（`chatMaximizedAtom`。
`src/front/atoms/chatAtom.ts`。書き手は最大化のトグルとチャットの開閉トグル、**読み手は
`AppPage` だけ**——PDF ペイン・ハンドル・チャットのペインの 3 箇所と、トグル自身のラベル）。
**これは広い画面だけの話**で、狭い画面で同じことをするのはシートを全高まで引き上げること
（下記「`chatSheetAtom`…」。あちらは別の atom で、ページを隠しもしない）。**幅で分けてよい**
のは、畳む相手の第 2 ペインが広い画面にしか無いから——上の 3 つの軸でいう「何が置けるか」に
当たる。

開閉の 2 つに並ぶトグル（「チャットを最大化」/「最大化を解除」）で、PDF ペインとハンドルを
inline の `visibility: hidden` にし、チャットのペインを `absolute inset-0` でその上に重ねる
（乗る土台は `main` の `relative`。シートと同じもの）。**ペインを外さず、幅も 0 にしない**
——外すと `useKeyboardShortcuts`（購読しているのは `PdfViewer` の中）ごと消え、幅 0 は
`PdfPage` を unmount するので戻ったときにページを描き直す。**チャットをフローの外へ出すから
左ペインの幅が動かず**、寸法が変わらなければ `PdfViewer` の ResizeObserver は何も聞かない。
`visibility` を選ぶ 3 つ目の理由は**アクセシビリティツリーからも外れること**で、覆うだけの
実装（z-index）に替えると、隠れたページに Tab で入れてしまう。代償は**見えないままでも
`←` / `→` がページを送ること**（入力欄にフォーカスが無いとき）で、キーボードが生きている
ことの裏面として受け入れている。**チャットのペインは同じ要素のまま**にする（2 つに分けると
`ChatArea` が作り直され、開いている会話・検索語・打ちかけの質問が消える）。

**最大化はどこにも保存しない**——1 つの回答を読み通すためのもので、本の畳み方ではない。
リロードでも別の本でも最大化は付いてこない（store は本ごとに作り直される。下記「状態管理と
ルーティング」の「リーダーの state は本ごとに作り直す」）。**開閉はその本の保存値どおり**
なので、次の本が 2 ペインで開くとは限らない。そして**チャットの開閉トグルはどちら向きでも
最大化を解除する**——あれはページを出せという指示なので、残すと「チャットを表示」が読者の
出したページをまた隠すことになる。トグル自体もパネルが開いている間だけ出す。

守っているのは jsdom の `AppPage.test.tsx` 4 本（「puts the page out of sight…」
「takes the maximize toggle away with the chat…」、本を替えても付いてこないことを見る
「opens the next book on its page…」、狭い画面に出ないことを見る「offers no maximize
toggle…」）と、desktop の `e2e/chatbook.spec.ts`「gives the chat the window on the maximize
toggle…」。**E2E が見るのは、解除したページが同じ幅で描かれていること**（完全一致）で、
描き直しそのものは見ていない——同じ幅で描き直されれば素通りする。

**ページの大きさはペインが決める**（`src/front/lib/pageScale.ts` の `fitPageScale` が
`min(幅で合わせる倍率, 高さで合わせる倍率)`、読者の倍率はその上に乗る）。**ページ全体が必ず
見えることが約束**で、幅を優先すると足が画面の外に出るため崩してはいけない
（`e2e/chatbook.spec.ts` の「the whole page is visible…」と「dragging the splitter…」が守る）。

#### 幅が余ったら 2 ページ並べる

ペインに 2 ページ分の幅があれば見開きで出す。**判定はペインの実測と読者の倍率だけで、パネルの
開閉は見ない**（`src/front/lib/spread.ts` の `fitsTwoPages`。ペインの内寸は `PdfViewer` の
ResizeObserver がすでに測っていて、目次・チャットの開閉にもスプリッターにも追従する）。
横長のモニタなら目次を出したままでも 2 ページになり、電話ではどれだけ畳んでも 1 ページのまま
——「何が置けるか」は幅の話なので、上記の分岐の軸のうち幅で決まる側に入る。ただし
`useIsNarrow` の 767px ではなく**ページが 2 枚入るかという実測**で分ける。

**条件は「1 ページのときの表示サイズのまま 2 枚並ぶこと」**（`fitPageScale` で合わせたページ幅
× 読者の倍率を実効幅と呼ぶと、実効幅 × 2 + `SPREAD_GAP_PX` = 8px ≤ ペイン幅）。2 枚目は
1 枚目を縮めてまで出す価値がないので、少し足りないときは 1 ページのままにする。**判定が引くこの
8px と、実際に描かれる隙間（`PdfViewer.tsx` の flex の `gap-2`）は別物**——一致を確かめている
ものは無いので片方だけ動かさないこと。隙間が要るのは、ページごとの `shadow-lg` が接合部で
溶け合って 1 枚の紙に見えてしまうため。

**倍率が条件に入るのは、それが読者の描いているページの大きさそのものだから**。縮めれば入らな
かったペインに 2 枚目が入り、拡げればその場所を返す（拡大した 1 枚が読者の見たいものなので、
両方を縮め直すのではなく 2 枚目が退く）。**電話が見開きにならないことはこれで変わらない**——
ページの縦横比より細いペインは幅で律速されるので、条件は `MIN_ZOOM`（`src/front/lib/pageScale.ts`
が持つ 0.5 倍）より小さい倍率を要求することになり、どれだけ縮めても成立しない。

**ページのフィット先はペイン全幅**（`PdfPage` の `containerWidth`。見開きでも半分にしない）。
上の条件から、現在ページは自分の半分に必ず収まる。**半分に合わせ直すのが目に見えて壊すのは、
倍率を下げて成立した見開きだけ**——倍率 1 の見開きは条件（実効幅 2 枚 + 8px ≤ ペイン幅）から
半分幅 ≥ ページ幅が従い、必ず高さ律速なので半分に合わせても同じ大きさに描かれる。縮めて
成立した見開きでは半分が幅律速に変わり、両方が読者の倍率より小さくなる。**これを守っているのは
E2E の 1 つのアサーションだけ**——縮小側のテストが「左ページ幅 ÷ 縮小前のフィット幅」を見て、
1 回のピンチインが着く `MIN_ZOOM` どおり 0.5 になることを確かめる。半分に合わせると
1280×720（両パネルを開いた状態）でこの比が 0.28 に落ちる。

**その代わり、相方は半分に収まる保証を持たない**。判定は現在ページの寸法しか見ないので、
縦横比の違うページ——横長の図版ページ——が相方に来ると、そちらは自分の寸法でペイン全幅に
フィットして半分を超え、ペインからはみ出す。**半ペインに合わせていた頃は起こらなかった退行**で、
寸法の揃った本（E2E の fixture は全ページ A4 なので検出しない）では上位の「ページ全体が必ず
見える」約束は破れないが、混在する本でだけ破れうる。フィット先を全幅にした代償としてそこは
許容している。

**倍率は本ごとに localStorage に残る**（`zoomAtomFor(pdfId)` = `chatbook:zoom:<pdfId>`。下記
「状態管理とルーティング」）ので、縮めたまま閉じた本は次に開いても見開きで始まる。**電話が
見開きにならない保証は、倍率の書き手が全員 `MIN_ZOOM` で丸めることに乗っている**——ホイールの
`nextZoom`、指と Safari の `pinchZoom`、ダブルタップのリテラル、そして localStorage を読み戻す
`settingsAtom.ts` の validator の 4 つ。倍率の書き手を足すときはここを通すこと。

**現在ページが常に左**（`visiblePages`）。引用リンクやハイライトで p.7 へ飛べば [7|8] になり、
名指されたページが必ず左に来る。最終ページに相方が無ければ 1 枚だけ描く。

**ページ送りは出ている枚数だけ動く**（`turnTo`。端のクリック・スワイプ・`←` / `→`・`h` / `l`・
`PageStepper` が全部ここを通る唯一の算術）。**送り先が本の終わりを越えるなら動かない**——
12 ページの本の [11|12] からの送りは 13 ページ目を指すので、そこが本の終わり。**ただし余った
1 ページは「終わり」ではない**——[10|11]（リンクや目次で飛ぶと起こる）からの送りは 12 ページ目に
着き、読者がまだ見ていないその 1 枚を単独で出す。ここを見開き単位で止めると、最後の 1 ページが
どの操作からも届かなくなる。`G`（最終ページ）は最後の見開きの左（`lastSpreadStart`）へ着地する。

**判定に要るページの素の寸法は `usePageBaseSize` が取る**（`getViewport({scale: 1})`）。
描かれた大きさから逆算できないのは、描かれた大きさこそがこの判定の結果だから。

**判定の算術そのものは `src/front/lib/spread.test.ts` が持つ**（ペインの寸法 × 倍率の組み合わせ）。
**電話が `MIN_ZOOM` まで縮めても見開きにならないことを守っているのはここだけ**——E2E は 7 本とも
desktop なので、あの主張を通る実行が無い。

画面に出る結果は desktop の E2E 7 本が守る（`e2e/chatbook.spec.ts` の
「puts a second page up once the pane has room…」「puts a second page up once the reader
shrinks…」「takes the second page back when the reader zooms in…」
「turns both pages of a spread…」「marks a passage taken from the right page…」
「keeps a drag made right to left…」「keeps a drag that runs on to the next page…」）。
7 本に共通の grep 文字列は無いので、見開きに触ったら `--project=desktop` を全件走らせる。
`PageStepper` の見開き表示と送り先は jsdom（`PageStepper.test.tsx`）が持つ——広い画面のあの行は
hover できない端末にしか出ないので、desktop の E2E からは触れない。
**desktop が見開きになるのは、チャットを畳んだときと読者がページを縮めたとき**なので、
`canvas.block` を数える・測るヘルパー（`settledCanvasWidth` / `drawnPageAndPane`、2 枚まとめて
ペインと突き合わせる `pagesAgainstPane` ほか）は `.first()` で左ページを見る。

**ペインの余白は上下だけ**（`PdfViewer.tsx` の `py-4`。左右は 0）。ページは横より縦が長いので、
その比より細いペイン——目次とチャットを開いた MacBook 14 がそれ——では幅が先に尽きて高さが余り、
**左右に置いた余白はそのぶんページの高さを削る**。読むことはページ単位のスクロールなので、
余った高さは読者が取り戻せない。実測では 1512×982 でページが 613×870 → 636×902 になり、
ページ下の空きが 48px → 16px（上下の余白）に減った。高さが先に尽きる幅（1280×720 /
1920×1080 / 2560×1440 で計測）では元から余りが無いので変わらない。
`e2e/chatbook.spec.ts` の「spends the pane's height on the page…」がこの幅を名指して守る。
**ページ下の `mb-4`（`PdfPage.tsx`）は残す**——ページの大きさには効かず（倍率はペインの箱から
決まる）、ページが収まっているときにペインが持つ唯一のスクロール余地なので、消すと `j` / `k` が
何も動かせなくなる。

ページ送りとズームの判定のうち、**帯・スワイプ・倍率の純粋な計算は
`src/front/lib/touchNavigation.ts`**（`resolveTapZone` / `resolveSwipe` / `pinchZoom`）が持つ。
**閾値は `PdfViewer.tsx` 側**にあり（`TAP_SLOP_PX` = 12px / `TAP_MAX_MS` = 500ms /
`DOUBLE_TAP_MS` = 320ms / `DOUBLE_TAP_ZOOM` = 2 倍 / `ENLARGED_ABOVE` = 1.05 倍）、
`PdfViewer` が両者を配線する。

**送ってよいかは `pointerdown` の時点で決める**（押した瞬間に `turnable()` を控える。
`turnable()` は「ポップオーバーが出ていない」かつ「選択が畳まれている」を見る）。
ポップオーバーを閉じるのはその外側を押すことで、閉じる処理は `mousedown` で先に走る。
`pointerup` で見ると何も出ていないように見え、読者が戻ろうとしただけのページが送られる。
**2 回目以降のクリック（`event.detail > 1`）も送らない**——単語をダブルクリックで選ぶ操作の
1 打目にあたるため。**拡大中（`ENLARGED_ABOVE` 超）はタップもスワイプも送らない**——
そのときの端は、ページを離れる操作ではなくページの中を動く操作。

広い画面にだけ出る**ペイン境界のハンドルは、当たり判定 44px・見た目の線は細いまま**
（`AppPage.tsx`。中の `span` が線）。`touch-action: none` が要る——無いと指のドラッグが最初の
move より前にスクロールへ吸われる。**44 は `HANDLE_WIDTH` 1 箇所だけが持つ**（`AppPage.tsx`。
親指が届く最小の寸法から採った値）。ハンドル自身の幅と、両ペインが `calc(…% - HANDLE_WIDTH / 2)`
で譲る量の両方がここを読む。譲らないと 3 つの合計がウィンドウを超え、flex が誰も勘定して
いない量だけペインを縮める。

**`chatSheetAtom`（`src/front/atoms/chatAtom.ts`。`closed` / `half`＝ペインの 46% /
`full`＝ペインいっぱい。どちらも `main` の中の `absolute` なので、基準は画面ではなくペイン）
はどこにも保存しない。** `chatPanelOpenAtom` は「広い画面でパネルを畳んだか」で、本と一緒に
サーバへ運ぶ（下記「読んでいた場所は本と一緒に運ぶ」）。シートは毎回 `closed` から始まる
——電話には畳んで残す第 2 のペインが無く、half と full は場所ではなくジェスチャだから。
**full がペインいっぱいなのは、広い画面の最大化にあたるのがこれだから**——上に残した数十 px
のページは読めるものではなく、そのぶん回答の行数が減る。**ただし作りは別物**で、
`chatMaximizedAtom` を使わず、ページを隠しもしない（シートが覆うだけ）。ペインはツールバーの
上で終わるので、全高でもページ送りとシートを縮める操作は残る（`e2e/mobile.spec.ts` の
「gives the answer the whole pane once the sheet is drawn all the way up」が両方を見る）。

**シートを開く口は 4 つ**——`PageToolbar` のチャットボタン、`AppPage` の `openChat`
（ページ上のハイライトのタップ・一覧・URL の `?selection=` 復元がすべてここを通る。
つまり `?selection=` 付きのリンクは狭い画面でもシートを `half` で開く）、**本について質問する**
（`openBookChat`。入口がシートの中にあるので、押した時点で既に開いている——シートを上げる
のは復元経路だけ）、そして**新しい質問の保存が成功したとき**（`useAskAboutSelection`）。
half と full の切り替えと閉じるのは `ChatSheet` 自身の `onChange`、読み手は `AppPage` だけ。

**狭い画面でも本そのものの会話を持つ**——`bookChatOpenAtom` はここでも保存・復元され
（`useReadingStateSync` が送る `place` に載る）、復元はページを変えずにシートを `half` まで
上げる。広い画面との違いは置き場所だけ（あちらはペイン、こちらはシート）。範囲メニューは
**シート半分でも最後の章まで届く**ことを `e2e/mobile.spec.ts` の
「asks the book itself from the sheet…」がシートの箱と突き合わせて見ている。

**質問することはチャットを開くことでもある。**質問を保存できたら、狭い画面ではシートを
`closed → half`（既に上がっているシートは動かさない。`openChat` と同じ意味論）、広い画面では
畳まれた `chatPanelOpenAtom` を開く（`useAskAboutSelection` が `useIsNarrow` で振り分ける）。
ここを開かないと、回答が畳まれた入れ物へ流れ込んで読者から見えない——狭い画面はシートの
既定が `closed` なので必ず起きる。保存に失敗したときは開かない（見せる回答が無く、
ポップオーバーがその場で理由を出す）。`openChat` は再利用しない——あちらは履歴を取得して
`chatMessagesAtom` を上書きするので、始まったばかりのストリームと衝突する。

シートの作りで外してはいけない点が 3 つある。**開閉は `translateY` ではなく高さ**で行う
（`ChatSheet.tsx`。押し下げる方式だと half のとき入力欄が画面外に出る）。**シートは `main` の
中に置き、ツールバーの上で止める**（`AppPage.tsx`。読み進めることが本と回答を同時に出す
理由なので、開いていてもページ送りが残る。`PageToolbar` は `position: fixed` ではなく
`h-dvh` の flex 列で `main` の下に並ぶ兄弟）。**リーダーのシェルは `overflow-clip`**
（`AppPage.tsx`。画面外へ逃がしたシートがスクロール領域を作り、入力欄のフォーカスで
リーダーごとずれる）。

**両方の atom は閉で始まる**（`outlineOpenAtom` は `src/front/atoms/pdfAtom.ts`、
`chatPanelOpenAtom` は `src/front/atoms/chatAtom.ts`。どちらも `atom<boolean>(false)`）。
**開くのは本が届いたときだけ**で、`useReadingLocation` が保存値を——本が何も言っていなければ
広い画面の既定である「開」を——当てる（下記「読んでいた場所は本と一緒に運ぶ」）。

**開で始めてはいけない**。リーダーの画面は本より先に描かれるので、開いた状態で始めると
パネルが取得のあいだ出てしまい、読者の目の前で引っ込む。**畳んで閉じた本ほど目立つ**——
前回畳んだ選択が毎回一瞬だけ取り消されて見える。逆向き（閉→開）のちらつきは残るが、
出るのは本が何も言っていないときだけで、増える方向なので読者の選択を否定しない。

**幅は初期値に関与しない**。広い画面かどうかは復元する側（`useReadingLocation`）が本の到着時に
1 度だけ見て、狭い画面ではどちらも当てない。あちらの目次はページを覆うドロワー、チャットは
`ChatSheet` と `chatSheetAtom` という別物なので、閉のままでよい。

目次の書き手は `PageToolbar` の目次ボタン・キーボードショートカット・暗幕のタップ・
目次から飛んだとき（狭い画面のみ）・広い画面のトグル・上記の復元。

見た目の原型は `docs/mockups/mobile.html`（依存ゼロの単一 HTML）。**正は実装**で、
モックは操作感を詰めるために作った参考物。テストの書き方は下記「jsdom に無いものは
`src/test/setup.ts` が埋める」の `setViewportWidth` を使う。

#### ハイライト一覧の検索はサーバ、削除はパネルが持つ

一覧（`src/front/components/ChatArea/HighlightListPanel.tsx`）は**データ源を読まない
props のコンポーネントのまま**で、自分で持っているのは削除ダイアログの開閉と直近の削除失敗
（`actionError`）だけ。**検索欄はパネルが描くが、値も結果も持たない**——入力と SWR は
`src/front/hooks/useHighlightSearch.ts` にあり、`ChatArea` がそれを呼んで
`query` / `onQueryChange` / `onSearch` / `searched` / `searchError` と、絞り込み済みの
`highlights` / 本の総数 `total` を props で渡す。

**一覧は本そのものへの質問の入口でもある**（`onOpenBookChat`）。「本について質問する」を
**2 つの面の両方に置く**——ハイライトが 1 つも無い案内の中と、一覧のヘッダー直下。片方だけに
すると、ハイライトを 1 つ書いた読者から入口が消える。押すと `AppPage` の `openBookChat` が
本の会話を開く（一覧の行と違って、押した時点でページを動かさない）。返るのは「← 一覧に戻る」。

**範囲は質問ごとに選ぶ**（`src/front/components/ChatArea/ChatScopeMenu.tsx`）。会話の
ヘッダー右端のチップで、押すと「本全体」＋章のチェックボックスが出る。状態は
`chatScopeAtom`（`ScopeChapter[]`、空 = 本全体）で、本ごとのストアに載る。

- 章の一覧は `GET /api/pdf/:pdfId/chapters`（`useChapters`）から。**クライアントで目次を
  解き直さない**——範囲を解くのはサーバの `chapterSpans` 1 箇所
- **最後の 1 つを外すと本全体に戻る**。「何も選んでいない」を送信できない状態にしないため
- **「本全体」を選ぶとメニューが閉じる**。章は続けて選べるよう開いたまま（1 つ選ぶたびに
  閉じると複数選択ができない）
- **チップは 1 行に収める**。狭い画面のシートはヘッダー 1 行なので、`scopeLabel` は 2 つ目
  以降を「ほか N 件」と数える。メニューは `max-h-60 overflow-y-auto` で、シート半分でも
  スクロールして届く（**短い画面では下が見切れる**——横向きの電話など。シートを広げれば
  収まる）
- 目次の無い本は「この本には目次がありません」＋本全体のみ

**検索の受け口は `GET /api/pdf/:pdfId/search?q=`**（`src/server/routes/pdf.ts` →
`pdfService.ts` の `searchSelections`）。**サーバで検索するのは、チャットが本の
レスポンスに載っていないから**——一覧は `GET /api/pdf/:pdfId` の `selections[]` から
描かれるので、会話の中身はクライアントに無い。本の存在を確かめたあと、**手書き SQL を 1 本**
で `selections.selected_text` と `chat_messages.content` の両方を見る（`EXISTS`。2 つの
検索に分けて後で混ぜると、片方だけ届いた瞬間に結果がちらつく）。**`findSelections` の
`db.prepare()` は service で唯一 drizzle を通らない**箇所で、`ESCAPE` を書くため——軸を
足すならここ。返すのは**該当した id だけ**（`{ selectionIds }`。`selectionSearchResultSchema`）
で、ハイライトそのものは一覧が既に持っている。**`ORDER BY` の結果は使われない**（一覧の
`newestFirst` が並べる）。

**検索も `ResultAsync` の service**で、無い本は `serviceFailureResponse` が
`PDF_NOT_FOUND` の 404 にする（例外なのは下記の削除だけ）。`q` は
`selectionSearchQuerySchema` が 1〜200 文字（`MAX_SEARCH_QUERY_LENGTH`）に絞り、外れると
400。**入力欄に `maxLength` は無い**ので、長い段落を貼れば読者には「検索に失敗しました」
として出る。

- 軸は**ハイライトの本文とそのチャットの本文**。色もページ範囲も軸にしていない——色は
  選ぶ UI が無く保存された行がすべて D1 の既定値（`#FFEB3B`）、ページは読者が絞りたい
  単位（章）と一致しない
- **`%` と `_`、それにバックスラッシュ自身をエスケープする**（`likeContaining`）。素通しすると
  `%` の検索が本の全件に当たり、検索が壊れているようにしか見えない
- **大文字小文字を無視するのは ASCII だけ**（SQLite の LIKE の仕様）。`workers` は
  `Workers` に当たるが、日本語には効きも害もしない
- **`%…%` にインデックスは効かない**。1 冊分の `selections` と各行の `chat_messages` を
  走査する（絞れるのは `idx_selections_pdf_id` で本の範囲まで）。1 冊のハイライトが数百の
  うちは足りるので FTS5 は入れていない
- **入力は 1 行に収める**（何かを足すときも）。狭い画面では同じ一覧が `ChatSheet` の中に
  出て、half（ペインの 46%）だと縦が無い
- **打つことは検索することではない**。サーバへ行くのは検索ボタンか Enter を押したとき
  だけで（`submit` が `query` を `term` へ移す）、打っている間は一覧が動かない。日本語を
  打つ読者にとっては、変換中の文字列で検索が走らないことが要（debounce ではこれが守れず、
  変換の途中経過が毎回サーバへ行く）
- **Enter の判定は `isSubmitKey`**（`ChatInput` と共用）。変換を確定する Enter は IME の
  ものなので検索を走らせない——ここを素の `key === "Enter"` に戻すと、日本語の語を確定
  するたびに検索が走る
- **検索していないときのヘッダは `ハイライト N件` のまま**。検索を実行した後だけ
  `ハイライト N件中 M件` に変える。どちらも E2E と jsdom が完全一致で照合している。
  切り替えを決めるのは**検索が走ったか**（`searched` = `matchedIds !== null`）で、
  箱の中身（`query`）ではない——打っただけでヘッダが動くと、まだ絞られていない一覧に
  絞られたという顔をさせることになる
- **次の答えが来るまで前の結果を見せたまま**にする（SWR の `keepPreviousData`）。検索を
  押し直すたびに一覧がいったん全件へ戻ると、読者は絞り込みが解けたのかと思う
- **一致が 0 件でも入力欄と検索ボタンは残す**（消すと検索を解除する手段がなくなる。
  **解除は箱を空にして検索を押すこと**で、空にしただけでは前の結果のまま）。本に
  ハイライトが 1 つも無いときだけは、入力欄ごと出さずに始め方の案内を出す
- **検索が失敗しても一覧は隠さない**——検索できなかったことと、一致が無かったことは別。
  ただし**見えるものは前項が決める**: まだ一度も結果が来ていなければ全件、来ていれば
  前の検索語のままの一覧が残り、理由だけが上に出る。**理由を出す枠は削除の失敗と共有**で、
  削除の失敗が出ている間は検索の理由は出ない（`actionError ?? searchError`）
- **検索語はチャットを開いても残る**（フックが `ChatArea` にあり、一覧の unmount で
  消えない）。戻れば絞り込まれたままの一覧に戻る
- **検索中に増えたハイライトや保存された回答は結果に入らない**（検索は本とは別のキーなので、
  本の更新では再検索されない）。打ち直せば入る

**削除の受け口は `DELETE /api/pdf/:pdfId/selections/:selId`**（`src/server/routes/pdf.ts`）。
ここは **service を挟まない唯一の削除**で、`pdfService` の `ResultAsync` も
`serviceFailureResponse` も通らず route が drizzle を直に叩く。**無い id も成功で返す**
（404 にしない。E2E が本のハイライトを掃除するのにこの冪等性を使っている）ので、画面に出る
削除の失敗は回線断か 500 だけ。チャットは D1 の `ON DELETE CASCADE` が落とす。
前後の形は `src/shared/schemas/selection.ts` の `selectionDeletedSchema`。

- 削除は行の**外**に置いたボタンから（行全体が `<button>` なので、中に入れると
  button の入れ子になる）。当たり判定は 44px 角（`h-11 w-11`。同じ一覧を電話が指で使う）。
  **hover で出し入れしない**——上記「狭い画面のリーダーは 1 カラム」の入力の表が数え上げて
  いる hover 分岐（`src/` に 2 箇所）を増やさないため。確認は
  `src/front/components/ConfirmDialog.tsx`（本棚の削除と共用）で、**チャット履歴も
  消えることを文面に書く**
- **削除の失敗は検索行の下に出る**（検索の失敗と同じ枠で、こちらが優先）。消えるのは
  **次の削除を実行したとき**だけで、ダイアログをキャンセルしても残る。ただし読者が
  チャットを開いていれば一覧ごと消えているので届かない（上記「意図的に握りつぶす」）
- **削除の答えが返るまでに読者が別の操作をしうる**。ダイアログを閉じてから待つので、その間に
  PDF 上のハイライトをタップしてチャットが開くことがある。開いているチャットを畳む判断は
  `selectionDeletedAtom`（`src/front/atoms/chatAtom.ts`）が**その時点の store を読んで**
  行う——ハンドラの中で `activeSelection` を見るとレンダー時に捕まえた値（一覧が出ていた
  ときの `null`）を読むので届かない。atom を空にすれば `?selection=` も読書位置も追従する。
  配線は `ChatArea` の `onDelete`（`removeHighlight(book.id, id)` が成功したら
  `selectionDeleted(id)` を撃つ。**本の id は hook に渡したものと同じでなければならない**
  ——リクエストは引数の id へ飛ぶが、ハイライトが消えるのは hook の `pdfId` の一覧）

**既知の割り切りが 1 つ**: 同じセッションで作ったハイライト（`addHighlight` が `color: ""`
で先に置いた分）がある状態で古い行を削除すると、その色が 1 つずれる——パレットが配列の位置で
決まるため。ページ上のハイライトも同じ配列を読むので同時に変わる。本を読み直せば既定値に
戻り、色に意味を持たせていないので直していない。

守っているテストは次のとおり。**狭い画面でこの UI を通る自動テストは無い**（`mobile` /
`tablet` の E2E にも jsdom の `setViewportWidth` にも無いので、シートの中の見え方は手で見る）:

| 何を                                      | どのテスト                                                                                                        |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| 検索の SQL（本文・チャット・`%`・他の本） | `test/worker/pdf.test.ts` の `GET /api/pdf/:pdfId/search`（8 件。**チャット本文で見つかることを守る唯一の場所**） |
| 入力と実行の分離・失敗の運び方            | `src/front/hooks/useHighlightSearch.test.tsx`                                                                     |
| 一覧の見え方・削除の確認と失敗表示        | `HighlightListPanel.test.tsx`                                                                                     |
| 検索結果で一覧が絞られる                  | `ChatArea.test.tsx`「narrows the list to what the server says holds the query, chats included」                   |
| サーバが落とした分だけキャッシュから除く  | `useHighlights.test.tsx`「takes a highlight the reader deleted out of the list without re-reading the book」      |
| 失敗しても一覧に残す                      | 同「keeps the highlight and hands back the reason when the server refuses to delete it」                          |
| 開いているチャットを畳む                  | `src/front/atoms/chatAtom.test.ts`「leaves the chat of a highlight that has just been deleted」                   |
| 待っている間に開かれたチャットを畳む      | `ChatArea.test.tsx`「leaves the chat a reader opened on a highlight while its deletion was in flight」            |
| サーバから本当に消えている                | `e2e/chatbook.spec.ts`「a highlight deleted from the list stays gone after a reload」（desktop 1 本）             |
| 検索が実際にサーバを通る                  | 同「searching the list narrows it to what the server matched」（本文の検索だけ。理由は下記）                      |

**チャット本文で見つかることを E2E に足していないのは、実キーが要るから**ではない——質問
（user のメッセージ）は LLM を呼ぶ**前**に保存されるので、ダミーキーでも D1 には残る。
足していないのは、**送信すると上流に繋がろうとして失敗するまで待つことになり、かかる時間が
読めない**ため（`.dev.vars` の節にある「60 秒のタイムアウトまで粘る」がこれ）。保存できないの
は回答（assistant）の方で、そちらは実キーが要る。チャット本文の検索は worker テストが持つ。

#### リーダーの URL は `useReadingLocation` が単独で書く

リロードと共有リンクで同じ状態に戻るよう、リーダーの状態は 2 つのクエリパラメータに
載っている。**書き手は `src/front/hooks/useReadingLocation.ts` 1 つだけ**で、これを
分けてはいけない——`setSearchParams` は同一 commit 内でマージされないので、書き手が 2 つ
あるとハイライトを選んだとき（`page` と `selection` が同時に動く）に片方が黙って消える。

| パラメータ  | 値                             | 反映先 atom           | 省略時の扱い                                       |
| ----------- | ------------------------------ | --------------------- | -------------------------------------------------- |
| `page`      | 1 以上の整数（例: `5`）        | `currentPageAtom`     | 1。既定値でも `?page=1` と書き出す                 |
| `selection` | ハイライトの ID（例: `01KZ…`） | `activeSelectionAtom` | チャットを開いていない（ハイライト一覧）ことを表す |

`page` は既定値も明示するが、`selection` の「無い」は省略で表す（null を綴る自然な形が
無いため）。**`page` / `selection` / `#:~:text=` がどれも無い＝本棚から開いたときだけは、
書き出しをサーバの読書位置が決まるまで待つ**（下記「読んでいた場所は本と一緒に運ぶ」）。

**載っているのは場所だけで、目次とチャットパネルの開閉は載せない**。あれは本ごとに
サーバへ保存する（下記「読んでいた場所は本と一緒に運ぶ」）。**URL とサーバの二重管理に
戻さないこと**——URL に焼き付いた開閉は、ブラウザの履歴や共有リンク越しに何度でも戻って
きて、そのたびサーバの保存値を上書きする（畳んだはずの目次が開いたまま復活するのがこれ）。
`useReadingLocation` は本を開いた時点と書き出しのたびに `RETIRED_PARAMS`（`panel` / `outline`）を
`delete` するので、その形の古いリンクで開いてもパラメータはアドレスバーから消え、開閉は
本の保存値どおりになる（`e2e/chatbook.spec.ts` の「an old link naming the panels no longer
has a say over them」が守る）。**掃除は本の到着を待たない**——場所を名指さない URL では
書き出し自体が本待ちなので、待たせると取得が失敗した本でパラメータが残り続ける。

Chrome の「ハイライトへのリンクをコピー」が書く `#:~:text=`
フラグメント（`src/front/lib/textFragment.ts` が解析する）は `?page=` より優先する——
送り手がたまたま開いていたページより、名指しされた引用文の方が読者の目的に近いため。

`selection` の復元だけは**本（`useBook` の SWR）の到着を待つ**。ハイライトは本から読むため。
待っている間は URL の値を温存し（`pendingSelectionId`）、その間のページ送りで空の atom から
`?selection=` を消してしまわないようにしている。本から消えたハイライトを指す URL は一覧を
表示し、パラメータ自体を落とす。

**`?selection=` の復元では現在ページを動かさない**（URL の `page` が正）。一覧から選んだ
ときだけそのハイライトのページへ移るので、`setCurrentPage` は `AppPage` の
`handleSelectionClick` にあり、復元と共用する `openChat` には入れない。**ここを `openChat`
に戻すと、途中まで読んで再訪したときにハイライトのページへ引き戻される。**
（サーバの読書位置からの復元だけはページも動かす。下記「読んでいた場所は本と一緒に運ぶ」）

**チャットだけは SWR に載っていない**。`chatMessagesAtom` が持ち、履歴の読み込みは
`AppPage` の `openChat` が `resultFetcher` を直接呼ぶ。理由は、同じ状態を SSE の
ストリームがトークンごとに書き換えるため（`useChatStream`）——キャッシュに載せると
再検証が流れてきた回答を上書きしうる。**「データ取得はすべて SWR」ではない**。
イベントハンドラ起点の 1 回きりの取得（履歴・選択の作成）は SWR を通さず `resultFetcher`
で書く（受け皿になる SWR が無いので、失敗は値で返さないと消える）。**アップロードだけは
`postWithProgress`**——進捗を出すために XHR を通すため（上記「失敗の運び方（neverthrow）」）。

SWR の使い方で押さえるところ:

- **fetcher は必ず `src/front/lib/fetcher.ts` の `fetcher` を通す**（上記
  「外部入力のバリデーション（zod）」）。`useSWR(key, () => fetch(...).then(r => r.json()))`
  のように生 `fetch` を渡すとスキーマ検証を素通りし、`ApiError` / `INVALID_RESPONSE`
  の防護が消える。SWR の `error` state が受け止めるので、ここは throw する `fetcher` の
  ままでよく、`resultFetcher` に替えない。現在の SWR 呼び出しは全て `fetcher` 経由。
  **JSON ではない 2 つ——PDF バイナリ（`usePdfDocument`）とチャットの SSE
  （`useChatStream`）——だけが生の `fetch` を直接使う**。どちらも SWR ではなく、拒否の
  読み取りは `fetcher.ts` の `readRefusal` を通して同じ文言に揃える
- **ルートの `SWRConfig`**（`src/front/main.tsx`）で `revalidateOnFocus` を切っている。
  ローカル単一ユーザーのアプリでデータは自分の操作でしか変わらず、focus 復帰の再検証は
  Playwright のフォーカス往復で E2E を非決定にするだけ
- **本のキーは `src/front/hooks/useBook.ts` の `bookKey(pdfId)`（= `/api/pdf/:pdfId`）1 本**。
  リーダー（`AppPage`）・ビューア・チャットパネルが同じキーを共有するので本の読み取りは
  1 回で済み、ハイライトの追加も全員に同時に映る。ハイライト一覧は
  `useHighlights` がこのエントリの `selections` から導出する（色のパレット補完込み）ので、
  **専用の atom を作らないこと**——SWR のキャッシュ自体が共有のグローバル state で、
  atom と二重管理すると必ずずれる。**削除も同じキーを通す**（`removeHighlight`。
  サーバが落としたものだけをキャッシュから除くので、一覧・ページ上のハイライト・
  `PageToolbar` の件数が同時に追従する）。**検索だけは別のキー**
  （`/api/pdf/:pdfId/search?q=`。検索語ごとに 1 エントリで、返るのは id の配列）
  ——本のキャッシュを絞り込んだ結果で上書きすると、ページ上のハイライトまで消える
- **本は props、ハイライトは購読**という線引きは意図的。本の見出し（id / fileName /
  pageCount）は開いている間変わらないので props で足りる。ハイライトは `PdfViewer` が
  足して `ChatArea` が一覧する——兄弟どうしが同じ更新を見る必要があるので、
  `BookReader` へ持ち上げず同じキーの購読で共有する
- **アップロード時のキャッシュ先充填**: `useOpenPdfBook` が `POST /api/pdf/open` の結果を
  `mutate(bookKey(id), ..., { revalidate: false })` で先に書く。遷移先の
  `AppPage` がキャッシュヒットで即座に開くため。先充填の `selections` は空・
  `hasThumbnail` は推定値なので、**マウント時の再検証を止めないこと**——
  既にハイライトのある本を開き直したとき、一覧が空のまま固定される。
  `hasOutline` だけは推定ではなく抽出結果から正確に立てる（この同じアップロードが
  目次を保存したので、リーダーの後追い保存を空撃ちさせないため。上記「LLM の呼び分け」）
- **リーダーの state は本ごとに作り直す**: `AppPage` が `pdfId` を key にした jotai
  `Provider` を張る。開いているチャット・選択・ページはどれも 1 冊に属するので、
  個別に reset する代わりに store ごと捨てる。本自体は store の外（SWR）にあるので残る。
  **本をまたいで残したい設定は store に置けない**——`atomWithStorage` +
  `{ getOnInit: true }` で localStorage に持たせる（`settingsAtom.ts` の
  `keybindingModeAtom` / `useWebSearchAtom` がその形）。本ごとに別の値を
  残すもの（ビューアの倍率）はキーに pdfId を入れ、`zoomAtomFor(pdfId)` が
  `chatbook:zoom:<pdfId>` の atom を Map で使い回す。**atom は毎レンダー
  作り直せない**（別のオブジェクトは別の state になる）。jotai の
  `atomFamily` を使わないのは非推奨で本を開くたびに警告を出すため
- **テストの差し替え口は 2 つある**。取得そのものを差し替えるなら DI 引数——
  `useBook(pdfId, loadBook)` / `useHighlights(pdfId, loadBook, deleteHighlight)` /
  `useHighlightSearch(pdfId, search)`（既定は `requestSelectionSearch`）/
  `usePdfDocument(pdfId, book, fetchFn, buildDocument)`（**アップロードの手渡しだけは DI
  ではない**——モジュールの 1 枠なので、テストは `rememberUploadedFile` で置き
  `forgetUploadedFile` で片付ける。SWR の既定キャッシュと同じ扱い）/
  `useChatStream(fetchFn, now)` /
  `useAskAboutSelection(addHighlight, saveSelection)` /
  `useReadingStateSync(pdfId, locationReady, save, debounceMs)`（**時間も DI**。テストは
  デバウンスを短くして偽タイマーで進める）/
  `ShelfPage({ loadBooks, deleteBook, extract, createUploadRequest })`（どちらも
  `extract` と `createUploadRequest` の 2 つが `useOpenPdfBook(extract, onProgress,
  createRequest)` へ渡る。**`onProgress` は props ではない**——`ShelfPage` が自分で組み立てる
  クロージャで、割合が 1 に達したら `storing` へ切り替える写像を持つのはそこ 1 箇所。
  **アップロードだけは `fetch` ではなく XHR なので、`vi.stubGlobal("fetch", ...)` では
  止められない**——`src/test/fakeUpload.ts` の `fakeUpload()` が作った `request` を返す関数を
  渡し、`uploaded()` / `answers()` で進捗と応答をテストが決める）/
  `PdfViewer({ measureSelection, saveSelection })` /
  `ChatArea({ readQuote, deleteHighlight, searchHighlights })` がその口。`measureSelection` は
  ポップオーバーを開く唯一の入口で、**実 DOM 選択と pdf.js が描いたページを両方要求する
  経路（質問・保存失敗の表示・二重送信の防止）を jsdom で動かすための seam**。
  キャッシュの中身を用意したいなら `src/test/swrTestCache.tsx` の `SwrTestCache` で包む
  （SWR の既定キャッシュはモジュールレベルの singleton なので、包まないとテストが互いの
  キャッシュを見て実行順に依存する。`seed` を渡すとそのキーをサーバの代わりに使う）。
  例外は**書き込まれたキャッシュの中身を検証したいとき**で、`Map` への参照が要るため
  `useOpenPdfBook.test.tsx` は自前の `Map` を `SWRConfig` へ直接渡している

#### 読んでいた場所は本と一緒に運ぶ

端末を変えても続きから読めるよう、**ページ・開いていたチャット（ハイライトの会話か、本そのもの
の会話か）・目次とチャットパネルの開閉**を D1 の `pdfs` に持たせている
（`migrations/0002_add_reading_state.sql` が足す `last_read_page` / `last_read_selection_id` /
`last_read_outline_open`、`0003_add_reading_state_chat_panel.sql` が足す
`last_read_chat_panel_open`、`0006_add_book_chat_reading_state.sql` が足す
`last_read_book_chat`。5 列とも nullable で、**読んでいない本には戻る場所が無い**——それは
ページ 1 とは違う）。読み出しは本そのもの（`GET /api/pdf/:pdfId` の `readingState`）に載り、
書き込みは `PUT /api/pdf/:pdfId/reading-state`。

| 何を                                    | どこが                                                                                                                                                                              |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 保存（デバウンス 1 秒・離脱時の flush） | `src/front/hooks/useReadingStateSync.ts`                                                                                                                                            |
| 復元（本の到着待ち）                    | `src/front/hooks/useReadingLocation.ts` の `pendingRestore`                                                                                                                         |
| 保存・読み出しの service                | `src/server/services/pdfService.ts` の `saveReadingState` / `getPdf`                                                                                                                |
| front と server が交わす形              | `src/shared/schemas/book.ts`。読み出しは `readingStateSchema`、書き込みは `saveReadingStateRequestSchema`（開閉の 2 つと `bookChat` が optional）、応答は `readingStateSavedSchema` |

**`bookChat` は場所の側**（`selectionId` と同じ種類）。`true` なら開いていたのは本そのものの
会話で、**同時に立つのは 2 つのうち片方だけ**。狭い画面でも送る——あちらに畳んでおく第 2 の
ペインが無いだけで、会話は開いている。省略された場合は保存値を保つ（パネル 2 つと同じ規則）。

**場所（ページとチャット）と開閉では、誰が正かが違う。** 開閉は広い画面ならどう開いた本でも
本が正で、到着時に保存値を当てる。場所は**URL が何も名指していないとき（＝本棚から開いたとき）
だけ**サーバの位置を使う——`?page=` も `?selection=` も `#:~:text=` も無いことが合図で、
1 つでもあれば URL が正（リロードと共有リンクの意味を壊さないため）。`?page=abc` のような
読めない値は「名指しなし」に落ち、サーバの位置が使われる。**退役パラメータは名指しに数えない**
ので、`?panel=closed` だけを持つ古いリンクは本棚から開いたのと同じ扱いになり、ページもサーバの
位置が使われる。

**本そのものの会話は場所より開閉に近い**——URL に載らず（`?selection=` が名指せるのはハイライト
の会話だけ）、本が届いた時点で `place.bookChat` を見て開く。ただし**URL がハイライトを名指して
いるときは譲る**（読者がそのリンクをたどって来たのだから）。判定は `urlNamesAChat`（ref）で、
`pendingSelectionId` は同じコミットではまだ null のため state では間に合わない。ページの規則
（`?page=` があれば URL が正）はそのままなので、リロードでは「ページは URL から・会話はサーバ
から」になる。

復元まわりで外してはいけない点が 7 つある。**当てるのは本ごとに 1 回だけ**（`pendingRestore`）
——本は開いている間に何度も届く（ハイライトを保存すると SWR が本を取り直す）ので、そのたび
当て直すと読者が開いたばかりのパネルを畳んでしまう。**サーバの位置を使う経路（本棚から開いた
とき）では、本が届くまで URL にも何も書かない**——先に `?page=1` を綴ると、誰も頼んでいない
ページがアドレスバーに入り、復元がそれと言い争う（URL が場所を名指した経路の書き出しは本を
待たない。退役パラメータの掃除だけはどちらの経路でも即座に行う——綴る場所を持たないので
言い争う相手がいない）。**この経路だけはページも動かす**——ページ・チャット・開閉は 1 つの
場所として同時に保存されたものなので、チャットだけ開くと別の場所に着地する。**本が届く前に
読者が動かしたものは復元しない**——ページは現在ページが 1 のままかどうかで、開閉は
`panelsWhenOpened`（本を開いた時点の値）と今の値が同じかどうかで判定する。ヘッダーのトグルは
本を待たずに押せるので、取得中に開いた目次が到着で畳み直されると、読者の選択がその場で
取り消される。**短くなった本に備えて最終ページで丸める**。**本が届かなければ復元も保存も
起きない**——`pendingRestore` が下りないので `locationReady` が立たず、本棚から開いた経路では
URL も書かれない（読者に見えるのは本の読み込みエラーだけなので、これで困る人はいない）。

**開閉は本の有無に関わらずここで決まる**——保存値があればそれ、`null`（広い画面が何も表明して
いない）や本自体が未読なら「開」。パネルは閉で始まるので、これが開ける唯一の口になる
（上記「狭い画面のリーダーは 1 カラム」の atom の段落）。

新しい約束を守るのは desktop の E2E 5 本（`e2e/chatbook.spec.ts` の
「a folded outline stays folded through a reload」「both folded panels come back when the book
is opened from the shelf」「an old link naming the panels no longer has a say over them」
「reloading brings back the folded panel and the chat that was open in it」
「comes back to the book's own conversation when the book is opened again」）。

復元が届かない経路が 1 つある。**アップロードから開いた本ではハイライトの会話だけ復元されない**
——`useOpenPdfBook` のキャッシュ先充填は `selections: []` なので、保存されていた
`selectionId` を解決できないまま復元が確定する（ページ・開閉・**本そのものの会話**は先充填の
`readingState` から戻る。あちらは解決すべきハイライトを持たない）。`last_read_selection_id` に
外部キーは張っていないので、別端末で消したハイライトを指す値も同じく一覧表示に落ち、次の保存
まで残る。

保存側は「取得」ではなく sink である。書き手はどれも複数ある——ページは `PageStepper`・
キーボード・端のタップ・出典リンク、目次（`outlineOpenAtom`）はヘッダーのトグル・キーボード
（`keybindings.ts` の `toggleOutline`。チャットパネルを動かすショートカットは無い）、
チャットパネル（`chatPanelOpenAtom`）はヘッダーのトグルと質問の保存（`useAskAboutSelection`。
広い画面のときだけで、狭い画面では `chatSheetAtom` を動かす）。それぞれに書き込みを生やさず、
全員が着地する 3 つの atom を 1 箇所で見る。
**`locationReady`（`useReadingLocation` の戻り値）が立つまでは何も書かない**——ページ 1 と
閉じたままのパネルを書き戻すと、復元中の場所を自分で消す。立った直後に
見えた場所は「保存済み」として扱い、サーバへ送り返さない。**保存に失敗しても再送はしない**
——帯を出したまま、次に場所が動いたときが再試行を兼ねる。**同じ本を複数の端末・タブで
開いたら後に書いた方が勝つ**（利用者が 1 人なので調停はしない）。

**開閉の同期は広い画面同士の話**。狭い画面はどちらも復元せず、保存ペイロードにも載せない
（`outlineOpen` / `chatPanelOpen` の省略＝サーバの保存値を保持）。目次はページを覆うドロワーで
ジャンプのたびに自分で閉じ、チャットパネルはそもそも動かす口が無い（あちらは `chatSheetAtom`
という別物）。どちらの値も広い画面が選んだものとは無関係なので、送れば上書きにしかならない。
`null` は「まだ広い画面が何も表明していない」で、閉とは別物——**閉は畳まれたまま復元され、
`null` は開いて始まる**。

**保存で `updatedAt` は動かさない**。本棚はそれで並ぶので、ページを送ることが本を開き
直すことになってしまう。同様に `storePdf` の再アップロード上書きは列を明示列挙しており、
**同じ本を開き直しても場所は残る**（アップロードの応答にも `readingState` が載る）。

**URL が場所を名指して開いただけでは、その場所は保存されない**（リロード・共有リンク・引用
リンク）。`locationReady` が立った瞬間に見えている場所は、そこがどこであれ「保存済み」として
シードされるため。送られるのはそこから何かが動いたとき——ページを送る・チャットを開く・
パネルを畳む——で、そのときは動いた先の場所が丸ごと送られる。**古い共有リンクを開いて何も
せずに閉じても、別端末の読書位置は動かない**。読み進めれば動く。

**マイグレーションを当ててから動かす**。`readPdf` / `storePdf` は drizzle が `pdfs` の全列を
明示列挙するので、`0002_add_reading_state.sql` / `0003_add_reading_state_chat_panel.sql` /
`0004_add_outline.sql` / `0006_add_book_chat_reading_state.sql` が未適用の D1 に新しいコードを
載せると本を開く経路ごと 500 になる（列を絞って読む本棚一覧だけは生き残る。
`saveReadingState` が落ちるのは、その列を実際に送ったときだけ——開閉と `bookChat` は省略なら
`set` にも現れない。チャットは `outline` 列を select するので `0004` 未適用では 500）。
ローカルは `pnpm run db:migrate:local`、リモートは
`vp exec cf d1 migrations apply 95640ec2-d069-40c4-94a5-63fc625e1c8f` → `pnpm run deploy` の順。
**列の追加は旧コードに無害なので、先に当てるのが常に安全——ただし `0005_book_chat.sql` だけは
違う。** あれは `chat_messages` の作り直しで `pdf_id NOT NULL` を足すので、**旧コードは書けなく
なる**（旧 Worker は `pdf_id` を渡さない）。窓は「migration を当てた瞬間」から「新しいコードが
デプロイされ終わる」までで、その間に届いた回答が 1 件保存できなくなる（`CHAT_SAVE_FAILED` の帯が
出る。データは失われない）。順番は変えられない——先にコードを出すと `pdf_id` 列が無くて同じ
ように落ちる。E2E は Playwright が起動時に適用するので影響を受けない。

キーバインド（Vim / Emacs）は `src/front/lib/keybindings.ts` の `resolveAction` に
DOM 非依存の純粋関数として実装。`gg` や `C-c t` の2ストロークは `pending` プレフィックスで表現し、
タイマーを持たせない（挙動を決定的にしてテストできるようにするため）。

**方向キー（`←` / `→` でページ送り、`↑` / `↓` でスクロール）はモードに属さない**。
`resolveArrows` がモード分岐より先に答えるので「なし」でも効き、そのぶん
`useKeyboardShortcuts` は**どのモードでも購読する**（`mode === "none"` の早期 return は無い。
戻せば「なし」を選んだ読者からキーボードが消える）。**修飾キーが付いていたら渡さない**——
とくに Shift + 方向キーは文字の選択を伸ばす操作で、ポップオーバーが読者に頼んでいるものそのもの。
設定メニューのヘルプも `ARROW_KEYBINDING_HELP` を全モード共通で先頭に出し、モード別の
`KEYBINDING_HELP` をその下に continue する（方向キーを 3 モード分書き写さないため）。
**拡大中でもページを送る**——タップとスワイプは `ENLARGED_ABOVE` 超で送らないが、キーボードは
`h` / `l` を含めてその規約の外にある（拡大中に動かしたいのは `↑` / `↓` が担う）。

## テスト

ランナーが4つあり、それぞれ守備範囲が違う:

| ランナー              | 設定                                | 対象                                                                                     |
| --------------------- | ----------------------------------- | ---------------------------------------------------------------------------------------- |
| vitest (jsdom)        | `vite.config.ts` の `jsdom` project | `src/**` の `*.test.ts(x)`（`src/front/**` と、workerd を要さない `src/server/**`）      |
| vitest (node)         | `vite.config.ts` の `node` project  | `dev/localAgent/*.test.ts`（ローカルの中継。OpenAI SDK は jsdom を検出すると起動しない） |
| vitest (workers pool) | `vitest.workers.config.ts`          | `test/worker/**` の API（`SELF.fetch` / D1 / R2 を使うもの）                             |
| Playwright            | `e2e/playwright.config.ts`          | ブラウザ実操作                                                                           |

jsdom テストと Workers pool テストは同一プロセスで共存できないため設定が分かれている
（`vite.config.ts` は `process.env.VITEST` のとき `cloudflare()` を無効化する）。

**Workers pool は外向きの `fetch` を msw で止める**（`test/worker/setup/msw.ts`。
`onUnhandledRequest: "error"`）ので、上流を叩くテストはハンドラを登録しないと落ちる。
**その上流は DeepSeek ではなく `https://llm.test`**——`vitest.workers.config.ts` が
`LLM_BASE_URL` / `LLM_MODEL` にテスト用の値を渡しているためで、env を読み落とした実装は
どのハンドラにも当たらずに落ちる（`test/worker/chat.test.ts` の `LLM_BASE` 定数がそれ）。

**jsdom 側は `include` を書かず `exclude` だけで拾っている**（`node_modules` / `dist` /
`test/worker/**` / `e2e/**` / `dev/localAgent/**` / `.claude/**` を除外）。そのため実装とコロケーションした
`src/server/services/*.test.ts` も自動的に jsdom で走る。バインディングを触らない純粋な
サーバロジック（`chatService` の引用パース、`llmService` の SSE パースを注入 fetch で
叩くもの）はこちらで書き、workerd の実物が要るものだけ `test/worker/**` に置く。
**`include` を足して絞ると、これらが無言で走らなくなる**ので注意。

### jsdom に無いものは `src/test/setup.ts` が埋める

jsdom はレイアウトを持たないので、幅にまつわる API がどれも無い。`setup.ts` が
`scrollIntoView` / `DOMMatrix` に加えて `ResizeObserver`（何も報せないスタブ）と
`matchMedia`（`src/test/viewport.ts` の差し替え可能なスタブ）を置く。あわせて
`asyncUtilTimeout` を 5000ms にしている——選択の確定を 250ms 待つ経路があり、既定の
1000ms だと並列実行の負荷で毎回違うテストが落ちるため。

**`matchMedia` の既定は 1280px（デスクトップ）**にしてある。狭いレイアウトを前提にしない
既存のテストを 1 行も書き換えずに済ませるため。狭い幅で試すときは
`src/test/viewport.ts` の `setViewportWidth(PHONE_WIDTH)`（`PHONE_WIDTH` は 390px で、
Playwright の `mobile` プロジェクトと同じ幅）を呼ぶ。マウント後に幅を変えるなら `act` の中で。
幅は `setup.ts` の `afterEach` で毎回戻るので、テストの実行順に依存しない。

**タッチ対応をどこでテストするかは 8 段に分かれる**:

| 何を                                                    | どこで                                                                                                                  |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| ジェスチャの判定そのもの（帯・スワイプ・倍率）          | 純関数の単体テスト `src/front/lib/touchNavigation.test.ts`                                                              |
| 選択がいつ確定するか（押下・離す・通知の連続）          | jsdom + 合成 pointer イベント `src/front/hooks/useSettledSelection.test.tsx`                                            |
| 幅で変わる分岐（何が出る・出ない、どこへ繋がる）        | jsdom + `setViewportWidth(PHONE_WIDTH)`（`AppPage.test.tsx` / `PdfViewer.test.tsx`）                                    |
| 入力の種類で変わる分岐（`pointerType` / `detail`）      | E2E のみ（`e2e/chatbook.spec.ts` のマウスの端クリックと、質問ボックスを閉じるクリック）。jsdom には要素の寸法が無いため |
| hover の有無で変わる分岐（ページ送りの行）              | E2E で 2 本 1 組。**jsdom では触らない**（どちらも下記「hover の分岐は 2 本で 1 つの約束」）                            |
| 実際のタップとレイアウト                                | `e2e/mobile.spec.ts`（project `mobile`）                                                                                |
| 幅が広いまま指で触る組み合わせ                          | `e2e/tablet.spec.ts`（project `tablet`）                                                                                |
| 長押し選択・OS の選択メニュー・ソフトキーボード・ピンチ | 実機（ヘッドレスでは届かない。→ `docs/PDF_TEXT_SELECTION.md` §8）                                                       |

**`tablet` が独立して要るのは、幅ではなく入力で分けたことがほかのどこでも検証できないから**。
`mobile` は幅が狭いので幅で分けても通り、`desktop` はマウスしか使わないので指の経路を通らない。
その交差点（広い画面 × 指）だけが、幅で分けた実装をタブレットで壊す。**ただし E2E は CI にも
`pre-push` にも載っていない**（CI は `vp test` / worker のテスト / `vp check` / `vp build` だけ、
`pre-push` は `vp check` + `vp build` だけ）。入力で分ける約束を壊していないかは、
`pnpm run test:e2e --project=tablet` を手で走らせるまで誰も気付かない。

**hover の分岐は 2 本で 1 つの約束。**ページ送りの行が出ない側は `desktop` の
`keeps no row of page controls…`、出る側は `tablet` の `keeps the row of page controls…` が持つ。
**片方だけでは「どの端末でも非表示」と区別できない**ので必ず対で残す（互いのコメントが相手の
テスト名を書いてあるので、片方を消そうとすれば気付ける）。2 本まとめて走らせるなら
`pnpm run test:e2e -g "row of page controls"`（project をまたいでこの 2 本だけを拾う）。

**この行は jsdom では触らない。**Tailwind の CSS を当てないので `display: none` になったかを
見られないうえ、行は広い画面でも DOM に残る（条件は `book && !isNarrow` だけ）ので click できて
しまう。実機では見えないものを触る「動いていないのに通る」テストになる。

**jsdom で確かめられないもの**は E2E に置く。ページを描けないので、目次のドロワーのように
「描かれたページがあって初めて出るもの」はここでは検証できない（`PdfViewer` の
オーバーレイはポップオーバーか pdf.js のドキュメントが無いと DOM に入らず、
ポップオーバー経由だと外側 mousedown で先に閉じてしまう）。

### `.claude/**` を除外している理由

Claude Code はエージェント用の worktree を `.claude/worktrees/` に作る。これはこのリポジトリの
まるごとのチェックアウトなので、除外しないとメインクローンの `vp check` と `pnpm test` が
**別ブランチのファイルを拾う**。実際に起きるのは次の 2 つ:

- 作業中の未整形ファイルで `vp check` が落ちる（メインクローンのソースは健全なのに）
- worktree 側の `e2e/**` と `test/worker/**` が jsdom の実行に混ざり、
  `Playwright Test did not expect test() to be called here` や
  `Failed to resolve import "cloudflare:test"` で落ちる

`vite.config.ts` の `AGENT_WORKTREES` を `fmt.ignorePatterns` / `lint.ignorePatterns` /
`jsdom` project の `exclude` の 3 箇所に渡している（`node` project は `dev/localAgent/` を
`include` で名指すので拾わない）。**各 worktree の中で実行する `vp check` は自分の
チェックアウトしか見ない**ので影響を受けず、CI もクリーンな checkout なので元から無関係。

### E2E の前提

- **プロジェクトが 3 つある**。読者の操作を決めるのは 2 つ——ウィンドウ幅がレイアウトを、
  ポインタの種類が入力の経路を決める。どちらも 1 回の実行に混ぜられないので、意味のある
  組み合わせごとに実行を分けている。`desktop` は既定幅（1280×720 px）をマウスで触って
  `e2e/chatbook.spec.ts`、`mobile` は 390×844 px・`deviceScaleFactor: 3`・`isMobile` / `hasTouch`（Playwright の `tap()` が使える）で `e2e/mobile.spec.ts`、
  `tablet` は 1024×768 px・`hasTouch` のみ（`isMobile` は付けない）で `e2e/tablet.spec.ts`。
  1 つだけ走らせるなら `pnpm run test:e2e --project=tablet`。新しいテストは、狭い画面の話なら
  `mobile`、指で触る話なら `tablet`、それ以外は `desktop` に置く。
  **`tablet` が見るのは 2 ペインのまま指で触ったとき**——選択とそこに出る提示バー・端のタップ・
  ハンドルのドラッグ・hover が無い端末での削除ボタンとページ送りの行。幅で分けた実装はここだけで壊れる
  （上記「タッチ対応をどこでテストするか」）。**ただし指の長押し選択そのものは合成できない**ので、
  選択のテストは中央の帯を 1 回タップして「指が触った」ことを立ててから `Range` API で作り、
  `selectionchange` で拾われることまでを見る（`pickPassageWithAFinger`）。
  **ハンドルを指でドラッグするには CDP の `Input.dispatchTouchEvent` が要る**
  （`setPointerCapture` はブラウザが実際に追跡しているポインタを要求するので、手で組み立てた
  `pointerdown` では捕捉が成立しない）
- **`desktop` は「今どのページか」をカウンタではなく描かれたページで見る**（`drawnPage` が
  `.textLayer span[data-page-number="N"]` を引く）。ページ送りの行が hover できる画面には
  出ないのでカウンタが無く、そのうえこの印は**ページが描かれてから付く**ので観測としても強い
  （カウンタは atom が変わった瞬間に切り替わるだけ）。付けているのは pdf.js ではなく
  `PdfPage.tsx` で、`textLayer.render()` が返ったあとに全 span へ貼る。消費者は E2E だけでなく
  `pdfTextMatcher.ts`（DOM の選択を文字位置へ戻す）と `citedPassage.ts`（引用の印を置く）も。
  ページを進めるのはキーボード（`l` / `h`）か端のクリック
- **`desktop` はチャットを畳むか、ページを縮めると見開きになる**（既定の 1280×720 で、目次は
  出したまま。上記「幅が余ったら 2 ページ並べる」）。`openTestBook` はチャットを開いた状態で
  着地するのでほとんどのテストは 1 ページだが、畳むテストと `pinchIn` するテストでは
  `canvas.block` が 2 つになる——数える・測るヘルパーが `.first()` で左ページを見るのはこのため。**pdf.js の span をドラッグするときは
  span の内側から内側へ動かす**（`box.x + 1` → `box.x + box.width - 1`）。テキストレイヤーの
  span は絶対配置なので、その外側で押し下げる `dragAcross`（チャットの本文用）では選択が
  始まらない
- **`tablet` / `mobile` はカウンタ（`pageLabel`）を見る**。どちらも `openTestBook` の読み込み
  待ちがそれなので、**あの行をこの 2 つで隠すと専用テスト 1 本ではなく spec 全件が 60 秒の
  タイムアウトで落ちる**
- **`workers` は 1**。3 つの spec は同じ D1 / R2 と同じ本（fixture が同じファイルなので
  同じ `pdfId`）を共有し、それぞれ開始時にその本のハイライトを全削除する。並行させると
  片方が、もう片方の検証している最中のハイライトを消す
  **`devices["iPhone 14"]` は使わない**——WebKit のインストールが要るうえ、iOS 固有の挙動
  （長押し選択と OS の選択メニューの競合、ソフトキーボードとシートの重なり）はどのみち
  ヘッドレスでは確かめられない。そこは実機で見る。**指のピンチは E2E では検証しない**
  （Playwright は指を 2 本送れない）。判定は `src/front/lib/touchNavigation.test.ts` が持つ。
  **トラックパッドのピンチ（ctrlKey + ホイール → `nextZoom`）は desktop の E2E が叩いている**
  ——`pinchIn` / `pinchOut` がそれで、倍率が見開きの入力になった今はページの枚数まで動かす
  （上記「幅が余ったら 2 ページ並べる」）。指のピンチが見開きを出せることを見るテストは無い
- **サーバーは Playwright が自動起動する**（`e2e/playwright.config.ts` の `webServer`）。
  下記の E2E 専用ストアを `rm -rf` してから、`cf d1 migrations apply`（`--persist-to` で
  そのストアを指す）と `vp dev --port <port> --strictPort` を順に実行するので、
  マイグレーション未適用の worktree でもそのまま走る。ここだけ `pnpm run db:migrate:local` を
  使わないのは、永続先を下記の E2E 専用ディレクトリへ向けるため。`reuseExistingServer: false`
  なので起動済みサーバーには相乗りせず、必ずこのチェックアウトのコードでテストする
- **ポートは worktree のパスから決定的に導出する**（5175〜5674 の範囲。`E2E_PORT` で上書き可）。
  5173 固定だと別クローンの `vp dev` に誤接続したまま「成功」しうるため。`--strictPort` により
  導出ポートが埋まっていれば黙って別ポートへ逃げず即座に失敗する
- **E2E は dev サーバーとは別の D1 / R2 を使う**。Playwright が
  `E2E_PERSIST_PATH=.cloudflare/e2e-state` を渡し、`vite.config.ts` がそれを
  `cloudflare({ persistState: { path } })` に載せる（未設定なら既定の `.cloudflare/state`）。
  **分けている理由は、テストがアップロードした本が読書中の本棚に現れないようにするため**。
  cf の `--persist-to` も plugin の `persistState` も渡したパスの下に `v3` を作るので、
  マイグレーションと Worker が同じストアを指せる
- **E2E のストアは実行のたびに作り直す**ので、前回の残骸に依存したテストは書けない。
  裏返すと、落ちた run のストアは次の run の冒頭までは残っている。中身を見たいときは
  `E2E_PERSIST_PATH=.cloudflare/e2e-state vp dev` で同じストアを本棚から開く
- **同一 run 内のハイライトと読書位置は残る**。ハイライトはテキストレイヤーの上に乗るため、
  先行テストの残骸があると後続の選択テストを壊す。読書位置はサーバに残るので、先行テストが
  進めたページや畳んだパネルのまま次のテストが開いてしまう（3 spec は同じ fixture ＝同じ
  `pdfId` を共有し、アップロード後の遷移先はクエリの無い `/books/<id>` ＝サーバの位置を使う
  経路。パネルの開閉はどう開いてもサーバから来る——ただし狭い画面は復元しないので `mobile`
  には効かない）。各 spec が
  持つ `openTestBook`（`chatbook.spec.ts` / `tablet.spec.ts` / `mobile.spec.ts` に別々の実装が
  ある。共有していない）が開始前に selection を全削除し、読書位置をページ 1・両パネル開に
  戻す。**畳んだ状態から始めたいテストは URL ではなくサーバへ書いてから本を開き直す**
  （`chatbook.spec.ts` の `foldChatPane` → `page.goto`。復元は本の到着ごとに 1 回だけなので、
  `openTestBook` で本を開いたあとに書いただけでは畳まれない）
- **API が閉じているので、どのテストもまずログインする**。各 spec の `logIn` が
  `.dev.vars` のローカル用の資格情報で `POST /api/auth/login` を叩き、Cookie を
  ブラウザコンテキストに置く（Playwright は `page.request` と画面で Cookie を共有する）。
  `openTestBook` はその中で呼ぶが、**それを通らないテストは自分で `logIn` を呼ぶ**
- **テスト用 PDF はコードから生成し、生成物をコミットしてある**（`e2e/fixtures/test-book.pdf`）。
  ページ数・目次のネストとページ・図版ページ・各ページの本文は
  `e2e/fixtures/testBookManifest.ts` にあり（`PAGE_COUNT` は現在 12）、spec もそこを読むので
  数値を直接書かない。**manifest か `generateTestBook.ts` を変えたら
  `node e2e/fixtures/generateTestBook.ts` で作り直し、PDF もコミットする**
  （`.ts` を直接実行するので Node 24 が要る）。編集の前に manifest のコメントを読むこと——
  章より先に節のページを置くと生成が落ちる、表紙に空白を入れると span が増えて選択テストの
  前提が崩れる、といった制約がそこにある。フォントは `e2e/fixtures/.cache/` へ自動ダウンロード
  （gitignore 済み）。同じ pdfkit・同じフォントなら出力はバイト単位で再現する
- **CMap を要求する 2 冊目の fixture がある**（`e2e/fixtures/cid-font-book.pdf`。
  `e2e/chatbook.spec.ts` の `a book with CID-keyed fonts renders without asking for a CMap`
  が `CID_FONT_BOOK` として読む）。`test-book.pdf` は使うグリフをすべて埋め込むので
  **`cMapUrl` が無くても白紙にならず**、フォントの `/Encoding` に predefined CMap
  （`UniJIS-UCS2-H`）を名指した本だけがあの経路を通る。**`generateCidFontBook.ts` は
  pdfkit を使わず PDF を直接組み立てる**——pdfkit は常にサブセットを埋め込み、
  predefined CMap を名指す手段が無いため。フォントは埋め込まないので、グリフは
  ブラウザのシステムフォントで描かれる。
  `cMapUrl` を外すと 2 段で落ちる: pdf.js が `cMapUrl` を名指す警告を出し、テキストが
  1 文字も取れないので `POST /api/pdf/open` が `fullText` 空を 400 で拒む
  （`src/server/routes/pdf.ts`）
- **ドラッグしたのに何も選ばれないテストに当たったら、ヘッドレス Chromium の横位置を疑う**。
  ページの `getBoundingClientRect().left` の小数部が .734375 になる位置に来ると、ボタンを
  押したままの移動に選択を伸ばさず新しいキャレットを置き直し、ドラッグが何も選ばなくなる。
  切り分けは 3 手——ページの `left` を測って小数部を見る、
  `pnpm run test:e2e --project=desktop -g "<名前>" --headed` で同じ幅を再現して通るなら実装では
  ない、ウィンドウ幅を 1px ずらす。`main` でも同じ位置なら再現するので、ビューアの作りとは
  無関係なブラウザ側の癖。**踏んだテストだけ幅を固定する**（`e2e/chatbook.spec.ts` の
  "overshooting a line…" が既定の 1280px から 1px ずらして 1281px を指定しているのがそれ。
  ほかの実ドラッグのテストは既定幅か project の `viewport` のままでよい）
- **ロケータの name は部分一致**——`getByRole("button", { name: "質問する" })` は
  「**本について質問する**」にも当たる。本全体チャットの入口を足したときに実際に踏んだ:
  質問ボックスの開閉を見ていた 1 本が「常に 1 件ある」になって落ち、**同じ名前を使っていた
  他の 8 本は入口のボタンで通ってしまい、見張りが黙って消えた**（テストは green のまま）。
  ポップオーバーやパネルの中のボタンを名指すときは `{ name: "...", exact: true }` を付ける。
  ボタンのラベルを足すときは、既存の部分一致に当たらないか `rg` で確かめる
- UI の回帰テストを足したら、**実装を壊した状態で落ちること**を必ず確認する。
  ここは「動いていないのに通る」テストが生まれやすい。例: 計測用 canvas はサイズが 0 になる
  瞬間があるため box では検出できず `display` を見る必要があった。fixture の表紙に色を敷くのも
  同じ罠で、文字が 1 つも描けなくても「白紙ではない」判定が通ってしまう（だから表紙は白地に
  文字だけで描いている）

## 実装方針

- TDD（RED→GREEN→REFACTOR）
- ロジックは DOM に依存しない純粋関数へ切り出して単体テストする
  （`keybindings.ts` / `sseParser.ts` / `isSubmitKey.ts` がその例）
- 日本語入力を壊さないこと。Enter の送信判定は `isSubmitKey` を使い、IME 変換中
  (`isComposing` / `keyCode === 229`) は送信しない
- `.cloudflare/types/index.d.ts` は `cf workers types` が `cloudflare.config.ts` から作る
  生成物（`postinstall` と `vp dev` / `vp build` が回す）。`.cloudflare/` は gitignore 済みなので
  commit しない。`cloudflare.config.ts` の bindings か `entrypoint` を変えたら `pnpm run types`
  （か `pnpm install`）で作り直す
- ビルド出力は `.cloudflare/output/v1/`（配信ファイルの `assets/` と Worker の `bundle/` が
  別ディレクトリで、ドットファイルは含まれない）。`cf deploy --prebuilt` はこの出力を読む。
  `assets.directory` は書かない——Vite のビルド出力を plugin が渡す
