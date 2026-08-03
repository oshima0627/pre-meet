# 09. セットアップ・デプロイ手順

Phase 1 の実装済みコードを、実サービスに接続して動かすための手順。
コード側は完成しているので、以下は主に「アカウント作成・キー取得・環境変数設定」。

## 全体像

```
ブラウザ ─▶ Next.js（apps/web：画面＋API route＝BFF）
                 ├─ Cloudflare D1（DB）      ← マイグレーション適用が必要
                 ├─ Resend（再設定メール）    ← APIキー＋送信ドメイン検証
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

## 1-2. Resend（パスワード再設定メール）

認証はメール＋パスワードの自前実装。**「パスワードを忘れた」を成立させるために
メール送信が要る**ので、Resend を設定する。

1. [resend.com](https://resend.com) でアカウント作成
2. **Domains** で送信ドメイン（例 `nexeed-lab.com`）を追加し、表示された
   DNS レコード（SPF / DKIM）を Cloudflare の DNS に登録して検証を通す
3. **API Keys** でキーを発行 → `RESEND_API_KEY`
4. 差出人を `MAIL_FROM` に設定（例 `PreMeet <noreply@nexeed-lab.com>`）。
   検証済みドメインのアドレスであること

> 未設定でもログイン・新規登録は動くが、再設定リンクだけが送れなくなる
> （＝パスワードを忘れたユーザーが締め出される）。本番前に必ず通すこと。
> 送信ドメインの検証を省いて `onboarding@resend.dev` のまま運用すると
> 迷惑メール判定されやすく、実運用に耐えない。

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

> **Workers 無料プランのまま動く設計にしてある。** パスワードの鍵導出は
> ブラウザ側で行い、サーバーは 1ms 未満しか CPU を使わない（docs/03）。
> `npm run check:kdf` で往復と実測コストを確認できる。

動作確認の順序:
1. トップでURLを入れて無料生成 → `/r/<slug>` に結果
2. 新規登録（メール＋パスワード） → 3クレジット付与を確認
2.5 ログアウト → 「パスワードをお忘れですか？」→ メールが届き、再設定できる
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

# リサーチ生成のジョブキュー（無料プランでも使える）。名前は wrangler.jsonc の
# queues.producers[].queue と一致させること。これが無いとデプロイに失敗する
npx wrangler queues create premeet-research

# シークレットを登録（本番）。値は docs/09 の各サービスで取得したもの
npx wrangler secret put ANTHROPIC_API_KEY
npx wrangler secret put RESEND_API_KEY
npx wrangler secret put STRIPE_SECRET_KEY
npx wrangler secret put STRIPE_WEBHOOK_SECRET
npx wrangler secret put NEXT_PUBLIC_APP_URL
npx wrangler secret put SEARCH_API_KEY       # 任意

npm run cf:deploy                            # build → deploy
# ローカルで Workers 実行を確認: npm run cf:preview
```

- `wrangler.jsonc` … Worker 名・`nodejs_compat`・D1（`DB`）/ KV（`RATE_LIMIT`）/
  Queue（`RESEARCH_QUEUE`）のバインディング
- `custom-worker.ts` … Worker のエントリ。OpenNext の fetch ハンドラに Queue
  コンシューマを足している（`main` はここを指す）
- `open-next.config.ts` … OpenNext 既定構成
- `lib/cf.ts` … 実行時に `env.RATE_LIMIT` / `env.RESEARCH_QUEUE` を取り出す

### 生成の非同期化（実装済み・必須）

生成は **Cloudflare Queues** 経由で走る。`/api/research` はジョブ投入だけを行い、
コンシューマ（`custom-worker.ts` の `queue()` → `handleResearchJob`）が生成する。
クライアントは `/api/status/[slug]` をポーリングして完了を待つ。

これは最適化ではなく前提条件。`ctx.waitUntil()` は**レスポンス送信後30秒**しか
実行を延長しないため、収集＋Stage1＋Stage2（実測で1.5〜3分）は必ず途中で殺され、
レポートが `queued` のまま残る。Queue コンシューマはリクエストのライフサイクルから
独立して走るのでこの制限を受けない。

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
