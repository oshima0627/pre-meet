import type {
  ErrorCode,
  Facts,
  OwnContext,
  ReportStatus,
  ResearchReport,
  Tier,
} from '@premeet/shared';
import type { ResearchResult } from '../pipeline.js';

// 一覧表示用の軽量サマリ（本文の facts/hypothesis は含めない）。
export interface ReportSummary {
  slug: string;
  tier: Tier;
  status: ReportStatus;
  companyName: string | null;
  companyDomain: string | null;
  createdAt: string;
  completedAt: string | null;
}

// 会社キャッシュ（Stage1 の facts）。7日以内なら収集＋Stage1 を省略できる（docs/02）。
export interface CachedCompany {
  name: string | null;
  facts: Facts;
  sourceUrls: string[];
}

export interface CreateReportInput {
  slug: string;
  companyId: string;
  tier: Tier;
  userId: string | null;
  anonId: string | null;
  ownContext: OwnContext | null;
}

// レポート閲覧者の識別情報。スラッグを知っているだけでは非公開レポートを
// 見せない（所有者 or 公開のみ）ための判定に使う。docs/06,07。
export interface ReportViewer {
  userId: string | null;
  anonId: string | null;
}

// Stripe Webhook からの購入付与。session_id を冪等キーにする（docs/04）。
export interface GrantPurchaseInput {
  userId: string;
  sessionId: string;
  paymentIntentId: string | null;
  amountJpy: number;
  credits: number;
  expiresAt: string;
}

// 永続化の依存を抽象化する（D1 実装と、テスト用フェイクを差し替え可能にする）。
// これにより BFF の処理順（キャッシュ→課金→生成→永続化→返還）をオフライン検証できる。
export interface ReportRepo {
  // ttlDays 以内に生成された会社の facts を返す。無ければ null。
  getFreshCompany(domain: string, ttlDays: number): Promise<CachedCompany | null>;
  // 生成した facts を company に upsert してキャッシュを更新する。
  saveCompanyFacts(input: {
    domain: string;
    name: string | null;
    facts: Facts;
    sourceUrls: string[];
    crawlBlocked?: boolean;
  }): Promise<void>;

  // --- レポート/課金（BFF 用） ---
  // ドメインの会社行を確保して company_id を返す（無ければ作成）。
  ensureCompany(domain: string, name: string | null): Promise<string>;
  // 同一ドメイン・同一tierの「done」レポートが ttlDays 以内にあれば返す（無ければ null）。
  // 用途つき（ownContext）は Stage2 の出力が変わるためキャッシュ対象外にする。
  getRecentDoneReport(
    domain: string,
    tier: Tier,
    ttlDays: number,
  ): Promise<ResearchReport | null>;
  createReport(input: CreateReportInput): Promise<string>; // 返り値=report_id（status=queued）
  // 完了保存。ownContext は正規化済みの売り手の文脈（結果画面の「加味」表示に使う）。
  completeReport(
    reportId: string,
    result: ResearchResult,
    ownContext: OwnContext | null,
  ): Promise<void>;
  failReport(reportId: string, errorCode: ErrorCode): Promise<void>;
  // 結果ページ・共有リンク・進捗取得用。存在しなければ null。
  // viewer を渡すと「公開レポート or 所有者本人」以外には null を返す（スラッグ
  // 総当たりでの他人レポート閲覧を防ぐ）。viewer 省略時は公開レポートのみ返す。
  getReportBySlug(
    slug: string,
    viewer?: ReportViewer,
  ): Promise<ResearchReport | null>;
  // 自分の過去レポート一覧（ログインは user_id、匿名は anon_id で絞る）。
  // 新しい順。本文は含めず一覧表示に必要な項目だけ返す。
  listReports(input: {
    userId: string | null;
    anonId: string | null;
    limit?: number;
  }): Promise<ReportSummary[]>;

  // 途中終了で「生成中」のまま残った古い行を failed にし、有料はクレジット返還する
  // （catch に到達できずに固まった行の自己修復。docs/02「失敗時はクレジットを返す」）。
  // staleBeforeIso より前に作られた未完了だけを対象にする。修復した件数を返す。
  reconcileStaleReports(input: {
    userId: string | null;
    anonId: string | null;
    staleBeforeIso: string;
  }): Promise<number>;

  // クレジット消費/返還。残高不足なら consume は false。
  // 実装は「残高チェックと台帳追加」を必ず1文で原子的に行うこと（分けると二重消費する）。
  consumeCredit(userId: string, reportId: string, amount: number): Promise<boolean>;
  refundCredit(userId: string, reportId: string, amount: number): Promise<boolean>;
  // 有効な残高（期限切れを除いた台帳の合計）。ヘッダ表示と /api/credits で使う。
  getCreditBalance(userId: string): Promise<number>;

  // --- Stripe Webhook（原子的・冪等であること。二重付与＝金銭事故） ---
  // 付与済みの session なら false を返し、何も書かない。
  grantPurchaseCredits(input: GrantPurchaseInput): Promise<boolean>;
  // 返金の反映。該当なし・返金済みなら false。
  applyPurchaseRefund(paymentIntentId: string): Promise<boolean>;

  // 匿名→ログイン時のマージ（転換率に直結。docs/03）。
  mergeAnonToUser(anonId: string, userId: string): Promise<void>;
  // イベント計測（KPI。docs/03 events）。失敗しても本流を止めない想定。
  logEvent(input: {
    name: string;
    anonId: string | null;
    userId: string | null;
    props?: Record<string, unknown>;
  }): Promise<void>;
}

// generated_at が ttlDays 以内なら新鮮とみなす（純関数。テスト容易）。
export function isCacheFresh(
  generatedAt: string | null,
  ttlDays: number,
  now: number,
): boolean {
  if (!generatedAt) return false;
  const ts = Date.parse(generatedAt);
  if (Number.isNaN(ts)) return false;
  const ageMs = now - ts;
  return ageMs >= 0 && ageMs <= ttlDays * 24 * 60 * 60 * 1000;
}
