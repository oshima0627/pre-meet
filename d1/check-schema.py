"""D1 移行の SQL を実 SQLite で検証する（構文＋クレジット台帳の原子性/冪等性）。

D1 は SQLite なので、スキーマと台帳操作の意味論はここで確認できる。
（D1 固有の batch トランザクションは python 側の明示 BEGIN で代用する）
"""
import sqlite3, uuid, datetime, sys, pathlib

def now():
    return datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%S.') + \
        f"{datetime.datetime.now(datetime.timezone.utc).microsecond // 1000:03d}Z"

db = sqlite3.connect(':memory:')
db.execute('PRAGMA foreign_keys = ON')
for migration in sorted(pathlib.Path('d1/migrations').glob('*.sql')):
    # encoding を明示する。既定はロケール依存で、Windows(cp932) だと
    # 移行ファイル中の日本語コメントで UnicodeDecodeError になり検証自体が走らない
    db.executescript(migration.read_text(encoding='utf-8'))
    print(f'OK: {migration.name} 適用')

# DB 既定値とアプリ発番の時刻書式が一致するか（辞書順比較の前提）
db.execute("insert into users (id, email, password_hash) values ('u-fmt','fmt@example.com','x')")
default_ts = db.execute("select created_at from users where id='u-fmt'").fetchone()[0]
app_ts = now()
assert len(default_ts) == len(app_ts) and default_ts.endswith('Z'), (default_ts, app_ts)
print(f'OK: 時刻書式が一致 (DB={default_ts} / app={app_ts})')
db.execute("delete from users where id='u-fmt'")

UID = 'user-1'
db.execute("insert into users (id, email, password_hash) values (?,?,?)",
           (UID, 'a@example.com', 'pbkdf2-sha256$210000$c2FsdA$aGFzaA'))

BALANCE = """select coalesce(sum(amount), 0) from credit_ledger
             where user_id = ? and (expires_at is null or expires_at > ?)"""

def balance():
    return db.execute(BALANCE, (UID, now())).fetchone()[0]

def consume(report_id, amount=1):
    cur = db.execute(
        f"""insert into credit_ledger (id, user_id, amount, reason, report_id, created_at)
            select ?, ?, ?, 'consume', ?, ?
             where ({BALANCE}) >= ?""",
        (str(uuid.uuid4()), UID, -amount, report_id, now(), UID, now(), amount))
    return cur.rowcount > 0

def refund(report_id, amount=1):
    cur = db.execute(
        """insert into credit_ledger (id, user_id, amount, reason, report_id, created_at)
           select ?, ?, ?, 'refund', ?, ?
            where exists (select 1 from credit_ledger
                           where report_id = ? and reason = 'consume' and user_id = ?)
              and not exists (select 1 from credit_ledger
                               where report_id = ? and reason = 'refund')""",
        (str(uuid.uuid4()), UID, amount, report_id, now(), report_id, UID, report_id))
    return cur.rowcount > 0

# --- 初回ボーナス（auth.users トリガーの代替） ---
def signup(email, user_id, credits=3):
    """createUserWithSignupBonus と同じ2文。users が増えたかで成否を判定する。"""
    exp = '2099-01-01T00:00:00.000Z'
    with db:
        cur_user = db.execute(
            "insert or ignore into users (id, email, password_hash, created_at) values (?,?,?,?)",
            (user_id, email, 'hash', now()))
        db.execute(
            """insert or ignore into credit_ledger (id, user_id, amount, reason, expires_at, created_at)
               select ?, ?, ?, 'bonus', ?, ?
                where exists (select 1 from users where id = ? and email = ?)""",
            (str(uuid.uuid4()), user_id, credits, exp, now(), user_id, email))
        return cur_user.rowcount > 0

# UID は既に作成済みなのでボーナスだけ付ける（上の users insert は空振りする）
db.execute("""insert or ignore into credit_ledger (id, user_id, amount, reason, expires_at, created_at)
              values (?,?,?, 'bonus', ?, ?)""",
           (str(uuid.uuid4()), UID, 3, '2099-01-01T00:00:00.000Z', now()))
try:
    db.execute("""insert into credit_ledger (id, user_id, amount, reason, expires_at, created_at)
                  values (?,?,?, 'bonus', ?, ?)""",
               (str(uuid.uuid4()), UID, 3, '2099-01-01T00:00:00.000Z', now()))
    sys.exit('NG: 初回ボーナスが2回付いた')
except sqlite3.IntegrityError:
    pass
