import {
  hasEffectiveOwnContext,
  type ErrorCode,
  type OwnContext,
  type ResearchReport,
  type Tier,
} from '@premeet/shared';
import type { WorkerConfig } from './lib/env.js';
import { AppError } from './lib/errors.js';
import { normalizeUrl } from './collector/discover.js';
import { resolveNameToUrl } from './pipeline.js';
import { runResearchCached } from './orchestrate.js';
import type { ReportRepo } from './db/repo.js';
import { guardGeneration, type KvStore } from './guard.js';

// 1レポート = 1クレジット（docs/06）
const CREDIT_PER_REPORT = 1;

export interface HandleResearchInput {
  input: string;
  inputType: 'url' | 'name';
  tier: Tier;
  ownContext: OwnContext | null;
  userId: string | null; // ログインユーザー（無ければ匿名）
  anonId: string | null; // 匿名ID（Cookie 由来）
  ipHash: string; // ハッシュ済みIP（生IPは保存しない）
  date: string; // YYYYMMDD（レート制限のキー用）
}

export interface HandleResearchDeps {
  repo: ReportRepo;
  kv: KvStore;
  config: WorkerConfig;
}

// 生成本体（後半）に必要な依存だけ。レート制限は beginResearch で消費済みなので
// KV は要らない。Queue コンシューマ側で無意味な KV バインディングを要求しないため分ける。
export type FinishResearchDeps = Omit<HandleResearchDeps, 'kv'>;

// beginResearch の結果。キャッシュヒットは即結果、そうでなければ queued ハンドルを返し、
// 実生成は Queue 経由の finishResearch に委ねる（レスポンス後の実行時間制限を避ける）。
export type BeginResult =
  | { kind: 'cached'; slug: string; report: ResearchReport }
  | { kind: 'queued'; reportId: string; slug: string; startUrl: string };

// 保存・生成に渡す売り手の文脈を1箇所で正規化する。
// 実質的に効かない指定（用途が未選択）は null に潰す。そうしないと
// キャッシュ判定だけ外れて、出力は汎用のまま生成が走る＝原価の無駄になる。
function normalizeOwnContext(own: OwnContext | null): OwnContext | null {
  return hasEffectiveOwnContext(own) ? { useCase: own?.useCase } : null;
}

// 共有リンク用のスラッグ。推測・総当たりで他人のレポートを引けないよう、
// Math.random ではなく暗号乱数から十分な長さ（22文字≒131bit）で作る。
// （非公開判定は getReportBySlug 側でも行うが、識別子自体も予測不能にする）
const SLUG_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
function makeSlug(): string {
  const bytes = new Uint8Array(22);
  crypto.getRandomValues(bytes);
  let out = '';
  for (const b of bytes) out += SLUG_ALPHABET[b % SLUG_ALPHABET.length];
  return out;
}

