-- ============================================================
-- 0002 認証をメール＋パスワードに変更（docs/03）
--   Google OAuth を廃止し、`users` の識別子を google_sub から email に変える。
--
--   users を作り直しているのは、SQLite の ALTER TABLE では
--   「NOT NULL UNIQUE カラムの追加・既存カラムの削除に伴う制約変更」が
--   できないため。0001 適用時点で Google ログインは一度も本番稼働して
--   おらず users は 0 行なので、退避せずに作り直してよい。
--   （データがある環境でこれを流すとユーザーが消える。運用中のDBには
--     この方法を使わないこと）
-- ============================================================

-- 子テーブル（sessions / anon_visitors / research_reports / credit_ledger /
-- payments）は users を名前で参照しているので、同名で作り直せば参照は繋がる。
-- 差し替えの一瞬だけ参照先が不在になるため FK 検査を遅延させる。
pragma defer_foreign_keys = true;

drop table users;

create table users (
  id text primary key,
  -- ログインの識別子。アプリ側で trim + 小文字化してから保存する。
  -- collate nocase は取りこぼし用の保険（正規化はアプリ側が主）
  email text not null unique collate nocase,
  -- pbkdf2-sha256$<iterations>$<salt_b64url>$<hash_b64url>
  -- iterations を値に埋めているのは、後から強度を上げても既存ハッシュを
  -- 検証し続けられるようにするため
  password_hash text not null,
  -- 自社サービス情報（US-07：切り口生成の精度を上げる）
  own_company_name text,
  own_service_summary text,
  own_target_customer text,
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- =========================================
-- パスワードリセット用トークン
-- セッションと同じく、DB に置くのは SHA-256 だけ。メールで送る生トークンは
-- 保存しない（DB が漏れても他人のパスワードを変えられないようにする）。
-- =========================================
create table password_resets (
  id text primary key,                             -- トークンの SHA-256(hex)
  user_id text not null references users(id) on delete cascade,
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  expires_at text not null,
  -- 使用済みは行を消さず記録する。「同じリンクを2回踏んだ」と
  -- 「そもそも無効なリンク」を運用時に区別できるようにするため
  used_at text
);

create index idx_password_resets_user on password_resets (user_id);
create index idx_password_resets_expires on password_resets (expires_at);
