# d1 — Cloudflare D1（SQLite）

本アプリの DB。Supabase (PostgreSQL) から移行した。設計意図は `docs/03-database.md`、
セットアップ手順は `docs/09-setup.md`（CLI）/ `docs/10-browser-deploy.md`（ブラウザ）を参照。

## ファイル

| パス | 役割 |
|---|---|
| `migrations/` | スキーマ。**単一の情報源**。手でSQLを流さない |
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
3. `profiles` → `users` に入れ替える。**`google_sub` は Supabase の
   `auth.identities`（`provider='google'` の行の `provider_id`）から取る**。
   `id` をそのまま引き継げば、`research_reports` や `credit_ledger` の
   `user_id` を書き換えずに済む
4. `wrangler d1 execute premeet --remote --file=...` で流し込む

### 引き継げないもの

- **マジックリンクのみで登録したユーザー。** Google の `sub` を持たないため
  `users` に載せられない。同じメールで Google ログインすると **別アカウント**
  （新しい `id`）になり、過去のレポートとクレジット残高は引き継がれない。
  該当ユーザーがいる場合は、移行前に案内するか、メール一致で `google_sub` を
  後から埋める運用（初回ログイン時に既存 `users` 行へ結び付ける）を足す必要がある
- **セッション。** 全ユーザーが再ログインになる
