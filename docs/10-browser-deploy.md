# 10. ブラウザだけでデプロイする手順（CLI を使わない）

`docs/09` は CLI（wrangler）前提。本書は **すべてダッシュボード（ブラウザ）** で
完結させる版。Cloudflare は **Workers Builds**（GitHubリポジトリを接続して自動ビルド）
を使う。

> 前提：コードは実装済み。やることは「アカウント作成・キー取得・値の貼り付け」だけ。
> 所要 60〜90分。**順番が重要**（URL が後から決まるため、最後に再デプロイする）。

---

## 環境変数の一覧（どこに入れるか）

| 変数 | 種別 | どこで取得 | 備考 |
|---|---|---|---|
| `ANTHROPIC_API_KEY` | 秘密（実行時） | Anthropic | 生成に必須 |
| `RESEND_API_KEY` | 秘密（実行時） | Resend | パスワード再設定メール。**クライアントへ出さない** |
| `MAIL_FROM` | 公開（実行時） | 自分で決める | 差出人。検証済みドメインのアドレス |
| `STRIPE_SECRET_KEY` | 秘密（実行時） | Stripe | `sk_test_...` から |
| `STRIPE_WEBHOOK_SECRET` | 秘密（実行時） | Stripe | `whsec_...`。デプロイ後に確定 |
| `NEXT_PUBLIC_APP_URL` | 公開（ビルド時＋実行時） | Cloudflare | **デプロイ後に確定**する自分のURL |
| `SEARCH_API_KEY` | 任意（実行時） | Brave | ニュース/企業名検索を使うなら |

> DB（D1）はバインディングなので環境変数に出てこない。`wrangler.jsonc` の
> `d1_databases[].database_id` に実IDを入れて commit する必要がある（§1）。

> **重要な区別：** `NEXT_PUBLIC_*` は「ビルド時」に画面へ焼き込まれる。
> Workers Builds の **Build variables** 側に入れる必要がある。
> それ以外の秘密は「実行時」に Worker が読むので **Variables and Secrets** 側に入れる。
> （`RESEND_API_KEY` など秘密は Build 側に置かない）

---

## 1. Cloudflare D1（DB）