assert balance() == 3, balance()
print('OK: 初回ボーナスは1人1回のみ（部分ユニーク索引）')

# メール重複した登録が、既存アカウントにボーナスを付けてしまわないこと
before = balance()
assert signup('a@example.com', 'someone-else') is False, 'メール重複で登録できてしまった'
assert balance() == before, 'メール重複時に既存アカウントへボーナスが付いた'
assert db.execute("select count(*) from users where id='someone-else'").fetchone()[0] == 0
print('OK: メール重複の登録は既存アカウントに一切触れない')

# --- レポート行を用意 ---
db.execute("insert into companies (id, domain) values ('c1','example.com')")
for slug in ('r1', 'r2', 'r3', 'r4'):
    db.execute("""insert into research_reports (id, slug, company_id, tier, user_id, status)
                  values (?,?, 'c1', 'paid', ?, 'queued')""", (slug, slug, UID))

# --- 消費：残高の範囲でだけ通る ---
assert consume('r1') and consume('r2') and consume('r3'), '残高内の消費が通らない'
assert balance() == 0, balance()
assert consume('r4') is False, '残高0で消費できてしまった'
assert balance() == 0, '失敗した消費が台帳を汚した'
print('OK: 残高不足の消費を単一SQLで拒否（残高チェックと書き込みが原子的）')

# --- 返還：1レポート1回、消費実績が必要 ---
assert refund('r1') is True
assert refund('r1') is False, '二重返還された'
assert balance() == 1, balance()
assert refund('r4') is False, '消費していないレポートに返還された'
print('OK: 返還は1レポート1回・消費実績が前提')

# 部分ユニーク索引が最後の砦として効くか（アプリ条件を迂回しても弾く）
try:
    db.execute("""insert into credit_ledger (id, user_id, amount, reason, report_id, created_at)
                  values (?,?,?,'refund',?,?)""", (str(uuid.uuid4()), UID, 1, 'r1', now()))
    sys.exit('NG: 二重返還が索引で弾かれなかった')
except sqlite3.IntegrityError:
    print('OK: 二重返還を部分ユニーク索引でも拒否')

# --- Stripe 購入付与（batch = 1トランザクション相当） ---
def grant(session_id, credits=10, intent=None):
    with db:
        db.execute("""insert or ignore into payments
                        (id,user_id,stripe_session_id,stripe_payment_intent_id,amount_jpy,credits,status,created_at)
                      values (?,?,?,?,?,?, 'paid', ?)""",
                   (str(uuid.uuid4()), UID, session_id, intent, 980, credits, now()))
        cur = db.execute("""insert or ignore into credit_ledger
                              (id,user_id,amount,reason,stripe_session_id,stripe_payment_intent_id,expires_at,created_at)
                            values (?,?,?, 'purchase', ?,?,?,?)""",
                         (str(uuid.uuid4()), UID, credits, session_id, intent,
                          '2099-01-01T00:00:00.000Z', now()))
        return cur.rowcount > 0

assert grant('cs_test_1', intent=None) is True
assert grant('cs_test_1', intent=None) is False, 'Webhook 再送で二重付与された'
# payment_intent が null の決済でも冪等であること（Postgres版で壊れていた条件）
assert grant('cs_test_2', intent=None) is True, '別セッションが付与されない'
assert grant('cs_test_2', intent=None) is False, 'payment_intent=null で二重付与された'
assert balance() == 21, balance()
print('OK: 購入付与は session_id で冪等（payment_intent が null でも二重付与なし）')

# --- Stripe 返金 ---
db.execute("update payments set stripe_payment_intent_id='pi_1' where stripe_session_id='cs_test_1'")
def apply_refund(intent):
    with db:
        db.execute("""insert into credit_ledger (id,user_id,amount,reason,created_at)
                      select ?, p.user_id, -p.credits, 'refund', ?
                        from payments p
                       where p.stripe_payment_intent_id = ? and p.status <> 'refunded'""",
                   (str(uuid.uuid4()), now(), intent))
        cur = db.execute("""update payments set status='refunded'
                             where stripe_payment_intent_id = ? and status <> 'refunded'""", (intent,))
        return cur.rowcount > 0

assert apply_refund('pi_1') is True
assert apply_refund('pi_1') is False, '返金が二重に反映された'
assert balance() == 11, balance()
print('OK: 返金は payments の状態遷移で冪等')