// 前半（同期・リクエスト内で完結）: docs/04 の処理順を厳守する。
//   1. バリデーション → 2. 正規化 → 3. キャッシュ確認（課金より前！）
//   → 4. free=レート制限 / paid=クレジット消費 → 5. レポート作成(queued)
// キャッシュヒットは即結果、それ以外は queued ハンドルを返す。実生成は finishResearch へ。
export async function beginResearch(
  deps: HandleResearchDeps,
  input: HandleResearchInput,
): Promise<BeginResult> {
  const { repo, kv, config } = deps;

  // 1-2) バリデーション＋正規化（企業名は公式サイトを特定）
  if (input.inputType === 'name' && input.input.trim().length < 2) {
    throw new AppError('INVALID_INPUT', '企業名は2文字以上');
  }
  const start =
    input.inputType === 'name'
      ? await resolveNameToUrl(input.input, config)
      : normalizeUrl(input.input);
  const domain = start.host;
  const own = normalizeOwnContext(input.ownContext);

  // 3) キャッシュ確認は課金より前（docs/04: 順序を間違えると「キャッシュヒットなのに課金」）。
  //    用途つきは Stage2 の出力が変わるためキャッシュ対象外。
  if (!own) {
    const cachedReport = await repo.getRecentDoneReport(
      domain,
      input.tier,
      config.cacheTtlDays,
    );
    if (cachedReport) {
      return { kind: 'cached', slug: cachedReport.slug, report: cachedReport };
    }
  }

  // 4) 課金/レート制限
  if (input.tier === 'free') {
    // 匿名=2/日、ログイン済み無料=3/日、IP=10/日、全体日次上限（docs/04,06）
    const identityKey = input.userId
      ? `user:${input.userId}`
      : `anon:${input.anonId ?? 'unknown'}`;
    const identityLimit = input.userId ? 3 : 2;
    const guard = await guardGeneration(kv, {
      tier: 'free',
      identityKey,
      identityLimit,
      ipHash: input.ipHash,
      date: input.date,
      dailyGlobalLimit: config.dailyGlobalLimit,
    });
    if (!guard.allowed) throw new AppError('RATE_LIMITED');
  } else {
    // 有料はログイン必須（匿名は購入導線でログインさせる。docs/04）
    if (!input.userId) {
      throw new AppError('INSUFFICIENT_CREDIT', '有料利用にはログインが必要です');
    }
    // サーキットブレーカーは有料も通すが、グローバル計数のため通す
    await guardGeneration(kv, {
      tier: 'paid',
      identityKey: `user:${input.userId}`,
      identityLimit: 0,
      ipHash: input.ipHash,
      date: input.date,
      dailyGlobalLimit: config.dailyGlobalLimit,
    });
  }

  // 5) レポート行を作成（company を確保 → queued で INSERT）
  const companyId = await repo.ensureCompany(domain, null);
  const slug = makeSlug();
  const reportId = await repo.createReport({
    slug,
    companyId,
    tier: input.tier,
    userId: input.userId,
    anonId: input.userId ? null : input.anonId,
    ownContext: own,
  });

  // 有料はここでクレジットを消費（キャッシュ確認の後＝docs/04 の順序）
  if (input.tier === 'paid' && input.userId) {
    const ok = await repo.consumeCredit(
      input.userId,
      reportId,
      CREDIT_PER_REPORT,
    );
    if (!ok) {
      await repo.failReport(reportId, 'INSUFFICIENT_CREDIT');
      throw new AppError('INSUFFICIENT_CREDIT');
    }
  }

  return { kind: 'queued', reportId, slug, startUrl: start.toString() };
}

// 締め切り付きで待つ。超過しても下位の fetch までは止められないが、
// レポートを failed にして返金する側に必ず進めるのが目的
// （放置すると「画面は諦めたのに行は queued のまま」が残る）。
function withDeadline<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new AppError('AI_FAILED', `生成が${Math.round(ms / 1000)}秒を超えました`)),
      ms,
    );
    work.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

// 後半（Queue コンシューマで実行）: 収集→Stage1→Stage2→完了保存。
// リクエスト/レスポンスから切り離すのが必須。waitUntil はレスポンス送信後
// 30秒しか実行を延長しないため、数分かかるこの処理は必ず途中で殺される。
// 例外は投げず内部で処理する（失敗時は failed マーク＋有料はクレジット返還）。
export async function finishResearch(
  deps: FinishResearchDeps,
  input: HandleResearchInput,
  reportId: string,
  startUrl: string,
): Promise<void> {
  const { repo, config } = deps;
  const effectiveOwn = normalizeOwnContext(input.ownContext);
  try {
    const result = await withDeadline(
      runResearchCached(
        {
          input: startUrl,
          inputType: 'url',
          tier: input.tier,
          ownContext: effectiveOwn,
        },
        config,
        repo,
      ),
      config.generationDeadlineMs,
    );
    await repo.completeReport(reportId, result, effectiveOwn);
  } catch (err) {
    // 価値ある結果を返せなかった場合はクレジットを返す（返金対応を発生させない）
    const code = err instanceof AppError ? err.code : 'AI_FAILED';
    await abandonResearch(deps, input, reportId, code);
  }
}

// 失敗の後始末（failed マーク＋有料はクレジット返還）。生成本体の失敗と
// キュー投入の失敗で同じ後始末が要るため、返金経路を1箇所に寄せている
// （経路が増えるほど返金漏れ＝「返金対応という実作業」が生まれる。docs/06）。
export async function abandonResearch(
  deps: FinishResearchDeps,
  input: HandleResearchInput,
  reportId: string,
  code: ErrorCode,
): Promise<void> {
  try {
    await deps.repo.failReport(reportId, code);
    if (input.tier === 'paid' && input.userId) {
      await deps.repo.refundCredit(input.userId, reportId, CREDIT_PER_REPORT);
    }
  } catch (e) {
    // 後始末自体の失敗は /reports の reconcileStaleReports が拾う
    console.error('[abandonResearch] 後始末に失敗:', e);
  }
}