1. [dash.cloudflare.com](https://dash.cloudflare.com) → **Storage & Databases → D1**
   → **Create database**。名前は `premeet`、ロケーションは自動（または APAC）
2. 作成後の画面に出る **Database ID** を控える。
   → `apps/web/wrangler.jsonc` の `REPLACE_WITH_D1_DATABASE_ID` に入れて commit する。
   **この値を教えてくれれば私が commit する**（Workers Builds は Git から読むため、
   ファイルに実IDが入っていないとビルドが通らない）
3. スキーマを流す：D1 の **Console** タブに `d1/migrations/0001_initial_schema.sql` の
   中身を貼って **Execute**
   - 以降マイグレーションを足したら、同じ手順で新しいファイルだけを順に流す
   - ブラウザ運用では wrangler の適用履歴が残らないので、**どこまで流したかは
     自分で記録しておく**（CLI が使えるなら `wrangler d1 migrations apply` の方が安全）

> D1 に接続文字列・APIキーは無い。ブラウザから DB を直接叩く経路が存在しないので、
> Supabase の anon key + RLS より事故が起きにくい。

### 1.5 Resend（パスワード再設定メール。必須）

Supabase Auth を廃止したので、ログインは自前のメール＋パスワード。
**「パスワードを忘れた」を成立させるためにメール送信が要る。**

1. [resend.com](https://resend.com) でアカウント作成
2. **Domains → Add Domain** で送信ドメイン（例 `nexeed-lab.com`）を追加
3. 表示された **SPF / DKIM の DNS レコード**を Cloudflare の DNS に登録
   （同じ Cloudflare 内なので、DNS タブに手で追加するだけ）→ Verify が通るまで待つ
4. **API Keys → Create API Key** → `RESEND_API_KEY`（Secret）に登録
5. 差出人 `MAIL_FROM` は `wrangler.jsonc` の `vars` に書いてある。
   自分の検証済みドメインに合わせて書き換えて commit する

> ドメイン検証を省いて `onboarding@resend.dev` のまま送ると迷惑メール判定されやすい。
> 再設定メールが届かない＝ユーザーが締め出されるので、ここは手を抜かないこと。
> 新規登録時の **3クレジット付与** はアプリ側（`/api/auth/signup`）で行う。
> 1人1回であることは台帳の部分ユニーク索引で担保している。

---

## 2. Anthropic（生成）

1. [console.anthropic.com](https://console.anthropic.com) → **Billing** で課金を有効化
2. **API Keys → Create Key** → 値を `ANTHROPIC_API_KEY` として控える
   - ⚠️ このキーは **`.env` やコードに絶対コミットしない**。控えるのは手元のメモだけ。

---

## 3. Stripe（決済）※まずテストモード

1. [dashboard.stripe.com](https://dashboard.stripe.com) 右上を **Test mode** に
2. **Developers → API keys** の **Secret key**（`sk_test_...`）→ `STRIPE_SECRET_KEY`
3. Webhook は **デプロイ後**（§5）に URL が決まってから登録する。
   （`STRIPE_WEBHOOK_SECRET` はその時に確定）

> 価格・クレジット数はコード側（`apps/web/lib/stripe.ts` の PACKS）で定義済み。
> Stripe 側に商品を作る必要はない（`mode: "payment"` の都度課金）。

---

## 4. Cloudflare 準備（KV の作成）

1. [dash.cloudflare.com](https://dash.cloudflare.com) にログイン（D1 は §1 で作成済み）
2. **Storage & Databases → KV → Create a namespace**
   - 名前：`premeet-rate-limit`（任意）
3. 作成後に表示される **Namespace ID**（英数字の長い文字列）を控える。
   → これを `apps/web/wrangler.jsonc` の `<REPLACE_WITH_KV_ID>` に入れる必要がある。
   **この値を教えてくれれば私が commit する**（Workers Builds は Git から読むため、
   ファイルに実IDが入っていないと本番でレート制限KVが繋がらない）。

---

## 5. Cloudflare Workers Builds（GitHub 接続で自動デプロイ）

1. **Workers & Pages → Create → Workers → Import a repository**（Git 接続）
   - GitHub を認可し、`oshima0627/pre-meet` を選択
2. **ビルド設定**（モノレポなので下記が肝）：
   - **Root directory**: `apps/web`
   - **Build command**: `npm run cf:build`
   - **Deploy command**: `npx wrangler deploy`
   - （`cf:build` = `opennextjs-cloudflare build`。`.open-next/worker.js` を生成する）
3. **Build variables and secrets**（＝ビルド時。`NEXT_PUBLIC_*` はここが必須）：
   - `NEXT_PUBLIC_APP_URL` … いまは仮で `https://premeet.<subdomain>.workers.dev`
     （正確な値は初回デプロイ後に判明。§6 で修正して再デプロイ）
4. **Save and Deploy**。初回ビルドが走る（数分）。
   - 失敗したらログを確認。よくある原因はモノレポの依存解決（下の「詰まったら」参照）。
5. デプロイ成功で **`https://premeet.<subdomain>.workers.dev`** が発行される。この URL を控える。

### 実行時の秘密を登録

**Workers & Pages → premeet → Settings → Variables and Secrets** で
以下を **Secret** として追加（Encrypt）：

- `ANTHROPIC_API_KEY`
- `RESEND_API_KEY`
- `STRIPE_SECRET_KEY`
- `STRIPE_WEBHOOK_SECRET`（§5.5 で確定してから）
- `NEXT_PUBLIC_APP_URL`（本番URL。実行時にも参照するため両方に入れる）
- `SEARCH_API_KEY`（任意）

追加したら **Deploy**（再デプロイで反映）。

### 5.5 Stripe Webhook を登録（URL 確定後）

1. Stripe **Developers → Webhooks → Add endpoint**
   - **Endpoint URL**: `https://premeet.<subdomain>.workers.dev/api/stripe/webhook`
   - **イベント**: `checkout.session.completed`, `charge.refunded`
2. 発行された **Signing secret**（`whsec_...`）を Cloudflare の
   `STRIPE_WEBHOOK_SECRET`（Secret）に登録 → 再デプロイ

---

## 6. デプロイ後の URL 配線（ここで整合させる）

初回デプロイで自分の URL が確定したので、仮置きを本物に直す：

1. **Cloudflare Build variables**：`NEXT_PUBLIC_APP_URL` を本番URLに更新。
   実行時 Secret 側の `NEXT_PUBLIC_APP_URL` も同じ値に揃える
   （OAuth の `redirect_uri` と Cookie の Secure 属性をこの値から決めるため）
2. **`MAIL_FROM`**（`wrangler.jsonc` の `vars`）が Resend で検証済みの
   ドメインのアドレスになっているか確認する
3. **Stripe Webhook** の URL が本番URLになっているか確認（§5.5）
4. Cloudflare で **再デプロイ**（`NEXT_PUBLIC_APP_URL` はビルド時に焼き込むため必須）

---

## 7. 動作確認（本番URLで）

1. トップで会社URLを入力 → 無料生成 → `/r/<slug>` に結果（事実 1〜4 が出る）
2. 新規登録（メール＋パスワード）→ 登録後に **3クレジット** 付与を確認
2.5 ログアウト →「パスワードをお忘れですか？」→ メールが届き、新しいパスワードで入り直せる
3. 料金ページ → テストカード `4242 4242 4242 4242`（有効期限は未来・CVC任意）で購入
   → Stripe Webhook 経由で残高が増える
4. 完全版（paid）で生成 → クレジットが 1 消費される
5. 失敗時（存在しないドメイン等）→ クレジットが返る（返金台帳）

---

## 8. Cloudflare Web Analytics に登録（アクセス解析）

無料・Cookie不要・個人を識別しないため、本サービスの方針（個人情報を扱わない）と両立する。
**Analytics → Web analytics → Add a site** から登録する。方式は2つあり、どちらか一方だけを使う。

### A. 自動計測（推奨・コード変更なし）

`nexeed-lab.com` を Cloudflare のゾーンとして運用していて、`pre-meet.nexeed-lab.com` が
プロキシ経由（オレンジクラウド）なら、Cloudflare がビーコンを自動挿入する。

1. **Add a site** → **Hostname** に `pre-meet.nexeed-lab.com` を入力
2. 自動設定（Enable automatic setup / ゾーン選択）を選んで **Done**
3. 本番URLを1回開き、数分後に **Page views** が増えることを確認

この方式のときは `CF_BEACON_TOKEN` を**設定しない**（設定すると二重計測になる）。

### B. JSスニペット（現在こちらを採用済み）

1. **Add a site** → Hostname に `pre-meet.nexeed-lab.com` → **JS Snippet** を選ぶ
2. 発行されたスニペットの `token` の値（英数字）を控える
3. `apps/web/wrangler.jsonc` の `vars` の `CF_BEACON_TOKEN` に貼る
   → commit → Workers Builds が再デプロイ
   （公開値なのでリポジトリに置いて問題ない。ダッシュボードの Plaintext 変数は
   `wrangler deploy` で消えるため、設定ファイル側に置くのが確実）
4. 本番URLを開き、HTML に `beacon.min.js` が入っていること／数分後に数値が増えることを確認

サイトを作り直してトークンが変わったら、`wrangler.jsonc` の値を差し替えて再デプロイする。

ローカルで試すだけなら `apps/web/.env.local` に `NEXT_PUBLIC_CF_BEACON_TOKEN=` を入れる。
未設定ならビーコンは一切出力されない（`apps/web/components/web-analytics.tsx`）。

---

## 詰まったら（モノレポ × OpenNext のよくある点）

- **ビルドで `@premeet/shared` / `@premeet/worker` が見つからない**
  → Root directory を `apps/web` にすると npm workspaces のリンクが切れることがある。
  その場合は Root を **リポジトリ直下**にし、Build command を
  `npm install && npm --workspace @premeet/web run cf:build`、
  Deploy command を `cd apps/web && npx wrangler deploy` に変える。
- **`D1_ERROR` / DB バインディングが undefined**
  → `wrangler.jsonc` の `database_id` が `REPLACE_WITH_D1_DATABASE_ID` のまま。§1 の実IDを commit。
  KV と違いフォールバックは無く、DB を使う画面がすべて失敗する。
- **ログイン画面でボタンを押してから0.2秒ほど固まる**
  → 仕様。パスワードから鍵を導出する計算をブラウザでやっている（docs/03）。
  無料プランの CPU 10ms に収めるための設計で、サーバー側は 1ms 未満しか使わない。
- **「登録情報の形式が不正です」と出る**
  → 古い JS がキャッシュされていて `kdfVersion` が合っていない可能性。
  ハードリロード（Ctrl+Shift+R）で直る。
- **再設定メールが届かない**
  → Resend のドメイン検証が未完了か、`MAIL_FROM` が検証済みドメイン外。
  Resend のダッシュボードで送信ログを確認する。
- **ログイン後すぐ未ログインに戻る**
  → `NEXT_PUBLIC_APP_URL` が `https://` なのに実アクセスが http（または逆）。
  Cookie の Secure 属性がこの値から決まるため、食い違うとセッションCookieが保存されない。
- **`RATE_LIMIT` KV が undefined**
  → `wrangler.jsonc` の KV id が `<REPLACE_WITH_KV_ID>` のまま。§4 の実IDを入れて commit。
  （未設定でもメモリにフォールバックするが、本番では複数インスタンス間で共有されない）
- **リサーチが「生成中」のまま終わらない / 何分待っても結果が出ない**
  → キュー `premeet-research` が未作成か、`RESEARCH_QUEUE` バインディングが無い。
  ダッシュボードの **Workers & Pages → Queues** で作成する（無料プランでも使える）。
  名前は `wrangler.jsonc` の `queues` の値と一致させること。
  なお生成を `waitUntil` に戻してはいけない。レスポンス送信後30秒で必ず殺され、
  同じ症状（`queued` のまま固まる）に戻る。
- **`NEXT_PUBLIC_*` が本番で空になる**
  → Build variables 側に入れていない（Secrets 側だけに入れると画面に焼き込まれない）。

---

## この方式の正直な注意

OpenNext + Cloudflare Workers は本来 **CLI（wrangler）前提**の作りで、Workers Builds
（ブラウザGit接続）でも動くが、モノレポの Root directory とビルド/デプロイコマンドの
組み合わせで初回に詰まりやすい。**最短で確実に動かしたい場合は Vercel**（Node ランタイム
のまま無改造、`docs/09 §7 代替`）も選択肢。レート制限KVだけ Upstash 等に差し替える。
