-- ============================================================
-- 0001 初期スキーマ（D1 / SQLite 版。docs/03）
--   設計方針は Postgres 版から不変:
--   - 匿名利用を前提。user_id は nullable、匿名は anon_visitors で識別
--   - 個人情報は持たない（氏名・所属・名刺情報のカラムは作らない）
--   - クレジットは残高カラムではなく台帳(ledger)方式。増減履歴を追える
--
--   SQLite への読み替え規約（全テーブル共通）:
--   - UUID は DB 側で発番できないためアプリ側 crypto.randomUUID() で入れる TEXT
--   - jsonb / text[] は JSON 文字列の TEXT。読み出し時に必ず zod で検証する
--   - timestamptz は ISO8601(UTC, ミリ秒つき) の TEXT。全経路で同一書式に
--     揃えているため、辞書順比較がそのまま時刻比較になる
--   - boolean は INTEGER の 0/1
-- ============================================================

-- =========================================
-- ユーザー
-- Supabase Auth を廃止したので、認証主体もこのテーブルが持つ
-- （旧 auth.users + profiles の統合）。
-- 保持するのは Google の不変ID(sub)とメールのみ。氏名・アイコンは保存しない
-- （個人情報を扱わない方針。CLAUDE.md）。
-- =========================================
create table users (
  id text primary key,
  -- Google アカウントの一意ID。メール変更で別人扱いにならないよう、
  -- ログイン時の突合はメールではなく必ずこちらで行う
  google_sub text not null unique,
  email text,
  -- 自社サービス情報（US-07：切り口生成の精度を上げる）
  own_company_name text,
  own_service_summary text,
  own_target_customer text,
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- =========================================
-- ログインセッション
-- Supabase の JWT セッションの代替。Cookie には生トークンを入れ、
-- DB には SHA-256 ハッシュだけを置く（DB が漏れてもセッションを
-- 復元できないようにするため）。
-- =========================================
create table sessions (
  id text primary key,                             -- セッショントークンの SHA-256(hex)
  user_id text not null references users(id) on delete cascade,
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  expires_at text not null
);

create index idx_sessions_user on sessions (user_id);
-- 期限切れの一括掃除用（読み取り時の遅延削除だけだと未アクセス分が残るため）
create index idx_sessions_expires on sessions (expires_at);

-- =========================================
-- 匿名利用者（ログイン前）
-- Cookie に保存した UUID で識別する
-- =========================================
create table anon_visitors (
  id text primary key,
  merged_to_user_id text references users(id) on delete set null,
  first_seen_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  last_seen_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- =========================================
-- 企業（ドメイン単位でキャッシュする）
-- =========================================
create table companies (
  id text primary key,
  domain text not null unique,               -- 例: example.co.jp（正規化済み）
  name text,
  facts text,                                -- Stage1 出力の JSON 文字列
  facts_generated_at text,
  source_urls text,                          -- 収集元URLの JSON 配列文字列
  crawl_blocked integer not null default 0,  -- robots.txt で禁止された
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

create index idx_companies_facts_generated_at on companies (facts_generated_at);

-- =========================================
-- リサーチレポート（生成物）
-- =========================================
create table research_reports (
  id text primary key,
  slug text not null unique,                 -- 共有URL用の短い識別子
  company_id text not null references companies(id) on delete cascade,

  user_id text references users(id) on delete set null,
  anon_id text references anon_visitors(id) on delete set null,

  tier text not null default 'free',         -- free / paid
  status text not null default 'queued',     -- queued/collecting/generating/done/failed
  error_code text,                           -- ROBOTS_BLOCKED / FETCH_FAILED / THIN_CONTENT / AI_FAILED

  -- 生成結果（JSON 文字列）
  facts text,                                -- セクション1〜4
  hypothesis text,                           -- セクション5〜8（paidのみ）

  -- 自社情報のスナップショット（生成時点の値を保持）
  own_context text,

  -- 計測用
  model_stage1 text,
  model_stage2 text,
  input_tokens integer,
  output_tokens integer,
  cost_usd real,
  duration_ms integer,

  is_public integer not null default 0,      -- 共有リンクを有効化したか
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  completed_at text,

  -- 匿名かログインユーザーのどちらかは必ず存在する
  constraint owner_required check (user_id is not null or anon_id is not null)
);

create index idx_reports_user on research_reports (user_id, created_at desc);
create index idx_reports_anon on research_reports (anon_id, created_at desc);
create index idx_reports_status on research_reports (status);
-- 「同一ドメイン・同一tierの直近doneを探す」キャッシュ検索の主経路
create index idx_reports_cache_lookup
  on research_reports (company_id, tier, status, completed_at desc);

-- =========================================
-- クレジット台帳
-- 残高 = sum(amount)。カラムで持たない
-- =========================================
create table credit_ledger (
  id text primary key,
  user_id text not null references users(id) on delete cascade,
  amount integer not null,                   -- 購入は正、消費は負
  reason text not null,                      -- purchase/consume/refund/bonus
  report_id text references research_reports(id) on delete set null,
  -- 二重付与の防止キー。Postgres 版は payment_intent に頼っていたが、
  -- payment_intent が null の決済では冪等にならなかったため、Checkout の
  -- session_id（必ず存在し決済ごとに一意）を冪等キーに変更した
  stripe_session_id text,
  stripe_payment_intent_id text,
  expires_at text,                           -- 購入・ボーナスのみ設定（docs/07）
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

create index idx_ledger_user on credit_ledger (user_id, created_at desc);
-- 残高計算（user_id + 有効期限）で毎回走るのでカバリング気味に張る
create index idx_ledger_balance on credit_ledger (user_id, expires_at);
-- 同一レポートへの二重返還を防ぐ（refund は report ごとに1回）
create unique index idx_ledger_refund_once on credit_ledger (report_id, reason)
  where report_id is not null and reason = 'refund';
-- 同一決済の二重付与を防ぐ
create unique index idx_ledger_session on credit_ledger (stripe_session_id)
  where stripe_session_id is not null;
-- 初回ボーナスは1人1回（Postgres 版の auth.users トリガーの代替。
-- トリガーが使えないぶん、一意制約で「1人1回」を DB 側に固定する）
create unique index idx_ledger_bonus_once on credit_ledger (user_id, reason)
  where reason = 'bonus';

-- =========================================
-- Stripe 決済履歴
-- =========================================
create table payments (
  id text primary key,
  user_id text not null references users(id) on delete cascade,
  stripe_session_id text not null unique,
  stripe_payment_intent_id text,
  amount_jpy integer not null,
  credits integer not null,
  status text not null default 'pending',    -- pending/paid/failed/refunded
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

create index idx_payments_intent on payments (stripe_payment_intent_id);

-- =========================================
-- 生成イベントログ（KPI計測用）
-- =========================================
create table events (
  id integer primary key autoincrement,
  name text not null,          -- view_lp / submit_url / view_report / click_unlock / purchase
  anon_id text,
  user_id text,
  props text,                  -- JSON 文字列
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

create index idx_events_name on events (name, created_at desc);
