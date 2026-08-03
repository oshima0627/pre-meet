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
| 認証 | Supabase Auth（Google + マジックリンク） | メール＋パスワードを自前実装＋`sessions` テーブル |
| ユーザー | `auth.users` + `profiles` | `users`（`email` が識別子） |
| ID 発番 | `gen_random_uuid()` | アプリ側 `crypto.randomUUID()` |
| JSON | `jsonb` / `text[]` | JSON 文字列の `TEXT`（読み出し時に zod 検証） |
| 時刻 | `timestamptz` | ISO8601(UTC, ミリ秒) の `TEXT` |
| 真偽値 | `boolean` | `INTEGER` の 0/1 |
| アクセス制御 | RLS | アプリ層（リポジトリ）で判定 |
| 原子性 | plpgsql の RPC | 単一SQL文 or `batch()` |
| 初回ボーナス | `auth.users` トリガー | 登録時にアプリで付与（同一トランザクション） |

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
| `users` | ログインユーザー。`email` が識別子。保持するのはメールとパスワードハッシュのみ |
| `sessions` | ログインセッション。id はトークンの SHA-256（生トークンは保存しない） |
| `password_resets` | 再設定トークン。同じく SHA-256 のみ。1回使い切り |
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

メール＋パスワードの自前実装。Google OAuth は採用していない。

```
新規登録  /api/auth/signup   → users を作成（email は小文字正規化）
                             → 初回ボーナス3クレジットを同一トランザクションで付与
                             → sessions に1行、Cookie(pm_session) に生トークン
                             → 匿名レポートをマージ
ログイン  /api/auth/login    → email で users を引き、ブラウザ導出の鍵を照合
再設定    /api/auth/forgot-password → password_resets に1行、Resend でリンク送信
          /api/auth/reset-password  → トークンを使い切り、password_hash 更新＋全セッション切断
```

### パスワードの保存（鍵導出はブラウザ側で行う）

**サーバーはパスワードを受け取らない。** ブラウザで PBKDF2 を回して得た
256bit の鍵を送り、サーバーはそれをソルトつきで1回ハッシュして保存する。

```
ブラウザ  PBKDF2-HMAC-SHA256(password, salt=SHA-256("premeet-kdf-v1:"+email), 600,000回)
              → 鍵(256bit) を送信
サーバー  SHA-256(ランダム16バイト ‖ 鍵) を保存
          保存形式: pbkdf2c-v<version>$<serverSalt_b64url>$<digest_b64url>
```

**なぜこうしているか。** PBKDF2 は「わざと重くする」ための処理で、
Workers 無料プランの **CPU 10ms/リクエスト** には原理的に収まらない
（実測: サーバーで 210,000 回 = 約38ms）。サーバー側で回数を削ると
ストレッチングの意味が消えるため、計算そのものを利用者の端末へ移した。

- 端末側の導出は約 130ms（実測）。ログインは頻繁ではないので許容範囲
- サーバー側の照合は **0.6ms 未満**（実測）。無料枠に十分収まる
- **防御力は落ちない。** DB が漏れても、攻撃者はパスワードを1つ推測するたびに
  60万回の導出を自分で回す必要がある。CPU を気にしなくてよい分、
  サーバー実行を前提にしたときより強い設定にできている
- サーバー側が SHA-256 1回で足りるのは、受け取る値が 256bit の高エントロピー鍵で、
  辞書攻撃もレインボーテーブルも成立しないため
- 検証は `npm run check:kdf`（実装を直接 import して往復と CPU 実測を確認する）

**ソルトをメールから決定的に作っている理由。** ログイン前にサーバーへ
「このアドレスのソルトは？」と聞く窓口を作ると、それが登録済みアドレスの
洗い出しに使われる。メールから導出すれば問い合わせ不要で済む。
（再設定画面だけはメールを知らないので、トークンから引いて画面に渡している。
読み取りのみでトークンは消費しない）

**メールの正規化はクライアントとサーバーで必ず一致させること。**
`trim` + 小文字化がズレるとソルトが変わり、正しいパスワードでもログインできなくなる。
両者は `lib/password-kdf.ts` の `normalizeEmail` を共有している。

### この方式の代償

- **JavaScript が必須。** 無効だとログイン・登録ができない
- **サーバーがパスワード長を検証できない。** 「8文字以上」はブラウザ側の助言に留まる。
  細工すれば短いパスワードも登録できるが、被害を受けるのは本人のアカウントだけで、
  他人への攻撃には使えない（オンライン推測はレート制限で抑えている。docs/04）
- **鍵は転送中パスワードと等価。** TLS が破られれば再利用できるが、
  生パスワードを送る場合と危険度は変わらない（悪化はしていない）

### 反復回数を上げたくなったら

保存値に `v<version>` を埋めてあるので、既存ユーザーを壊さずに移行できる。

1. `password-kdf.ts` に v2 のパラメータを足し、`KDF_VERSION` は v1 のまま置く
2. 移行期間中はクライアントが v1 と v2 の両方の鍵を送る。サーバーは
   保存済みの版で照合し、成功したら v2 で保存し直す
3. 全員が v2 になったら `KDF_VERSION` を 2 にして v1 を削除する

### トークンの扱い

セッションと再設定トークンは、どちらも **Cookie / メールに生の値、DB には SHA-256 だけ**を置く。
DB が漏れても他人になりすませない・パスワードを変えられないようにするため。

再設定は次の性質を持たせている（`consumePasswordReset` が1つの `batch()` で担保）。

- 1回だけ使える（`used_at` を倒せたかどうかが成否）
- 期限切れは無効（30分）
- 成功すると、その利用者の**既存セッションを全て切る**（乗っ取られていた場合に相手を残さない）
- 成功すると、同じ利用者の**他の未使用トークンも無効化**する（古いメールのリンクを生かさない）

### 既知の弱点

**メールアドレスの到達確認をしていない。** 登録時に確認メールを送っていないため、
他人のアドレスでの登録を防げず、初回ボーナス3クレジット目当ての連続登録も
IP 単位のレート制限（1日3件）だけで抑えている。本来の解は登録時のメール確認。
Resend を入れた今は実装可能なので、有料転換が動き出す前に入れる（docs/06）。

---

## 匿名 → ログイン時のマージ

```sql
-- batch()（=1トランザクション）で実行する
update research_reports set user_id = ? where anon_id = ? and user_id is null;
update anon_visitors set merged_to_user_id = ? where id = ?;
```

「無料で作った結果を残したいからログインする」という導線になるため、
**マージ機能は転換率に直結する。MVPから入れること。**
