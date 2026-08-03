# 09. セットアップ・デプロイ手順

Phase 1 の実装済みコードを、実サービスに接続して動かすための手順。
コード側は完成しているので、以下は主に「アカウント作成・キー取得・環境変数設定」。

## 全体像

```
ブラウザ ─▶ Next.js（apps/web：画面＋API route＝BFF）
                 ├─ Cloudflare D1（DB）      ← マイグレーション適用が必要
                 ├─ Google OAuth（ログイン）  ← クライアントID/シークレット
                 ├─ Anthropic（生成）        ← APIキー
                 ├─ Stripe（決済）           ← キー＋Webhook登録
                 └─ Brave Search（任意/ニュース）
```

---

## 1. Cloudflare D1

```bash
cd apps/web
npx wrangler login
npx wrangler d1 create premeet
```

1. 出力された `database_id` を `apps/web/wrangler.jsonc` の
   `d1_databases[0].database_id`（`REPLACE_WITH_D1_DATABASE_ID`）に貼る
2. マイグレーションを適用する
   ```bash
   npx wrangler d1 migrations apply premeet --local    # ローカル開発用
   npx wrangler d1 migrations apply premeet --remote   # 本番
   ```
3. スキーマは `d1/migrations/` が単一の情報源。手で SQL を流さない
   （適用済みかどうかを wrangler が追跡できなくなる）

> D1 はバインディングで繋がるので接続文字列やキーは不要。ブラウザから DB を
> 直接叩く経路が存在しないぶん、Supabase の anon key + RLS より事故が起きにくい。

> クレジット台帳の SQL を触ったときは `python3 d1/check-schema.py` を流す
> （残高不足の拒否・二重返還・Webhook 再送を実 SQLite で検証する）。

## 1-2. Google OAuth（ログイン）

[Google Cloud Console](https://console.cloud.google.com) → 「APIとサービス」→「認証情報」

1. OAuth 同意画面を設定（外部／公開）。要求するスコープは `openid` と `email` のみ
2. 「認証情報を作成」→「OAuth 2.0 クライアント ID」→ 種類は **ウェブアプリケーション**
3. **承認済みのリダイレクト URI** に以下を両方登録する
   - `http://localhost:3000/auth/callback`
   - `https://<本番URL>/auth/callback`
4. クライアント ID / シークレットを `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` に

> リダイレクト URI は `NEXT_PUBLIC_APP_URL` から組み立てる。値がズレると
> Google 側で `redirect_uri_mismatch` になるので必ず一致させること。
> 初回ログイン時の3クレジット付与はアプリ側（`/auth/callback`）で行う。

## 2. Anthropic

- [console.anthropic.com](https://console.anthropic.com) で `ANTHROPIC_API_KEY` を発行（課金有効化）

## 3. Stripe

1. [dashboard.stripe.com](https://dashboard.stripe.com)（まずテストモード）で `STRIPE_SECRET_KEY`
2. Webhook を登録（Developers → Webhooks → Add endpoint）
   - URL: `https://<本番URL>/api/stripe/webhook`
   - イベント: `checkout.session.completed`, `charge.refunded`
   - 署名シークレット `whsec_...` を `STRIPE_WEBHOOK_SECRET` に
3. ローカル検証は Stripe CLI: `stripe listen --forward-to localhost:3000/api/stripe/webhook`

## 4. （任意）Brave Search

- 企業名入力・ニュース収集を使うなら [brave.com/search/api](https://brave.com/search/api/) で `SEARCH_API_KEY`

## 5. 環境変数

`apps/web/.env.example` を `apps/web/.env.local` にコピーして各値を記入。
（一覧はそのファイル参照）

## 6. ローカル起動

```bash
npm install
cd apps/web
npx wrangler d1 migrations apply premeet --local   # 初回のみ
npm run dev                  # http://localhost:3000
```

動作確認の順序:
1. トップでURLを入れて無料生成 → `/r/<slug>` に結果
2. ログイン（Google） → 3クレジット付与を確認
3. 料金ページ → テストカード（4242 4242 4242 4242）で購入 → Webhook で残高反映
4. 完全版（paid）で生成 → クレジット消費

## 7. デプロイ（Cloudflare Workers / OpenNext）

本アプリは `@opennextjs/cloudflare` で **Cloudflare Workers**（`nodejs_compat`）に載せる。
API route の `runtime='nodejs'` のまま動く（Edge 書き換え不要）。`opennextjs-cloudflare build`
の成功は確認済み。

### 手順

```bash
cd apps/web
npx wrangler login                          # Cloudflare 認証

# D1 を作成して database_id を wrangler.jsonc に貼り、スキーマを適用する（手順1）
npx wrangler d1 create premeet
npx wrangler d1 migrations apply premeet --remote

# レート制限用の共有KVを作成し、出力された id を wrangler.jsonc の
# kv_namespaces[].id（<REPLACE_WITH_KV_ID>）に貼る
npx wrangler kv namespace create RATE_LIMIT

# シークレットを登録（本番）。値は docs/09 の各サービスで取得したもの
npx wrangler secret put ANTHROPIC_API_KEY
npx wrangler secret put GOOGLE_CLIENT_ID
npx wrangler secret put GOOGLE_CLIENT_SECRET
npx wrangler secret put STRIPE_SECRET_KEY
npx wrangler secret put STRIPE_WEBHOOK_SECRET
npx wrangler secret put NEXT_PUBLIC_APP_URL
npx wrangler secret put SEARCH_API_KEY       # 任意

npm run cf:deploy                            # build → deploy
# ローカルで Workers 実行を確認: npm run cf:preview
```

- `wrangler.jsonc` … Worker 名・`nodejs_compat`・D1（`DB`）と KV（`RATE_LIMIT`）のバインディング
- `open-next.config.ts` … OpenNext 既定構成
- `lib/cf.ts` … 実行時に `env.RATE_LIMIT` を取り出し `getKv()` へ渡す（本番で共有KVが効く）

### 生成の非同期化（本番前に推奨）

Worker には実行時間の上限がある。最大90秒のインライン生成は超過しうるので、
docs/02 通り **Queues** で非同期化するのが安全:
`/api/research` はジョブ投入だけ → 消費 Worker が生成 → クライアントは `/api/status` を
ポーリング。まず動作確認はインラインでも可。

### 代替: Vercel

D1 はバインディング前提なので、Cloudflare 外に置くなら
`ReportRepo` / `AuthRepo` を別 DB（Turso 等の SQLite 互換や Postgres）で実装し直す。
レート制限KVも Upstash Redis 等で `KvStore`（get/put）を実装して `getKv()` に差し替える。
インターフェースは `apps/worker/src/db/` にまとまっているので、差し替え点はそこだけ。

## 8. リリース前チェック（docs/07）

- [ ] 特商法ページの事業者情報を記入（現状プレースホルダ）
- [ ] 利用規約・プライバシーの最終確認
- [ ] robots 尊重の実挙動確認、`/bot` ページ
- [ ] Phase 0 の精度採点（`npm run verify:batch` を実キーで10社）
- [ ] 問い合わせ窓口（削除要請の受付）