# --- 自己修復（reconcileStaleReports の返還条件） ---
IN_PROGRESS = "('queued','collecting','generating')"
def reconcile_refund(report_id):
    cur = db.execute(
        f"""insert into credit_ledger (id, user_id, amount, reason, report_id, created_at)
            select ?, r.user_id, 1, 'refund', r.id, ?
              from research_reports r
             where r.id = ? and r.tier = 'paid' and r.user_id is not null
               and r.status in {IN_PROGRESS}
               and exists (select 1 from credit_ledger c where c.report_id = r.id and c.reason='consume')
               and not exists (select 1 from credit_ledger c where c.report_id = r.id and c.reason='refund')""",
        (str(uuid.uuid4()), now(), report_id))
    return cur.rowcount > 0

assert reconcile_refund('r2') is True, '固まった有料レポートが返金されない'
assert reconcile_refund('r2') is False, '自己修復が二重返金した'
assert reconcile_refund('r4') is False, '消費のないレポートを返金した'
print('OK: 自己修復の返還も1回だけ・消費実績が前提')

# --- キャッシュ検索とアクセス制御に使うクエリが通るか ---
db.execute("""update research_reports set status='done', completed_at=?, is_public=0 where id='r1'""", (now(),))
row = db.execute("""select r.slug, c.name from research_reports r join companies c on c.id=r.company_id
                     where c.domain=? and r.tier=? and r.status='done' and r.own_context is null
                     order by r.completed_at desc limit 1""", ('example.com', 'paid')).fetchone()
assert row and row[0] == 'r1', row
print('OK: キャッシュ検索クエリ（company_id+tier+status+own_context）')

db.execute("""insert into companies (id,domain,facts,facts_generated_at,source_urls,crawl_blocked)
              values ('c2','upsert.com','{}',?, '[]', 0)""", (now(),))
db.execute("""insert into companies (id,domain,name,facts,facts_generated_at,source_urls,crawl_blocked,created_at,updated_at)
              values (?,?,?,?,?,?,?,?,?)
              on conflict(domain) do update set
                name = coalesce(excluded.name, companies.name),
                facts = excluded.facts,
                facts_generated_at = excluded.facts_generated_at,
                source_urls = excluded.source_urls,
                crawl_blocked = excluded.crawl_blocked,
                updated_at = excluded.updated_at""",
           (str(uuid.uuid4()), 'upsert.com', '株式会社テスト', '{"a":1}', now(), '["u"]', 0, now(), now()))
db.execute("""insert into companies (id,domain,name,facts,facts_generated_at,source_urls,crawl_blocked,created_at,updated_at)
              values (?,?,?,?,?,?,?,?,?)
              on conflict(domain) do update set
                name = coalesce(excluded.name, companies.name),
                facts = excluded.facts, facts_generated_at = excluded.facts_generated_at,
                source_urls = excluded.source_urls, crawl_blocked = excluded.crawl_blocked,
                updated_at = excluded.updated_at""",
           (str(uuid.uuid4()), 'upsert.com', None, '{"a":2}', now(), '["u"]', 0, now(), now()))
name = db.execute("select name from companies where domain='upsert.com'").fetchone()[0]
assert name == '株式会社テスト', f'社名が消えた: {name}'
print('OK: companies upsert（社名が取れない再収集で既存社名を消さない）')

# --- 匿名マージ ---
db.execute("insert into anon_visitors (id) values ('anon-1')")
db.execute("""insert into research_reports (id,slug,company_id,tier,anon_id,status)
              values ('r5','r5','c1','free','anon-1','done')""")
with db:
    db.execute("update research_reports set user_id=? where anon_id=? and user_id is null", (UID, 'anon-1'))
    db.execute("update anon_visitors set merged_to_user_id=? where id=?", (UID, 'anon-1'))
assert db.execute("select user_id from research_reports where id='r5'").fetchone()[0] == UID
print('OK: 匿名→ログインのマージ')

# --- セッション ---
db.execute("insert into sessions (id,user_id,expires_at) values ('hash-1',?, '2099-01-01T00:00:00.000Z')", (UID,))
r = db.execute("""select s.user_id, s.expires_at, u.email from sessions s
                  join users u on u.id = s.user_id where s.id=?""", ('hash-1',)).fetchone()
assert r and r[0] == UID and r[2] == 'a@example.com', r
print('OK: セッション参照')

# --- 読み取り経路のクエリ（結合・limit のパラメータ化） ---
rows = db.execute("""select r.slug, r.tier, r.status, r.created_at, r.completed_at,
                            c.name as company_name, c.domain as company_domain
                       from research_reports r join companies c on c.id = r.company_id
                      where r.user_id = ? and r.status <> 'failed'
                        and (r.status = 'done' or r.created_at >= ?)
                      order by r.created_at desc limit ?""",
                  (UID, '1970-01-01T00:00:00.000Z', 50)).fetchall()
