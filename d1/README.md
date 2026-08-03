# d1 — Cloudflare D1（SQLite）

本アプリの DB。Supabase (PostgreSQL) から移行した。設計意図は `docs/03-database.md`、
セットアップ手順は `docs/09-setup.md`（CLI）/ `docs/10-browser-deploy.md`（ブラウザ）を参照。

## ファイル

| パス | 役割 |
|---|---|
| `migrations/0001_initial_schema.sql` | 初期スキーマ。**単一の情報源**。手でSQLを流さない |
| `migrations/0002_password_auth.sql` | 認証をメール＋パスワードに変更（users 作り直し・`password_resets` 追加） |
| `check-schema.py` | 台帳SQLの原子性・冪等性を実SQLiteで検証（stdlibのみ） |

## 使い方

```bash
cd apps/web
npx wrangler d1 create premeet                      # 初回。database_id を wrangler.jsonc へ
npx wrangler d1 migrations apply premeet --local    # ローカル（next dev がこれを見る）
npx wrangler d1 migrations apply premeet --remote   # 本番
```

台帳（`credit_ledger`）まわりのSQLを変更したら必ず流す:

```bash
python3 d1/check-schema.py
```

残高不足の拒否・二重返還・Webhook再送での二重付与・自己修復の二重返金を検証する。
**ここが壊れると直接の金銭事故になる**ので、条件式を1つ削るだけでも流し直すこと。

## マイグレーションを追加するとき

`migrations/0002_xxx.sql` のように連番で足す。既存ファイルは編集しない
（適用済み環境との差分が追えなくなる）。SQLite の `ALTER TABLE` は
カラム追加・リネーム・削除のみで、型変更や制約追加はできない。制約を足す場合は
新テーブルを作って `INSERT ... SELECT` してから差し替える。

## Supabase に既存データがある場合

**このリポジトリに自動移行スクリプトは無い。** 実データに対する片道の操作なので、
移す前に必ず Supabase 側のバックアップを取ること。手順の概略:

1. Supabase の SQL Editor から各テーブルを CSV/JSON でエクスポート
2. 型を D1 の規約に合わせて変換する
   - `jsonb` / `text[]` → JSON 文字列
   - `timestamptz` → `YYYY-MM-DDTHH:MM:SS.sssZ`（UTC。書式を揃えないと期限比較が壊れる）
   - `boolean` → 0/1
3. `profiles` → `users` に入れ替える。**`id` と `email` をそのまま引き継げば**、
   `research_reports` や `credit_ledger` の `user_id` を書き換えずに済む。
   `password_hash` には検証に絶対通らないダミー（例 `migrated`）を入れておく
   （`pbkdf2c-v1$...` の形式ではないので `verifyClientKey` は必ず false を返す。
   `npm run check:kdf` でこの性質も検証している）
4. `wrangler d1 execute premeet --remote --file=...` で流し込む
5. 既存ユーザーには「パスワードを忘れた」からパスワードを設定してもらう。
   `/api/auth/forgot-password` はメールで `users` を引くだけなので、
   ダミーハッシュのままでも再設定リンクは届く

> 認証方式がメール＋パスワードなので、**旧ユーザーのメールがそのまま識別子になる**。
> Google の `sub` のような外部IDに依存しないぶん、移行は素直に通る。

### 引き継げないもの

- **セッション。** 全ユーザーが再ログイン（初回はパスワード再設定）になる
- **登録直後にメールを受け取れないユーザー。** 移行後の唯一のログイン手段が
  パスワード再設定メールなので、**Resend の送信ドメイン検証を先に済ませてから**
  移行すること。ここが未検証だと全員が締め出される
