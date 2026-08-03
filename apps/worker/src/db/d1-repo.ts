import {
  FactsSchema,
  HypothesisSchema,
  type ReportStatus,
  type ResearchReport,
  type Tier,
} from '@premeet/shared';
import {
  fromBoolColumn,
  fromJsonColumn,
  nowIso,
  toBoolColumn,
  toJsonColumn,
  type D1Like,
  type D1PreparedStatement,
} from './d1.js';
import { isCacheFresh, type CachedCompany, type ReportRepo } from './repo.js';

// 生成中とみなすステータス（自己修復・キャッシュ判定で共通に使う）
const IN_PROGRESS = ['queued', 'collecting', 'generating'] as const;
const IN_PROGRESS_SQL = "('queued','collecting','generating')";

// Cloudflare D1 を使った ReportRepo 実装。
//
// Postgres からの移植で最も注意した点は「原子性」。D1 には plpgsql の
// ストアドも対話的トランザクションも無いので、
//   1. 読んでから書く処理は 1 文の条件つき INSERT に畳む
//   2. 複数文が必要な処理は batch()（= 1トランザクション）に入れる
// のどちらかで担保する。分けて await すると二重消費・二重付与が起きる。
export function createD1Repo(db: D1Like): ReportRepo {
  // 有効な残高を求める副問い合わせ。期限切れの購入分は数えない（docs/07）。
  const balanceSubquery = `
    select coalesce(sum(amount), 0) from credit_ledger
    where user_id = ? and (expires_at is null or expires_at > ?)
  `;

  return {
    async getFreshCompany(domain, ttlDays) {
      const row = await db
        .prepare(
          'select name, facts, facts_generated_at, source_urls from companies where domain = ?',
        )
        .bind(domain)
        .first<{
          name: string | null;
          facts: string | null;
          facts_generated_at: string | null;
          source_urls: string | null;
        }>();
      if (!row) return null;

      // 期限切れ・facts 未生成はキャッシュなし扱い
      if (!isCacheFresh(row.facts_generated_at, ttlDays, Date.now())) return null;

      // DB の JSON を鵜呑みにせず、必ずスキーマ検証してから返す（型安全＝Facts）
      const parsed = FactsSchema.safeParse(fromJsonColumn(row.facts));
      if (!parsed.success) return null;

      const urls = fromJsonColumn(row.source_urls);
      const cached: CachedCompany = {
        name: row.name ?? null,
        facts: parsed.data,
        sourceUrls: Array.isArray(urls) ? (urls as string[]) : [],
      };
      return cached;
    },

    async saveCompanyFacts({ domain, name, facts, sourceUrls, crawlBlocked }) {
      const now = nowIso();
      await db
        .prepare(
          `insert into companies (id, domain, name, facts, facts_generated_at, source_urls, crawl_blocked, created_at, updated_at)
           values (?, ?, ?, ?, ?, ?, ?, ?, ?)
           on conflict(domain) do update set
             -- 名前が取れなかった再収集で既存の社名を消さない
             name = coalesce(excluded.name, companies.name),
             facts = excluded.facts,
             facts_generated_at = excluded.facts_generated_at,
             source_urls = excluded.source_urls,
             crawl_blocked = excluded.crawl_blocked,
             updated_at = excluded.updated_at`,
        )
        .bind(
          crypto.randomUUID(),
          domain,
          name,
          toJsonColumn(facts),
          now,
          toJsonColumn(sourceUrls),
          toBoolColumn(crawlBlocked ?? false),
          now,
          now,
        )
        .run();
    },

    async ensureCompany(domain, name) {
      // 大半のリクエストは既存ドメインなので、まず1回の SELECT で済ませる
      const found = await db
        .prepare('select id from companies where domain = ?')
        .bind(domain)
        .first<{ id: string }>();
      if (found?.id) return found.id;

      const id = crypto.randomUUID();
      await db
        .prepare(
          'insert into companies (id, domain, name) values (?, ?, ?) on conflict(domain) do nothing',
        )
        .bind(id, domain, name)
        .run();

      // 競合で他のリクエストが先に入れていた場合は自分の id ではないので読み直す
      const row = await db
        .prepare('select id from companies where domain = ?')
        .bind(domain)
        .first<{ id: string }>();
      if (!row?.id) throw new Error(`companies 確保に失敗: ${domain}`);
      return row.id;
    },

    async getRecentDoneReport(domain, tier, ttlDays) {
      const row = await db
        .prepare(
          `select r.slug, r.tier, r.facts, r.hypothesis, r.is_public,
                  r.created_at, r.completed_at, c.name as company_name
             from research_reports r
             join companies c on c.id = r.company_id
            where c.domain = ? and r.tier = ? and r.status = 'done'
              and r.own_context is null  -- 自社情報つきは出力が変わるためキャッシュ対象外
            order by r.completed_at desc
            limit 1`,
        )
        .bind(domain, tier)
        .first<{
          slug: string;
          tier: string;
          facts: string | null;
          hypothesis: string | null;
          is_public: number;
          created_at: string;
          completed_at: string | null;
          company_name: string | null;
        }>();
      if (!row) return null;
      if (!isCacheFresh(row.completed_at, ttlDays, Date.now())) return null;

      const facts = FactsSchema.safeParse(fromJsonColumn(row.facts));
      const hypRaw = fromJsonColumn(row.hypothesis);
      const hyp = hypRaw ? HypothesisSchema.safeParse(hypRaw) : null;

      const report: ResearchReport = {
        slug: row.slug,
        tier: row.tier as Tier,
        status: 'done',
        errorCode: null,
        company: { name: row.company_name ?? null, domain },
        facts: facts.success ? facts.data : null,
        hypothesis: hyp && hyp.success ? hyp.data : null,
        ownContext: null,
        sourceUrls: [],
        isPublic: fromBoolColumn(row.is_public),
        createdAt: row.created_at,
        completedAt: row.completed_at,
      };
      return report;
    },

    async createReport(input) {
      const reportId = crypto.randomUUID();
      // research_reports.anon_id は anon_visitors への FK。Cookie 由来の匿名IDは
      // 初回リクエストでまだ未登録なので、同一トランザクションで訪問者行を確保する
      // （別々に await すると訪問者だけ入って FK 違反で落ちる隙間ができる）。
      const statements: D1PreparedStatement[] = [];
      if (input.anonId) {
        statements.push(
          db
            .prepare('insert or ignore into anon_visitors (id) values (?)')
            .bind(input.anonId),
        );
      }
      statements.push(
        db
          .prepare(
            `insert into research_reports (id, slug, company_id, tier, user_id, anon_id, own_context, status)
             values (?, ?, ?, ?, ?, ?, ?, 'queued')`,
          )
          .bind(
            reportId,
            input.slug,
            input.companyId,
            input.tier,
            input.userId,
            input.anonId,
            toJsonColumn(input.ownContext),
          ),
      );
      await db.batch(statements);
      return reportId;
    },

    async completeReport(reportId, result, ownContext) {
      await db
        .prepare(
          `update research_reports set
             status = 'done',
             facts = ?,
             hypothesis = ?,
             own_context = ?,
             model_stage1 = ?,
             model_stage2 = ?,
             input_tokens = ?,
             output_tokens = ?,
             cost_usd = ?,
             duration_ms = ?,
             completed_at = ?
           where id = ?`,
        )
        .bind(
          toJsonColumn(result.facts),
          toJsonColumn(result.hypothesis),
          // 自社URLから解決した実際の自社文脈で上書き（createReport 時点は生の入力）
          toJsonColumn(ownContext),
          result.usage.stage1.model,
          result.usage.stage2?.model ?? null,
          result.usage.stage1.inputTokens + (result.usage.stage2?.inputTokens ?? 0),
          result.usage.stage1.outputTokens + (result.usage.stage2?.outputTokens ?? 0),
          result.usage.totalCostUsd,
          result.durationMs,
          nowIso(),
          reportId,
        )
        .run();
    },

    async failReport(reportId, errorCode) {
      await db
        .prepare("update research_reports set status = 'failed', error_code = ? where id = ?")
        .bind(errorCode, reportId)
        .run();
    },

    async getReportBySlug(slug, viewer) {
      const row = await db
        .prepare(
          `select r.slug, r.tier, r.status, r.error_code, r.facts, r.hypothesis,
                  r.own_context, r.is_public, r.user_id, r.anon_id,
                  r.created_at, r.completed_at,
                  c.name as company_name, c.domain as company_domain,
                  c.source_urls as company_source_urls
             from research_reports r
             join companies c on c.id = r.company_id
            where r.slug = ?`,
        )
        .bind(slug)
        .first<{
          slug: string;
          tier: string;
          status: string;
          error_code: string | null;
          facts: string | null;
          hypothesis: string | null;
          own_context: string | null;
          is_public: number;
          user_id: string | null;
          anon_id: string | null;
          created_at: string;
          completed_at: string | null;
          company_name: string | null;
          company_domain: string;
          company_source_urls: string | null;
        }>();
      if (!row) return null;

      // アクセス制御：D1 に RLS は無く、この接続はバインディング直結なので、
      // 「公開 or 所有者本人」の判定はここで必ず行う。これが無いとスラッグを
      // 知る/当てた第三者に有料仮説・own_context（依頼主の営業情報）まで漏れる。
      const isPublic = fromBoolColumn(row.is_public);
      const ownedByUser = viewer?.userId != null && viewer.userId === row.user_id;
      const ownedByAnon = viewer?.anonId != null && viewer.anonId === row.anon_id;
      if (!isPublic && !ownedByUser && !ownedByAnon) return null;

      const factsRaw = fromJsonColumn(row.facts);
      const facts = factsRaw ? FactsSchema.safeParse(factsRaw) : null;
      const hypRaw = fromJsonColumn(row.hypothesis);
      const hyp = hypRaw ? HypothesisSchema.safeParse(hypRaw) : null;
      const urls = fromJsonColumn(row.company_source_urls);

      const report: ResearchReport = {
        slug: row.slug,
        tier: row.tier as Tier,
        status: row.status as ReportStatus,
        errorCode: (row.error_code as ResearchReport['errorCode']) ?? null,
        company: { name: row.company_name ?? null, domain: row.company_domain },
        facts: facts && facts.success ? facts.data : null,
        hypothesis: hyp && hyp.success ? hyp.data : null,
        ownContext:
          (fromJsonColumn(row.own_context) as ResearchReport['ownContext']) ?? null,
        sourceUrls: Array.isArray(urls) ? (urls as string[]) : [],
        isPublic,
        createdAt: row.created_at,
        completedAt: row.completed_at,
      };
      return report;
    },

    async reconcileStaleReports({ userId, anonId, staleBeforeIso }) {
      if (!userId && !anonId) return 0;

      const ownerClause = userId ? 'r.user_id = ?' : 'r.anon_id = ?';
      const ownerValue = userId ?? (anonId as string);

      const stale = await db
        .prepare(
          `select r.id from research_reports r
            where r.status in ${IN_PROGRESS_SQL}
              and r.created_at < ?
              and ${ownerClause}`,
        )
        .bind(staleBeforeIso, ownerValue)
        .all<{ id: string }>();
      if (!stale.results.length) return 0;

      let fixed = 0;
      for (const r of stale.results) {
        // 返還→失敗マークの順で1トランザクションにまとめる。返還側の条件が
        // 「まだ生成中である」ことなので、先に status を落とすと返還されなくなる。
        const results = await db.batch([
          db
            .prepare(
              `insert into credit_ledger (id, user_id, amount, reason, report_id, created_at)
               select ?, r.user_id, 1, 'refund', r.id, ?
                 from research_reports r
                where r.id = ?
                  and r.tier = 'paid'
                  and r.user_id is not null
                  and r.status in ${IN_PROGRESS_SQL}
                  -- 消費されていないレポートに返還すると無から与信が生まれる
                  and exists (select 1 from credit_ledger c
                               where c.report_id = r.id and c.reason = 'consume')
                  and not exists (select 1 from credit_ledger c
                                   where c.report_id = r.id and c.reason = 'refund')`,
            )
            .bind(crypto.randomUUID(), nowIso(), r.id),
          db
            .prepare(
              `update research_reports set status = 'failed', error_code = 'AI_FAILED'
                where id = ? and status in ${IN_PROGRESS_SQL}`,
            )
            .bind(r.id),
        ]);
        // 競合で done になっていた行は 0 件更新。修復件数に数えない
        if ((results[1]?.meta.changes ?? 0) > 0) fixed++;
      }
      return fixed;
    },

    async listReports({ userId, anonId, limit = 30 }) {
      // 所有者が特定できない場合は空配列（他人のレポートを混ぜない）
      if (!userId && !anonId) return [];

      // 生成中(queued/collecting/generating)はタイムアウト等で途中終了すると
      // 行が残り続ける。一定時間を超えた「止まったままの生成中」は表示しない
      // （＝実質失敗として一覧から隠す）。
      const STALE_MS = 10 * 60 * 1000; // 10分。生成は通常これより十分短い
      const staleBefore = new Date(Date.now() - STALE_MS).toISOString();

      // ログイン済みは user_id、匿名は anon_id で絞る（マージ後はログイン側に寄る）
      const ownerClause = userId ? 'r.user_id = ?' : 'r.anon_id = ?';
      const ownerValue = userId ?? (anonId as string);

      const rows = await db
        .prepare(
          `select r.slug, r.tier, r.status, r.created_at, r.completed_at,
                  c.name as company_name, c.domain as company_domain
             from research_reports r
             join companies c on c.id = r.company_id
            where ${ownerClause}
              -- 生成失敗は一覧に出さない（正常完了＋生成中のみ表示する）
              and r.status <> 'failed'
              and (r.status = 'done' or r.created_at >= ?)
            order by r.created_at desc
            limit ?`,
        )
        .bind(ownerValue, staleBefore, limit)
        .all<{
          slug: string;
          tier: string;
          status: string;
          created_at: string;
          completed_at: string | null;
          company_name: string | null;
          company_domain: string | null;
        }>();

      return rows.results.map((r) => ({
        slug: r.slug,
        tier: r.tier as Tier,
        status: r.status as ReportStatus,
        companyName: r.company_name ?? null,
        companyDomain: r.company_domain ?? null,
        createdAt: r.created_at,
        completedAt: r.completed_at,
      }));
    },

    async consumeCredit(userId, reportId, amount) {
      // 「残高を読む」と「台帳に書く」を1文にまとめる。SQLite は1文を
      // 単一トランザクションで実行するため、同時リクエストでも二重消費しない。
      const res = await db
        .prepare(
          `insert into credit_ledger (id, user_id, amount, reason, report_id, created_at)
           select ?, ?, ?, 'consume', ?, ?
            where (${balanceSubquery}) >= ?`,
        )
        .bind(
          crypto.randomUUID(),
          userId,
          -amount,
          reportId,
          nowIso(),
          userId,
          nowIso(),
          amount,
        )
        .run();
      return res.meta.changes > 0;
    },

    async refundCredit(userId, reportId, amount) {
      // 同一レポートへの二重返還を1文で防ぐ（DB 側にも部分ユニーク索引で保険）。
      // 消費実績が無いレポートには返さない（無から与信が生まれるのを防ぐ）。
      const res = await db
        .prepare(
          `insert into credit_ledger (id, user_id, amount, reason, report_id, created_at)
           select ?, ?, ?, 'refund', ?, ?
            where exists (select 1 from credit_ledger
                           where report_id = ? and reason = 'consume' and user_id = ?)
              and not exists (select 1 from credit_ledger
                               where report_id = ? and reason = 'refund')`,
        )
        .bind(
          crypto.randomUUID(),
          userId,
          amount,
          reportId,
          nowIso(),
          reportId,
          userId,
          reportId,
        )
        .run();
      return res.meta.changes > 0;
    },

    async getCreditBalance(userId) {
      const row = await db
        .prepare(
          `select coalesce(sum(amount), 0) as balance from credit_ledger
            where user_id = ? and (expires_at is null or expires_at > ?)`,
        )
        .bind(userId, nowIso())
        .first<{ balance: number }>();
      return row?.balance ?? 0;
    },

    async grantPurchaseCredits(input) {
      const now = nowIso();
      // payments と credit_ledger を1トランザクションで書く。冪等キーは
      // Checkout の session_id（必ず存在し決済ごとに一意）。付与側にも
      // 部分ユニーク索引を張ってあるので、再送は台帳側でも弾かれる。
      const results = await db.batch([
        db
          .prepare(
            `insert or ignore into payments
               (id, user_id, stripe_session_id, stripe_payment_intent_id, amount_jpy, credits, status, created_at)
             values (?, ?, ?, ?, ?, ?, 'paid', ?)`,
          )
          .bind(
            crypto.randomUUID(),
            input.userId,
            input.sessionId,
            input.paymentIntentId,
            input.amountJpy,
            input.credits,
            now,
          ),
        db
          .prepare(
            `insert or ignore into credit_ledger
               (id, user_id, amount, reason, stripe_session_id, stripe_payment_intent_id, expires_at, created_at)
             values (?, ?, ?, 'purchase', ?, ?, ?, ?)`,
          )
          .bind(
            crypto.randomUUID(),
            input.userId,
            input.credits,
            input.sessionId,
            input.paymentIntentId,
            input.expiresAt,
            now,
          ),
      ]);
      // 台帳が実際に増えたかどうかが「今回付与できたか」の答え
      return (results[1]?.meta.changes ?? 0) > 0;
    },

    async applyPurchaseRefund(paymentIntentId) {
      // 台帳へのマイナス計上 → payments の状態遷移、の順で1トランザクション。
      // 逆順だと状態が refunded になった後に台帳条件が外れて計上されない。
      // 再送時は payments が既に refunded なので両方 0 件になり二重減算しない。
      const results = await db.batch([
        db
          .prepare(
            `insert into credit_ledger (id, user_id, amount, reason, created_at)
             select ?, p.user_id, -p.credits, 'refund', ?
               from payments p
              where p.stripe_payment_intent_id = ? and p.status <> 'refunded'`,
          )
          .bind(crypto.randomUUID(), nowIso(), paymentIntentId),
        db
          .prepare(
            `update payments set status = 'refunded'
              where stripe_payment_intent_id = ? and status <> 'refunded'`,
          )
          .bind(paymentIntentId),
      ]);
      return (results[1]?.meta.changes ?? 0) > 0;
    },

    async mergeAnonToUser(anonId, userId) {
      // 「無料で作った結果を残したいからログインする」導線になり転換率に直結する。
      // レポートの付け替えと訪問者の紐付けは同時に成立させる（docs/03）。
      await db.batch([
        db
          .prepare(
            'update research_reports set user_id = ? where anon_id = ? and user_id is null',
          )
          .bind(userId, anonId),
        db
          .prepare('update anon_visitors set merged_to_user_id = ? where id = ?')
          .bind(userId, anonId),
      ]);
    },

    async logEvent({ name, anonId, userId, props }) {
      // 計測失敗で本流を止めない（呼び出し側で握りつぶす想定）
      await db
        .prepare(
          'insert into events (name, anon_id, user_id, props) values (?, ?, ?, ?)',
        )
        .bind(name, anonId, userId, toJsonColumn(props ?? {}))
        .run();
    },
  };
}