assert any(r[0] == 'r1' for r in rows), rows
print('OK: listReports（limit のパラメータ化を含む）')

r = db.execute("""select r.slug, r.is_public, r.user_id, r.anon_id,
                         c.name as company_name, c.domain as company_domain,
                         c.source_urls as company_source_urls
                    from research_reports r join companies c on c.id = r.company_id
                   where r.slug = ?""", ('r1',)).fetchone()
assert r and r[5] == 'example.com', r
print('OK: getReportBySlug（companies 結合）')

s = db.execute(f"""select r.id from research_reports r
                    where r.status in {IN_PROGRESS} and r.created_at < ? and r.user_id = ?""",
               ('2099-01-01T00:00:00.000Z', UID)).fetchall()
assert len(s) > 0, s
print('OK: reconcileStaleReports の抽出クエリ')

# --- パスワード再設定（使い切り・期限・セッション全切断） ---
def make_reset(token_hash, expires_at):
    db.execute("insert into password_resets (id, user_id, created_at, expires_at) values (?,?,?,?)",
               (token_hash, UID, now(), expires_at))

VALID = ("select user_id from password_resets "
         "where id = ? and used_at is null and expires_at > ?")

def consume_reset(token_hash, new_hash):
    n = now()
    with db:
        db.execute(f"update users set password_hash = ? where id = ({VALID})",
                   (new_hash, token_hash, n))
        db.execute(f"delete from sessions where user_id = ({VALID})", (token_hash, n))
        db.execute(f"""update password_resets set used_at = ?
                        where used_at is null and id <> ? and user_id = ({VALID})""",
                   (n, token_hash, token_hash, n))
        cur = db.execute("""update password_resets set used_at = ?
                             where id = ? and used_at is null and expires_at > ?""",
                         (n, token_hash, n))
        return cur.rowcount > 0

FUTURE, PAST = '2099-01-01T00:00:00.000Z', '2000-01-01T00:00:00.000Z'
make_reset('tok-live', FUTURE)
make_reset('tok-sibling', FUTURE)
make_reset('tok-expired', PAST)

# 再設定画面がソルト再現のためにメールを引くクエリ（読み取りのみ・消費しない）
def reset_email(token_hash):
    row = db.execute("""select u.email from password_resets p join users u on u.id = p.user_id
                         where p.id = ? and p.used_at is null and p.expires_at > ?""",
                     (token_hash, now())).fetchone()
    return row[0] if row else None

assert reset_email('tok-live') == 'a@example.com', 'メールを引けない'
assert reset_email('tok-expired') is None, '期限切れトークンでメールが引けた'
assert reset_email('no-such-token') is None
# 照会してもトークンは未使用のままであること
assert db.execute("select used_at from password_resets where id='tok-live'").fetchone()[0] is None
print('OK: 再設定トークンからメール照会（消費しない・期限切れは引けない）')

assert consume_reset('tok-expired', 'nope') is False, '期限切れトークンが通った'
assert db.execute("select password_hash from users where id=?", (UID,)).fetchone()[0] != 'nope'
print('OK: 期限切れの再設定トークンを拒否')

# セッションが張られた状態から再設定する
db.execute("insert into sessions (id,user_id,expires_at) values ('sess-a',?,?)", (UID, FUTURE))
db.execute("insert into sessions (id,user_id,expires_at) values ('sess-b',?,?)", (UID, FUTURE))
assert consume_reset('tok-live', 'new-hash') is True, '有効なトークンが通らない'
assert db.execute("select password_hash from users where id=?", (UID,)).fetchone()[0] == 'new-hash'
assert db.execute("select count(*) from sessions where user_id=?", (UID,)).fetchone()[0] == 0, \
    '再設定後もセッションが残っている'
print('OK: 再設定でパスワード更新＋全セッション切断')

assert consume_reset('tok-live', 'again') is False, '同じリンクが2回使えた'
assert db.execute("select password_hash from users where id=?", (UID,)).fetchone()[0] == 'new-hash'
print('OK: 再設定リンクは1回だけ使える')

assert consume_reset('tok-sibling', 'sibling') is False, '古い未使用トークンが生き残っていた'
print('OK: 再設定すると同一ユーザーの他の未使用トークンも無効化される')

print('\n全チェック通過')
