# 03. データベース設計（Cloudflare D1 / SQLite）

## 設計方針

- **匿名利用を前提にする。** `user_id` は nullable。匿名は `anon_id`（Cookie由来のUUID）で紐づけ、後からログイン時にマージする
- **個人情報を持たない。** 氏名・所属・名刺情報は一切カラムを作らない
- クレジットは残高カラムではなく **台帳（ledger）方式**。増減の履歴が追えないと返金対応が破綻する

**スキーマの単一の情報源は `d1/migrations/*.sql`。** この文書は設計意図を説明するもので、
DDL を二重管理しない。

---

## Supabase(PostgreSQL) からの移行で変わったこと

| 項目 | 旧（Supabase） | 現（D1 / SQLite） |
|---|---|---|
| 認証 | Supabase Auth（Google + マジックリンク） | Google OAuth を自前実装＋`sessions` テーブル |
| ユーザー | `auth.users` + `profiles` | `users`（`google_sub` が識別子） |
| ID 発番 | `gen_random_uuid()` | アプリ側 `crypto.randomUUID()` |
| JSON | `jsonb` / `text[]` | JSON 文字列の `TEXT`（読み出し時に zod 検証） |
| 時刻 | `timestamptz` | ISO8601(UTC, ミリ秒) の `TEXT` |
| 真偽値 | `boolean` | `INTEGER` の 0/1 |
| アクセス制御 | RLS | アプリ層（リポジトリ）で判定 |
| 原子性 | plpgsql の RPC | 単一SQL文 or `batch()` |
| 初回ボーナス | `auth.users` トリガー | ログイン確立時にアプリで付与 |

### RLS が無いことをどう埋めているか

D1 にはRLSが無い。ただし旧構成でも **書き込みと大半の読み取りは service_role
（RLSバイパス）** で行い、実効的な防御はアプリ層の判定だった。移行後もこの層を
そのまま維持している。

- レポート閲覧は `getReportBySlug` が「公開 or 所有者本人」以外に `null` を返す
  （スラッグ総当たりで他人の有料仮説・`own_context` を読まれないため）
- 残高・履歴はセッションから解決した `user_id` だけを引数にする。
  クライアントから `user_id` を受け取る経路を作らない
- D1 バインディングはサーバー（Worker）にしか存在しないため、
  ブラウザから DB を直接叩く経路がそもそも無い

### 時刻の扱い

全経路で `YYYY-MM-DDTHH:MM:SS.sssZ`（UTC）に統一している。
SQLite の既定値 `strftime('%Y-%m-%dT%H:%M:%fZ','now')` とアプリ側の
`new Date().toISOString()` が同一書式なので、**辞書順比較がそのまま時刻比較**になる。
書式を変えると `expires_at > ?` などの比較が静かに壊れるので変えないこと。

---

## テーブル

| テーブル | 役割 |
|---|---|
| `users` | ログインユーザー。`google_sub` が識別子。保持するのは sub とメールのみ |
| `sessions` | ログインセッション。id はトークンの SHA-256（生トークンは保存しない） |
| `anon_visitors` | 未ログイン利用者（Cookie の UUID） |
| `companies` | ドメイン単位の会社キャッシュ（Stage1 の facts） |
| `research_reports` | 生成物。`owner_required` で user か anon のどちらかを必須にする |
| `credit_ledger` | クレジット台帳。残高 = `sum(amount)` |
| `payments` | Stripe 決済履歴 |
| `events` | KPI 計測 |

`profiles` は `users` に統合した。Supabase Auth の `auth.users` が無くなったため、
認証主体とアプリのユーザーを分ける理由がなくなったのが理由。

---

## クレジット消費（原子的に処理する）

残高チェックと消費を分けると二重消費が起きる。plpgsql の RPC は使えないので、
**「読んでから書く」を1文の条件つき INSERT に畳んで**原子性を担保する。
SQLite は1文を単一トランザクションで実行するため、同時リクエストでも二重消費しない。

```sql
insert into credit_ledger (id, user_id, amount, reason, report_id, created_at)
select ?, ?, ?, 'consume', ?, ?
 where (select coalesce(sum(amount), 0) from credit_ledger
         where user_id = ? and (expires_at is null or expires_at > ?)) >= ?
```

`meta.changes > 0` が「消費できた」の答えになる。残高不足なら 0 行で、台帳は汚れない。

返還（`refundCredit`）も同じ形。`not exists`（同一レポートの refund 済み）と
`exists`（consume 済み）を条件に入れて、二重返還と「消費していないレポートへの返還」を
1文で防ぐ。**生成失敗時は必ず返還を呼ぶこと。** docs/02 のエラーハンドリング方針を参照。

### 複数文が必要な場合

D1 に対話的トランザクションは無いが `batch()` は1トランザクションで実行される。
決済付与・返金反映・匿名マージ・ユーザー作成＋初回ボーナスはすべて `batch()` に入れる。
`batch()` の中では「前の文が何行変えたか」を条件にできないので、
**各文を自己完結した条件つきSQLとして書き、順序に意味を持たせる**
（例：返金は「台帳へマイナス計上 → payments を refunded に遷移」の順。逆順だと
台帳側の条件が外れて計上されない）。

### DB 側の保険

アプリ側の条件式だけに頼らず、部分ユニーク索引でも二重計上を止めている。

- `(report_id, reason) where reason='refund'` — 1レポート1返還
- `(stripe_session_id) where not null` — 1決済1付与
- `(user_id, reason) where reason='bonus'` — 初回ボーナスは1人1回

旧 Postgres 版の冪等キーは `stripe_payment_intent_id` だったが、
`payment_intent` が null の決済では冪等にならなかった。
Checkout の `session_id`（必ず存在し決済ごとに一意）に変更している。

### 検証

これらの性質は `python3 d1/check-schema.py` で実 SQLite に対して検証できる
（残高不足の拒否・二重返還・Webhook 再送・自己修復の二重返金など）。
台帳まわりのSQLを触ったら必ず流すこと。

---

## 認証（Supabase Auth の代替）

```
ブラウザ ──/api/auth/google──▶ state+PKCE verifier を Cookie(pm_oauth) に置く
                              └─▶ Google の同意画面へリダイレクト
Google ────/auth/callback────▶ state 照合 → コード交換（client_secret + verifier）
                              → id_token の iss/aud/exp を検証
                              → users を upsert（初回のみボーナス3クレジット）
                              → sessions に1行、Cookie(pm_session) に生トークン
                              → 匿名レポートをマージ → 戻り先へ
```

- セッショントークンは32バイト乱数。**DB には SHA-256 だけ**を保存する
  （DB が漏れてもセッションを復元できない）
- `id_token` の署名検証を省いているのは、Google のトークンエンドポイントから
  TLS + `client_secret` 認証で直接受け取っているため（OIDC Core 3.1.3.7 の例外）。
  第三者経由で受け取った JWT に同じ扱いをしてはいけない
- 戻り先（`next`）は自サイト内の絶対パスのみ許可する（オープンリダイレクト対策）
- 有効期限は30日。読み取り時に期限切れなら行を消す

---

## 匿名 → ログイン時のマージ

```sql
-- batch()（=1トランザクション）で実行する
update research_reports set user_id = ? where anon_id = ? and user_id is null;
update anon_visitors set merged_to_user_id = ? where id = ?;
```

「無料で作った結果を残したいからログインする」という導線になるため、
**マージ機能は転換率に直結する。MVPから入れること。**
