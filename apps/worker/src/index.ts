// Worker パッケージの公開エントリ。Phase 0 の検証スクリプトと
// 将来の Queue コンシューマ（apps/worker/src/consumer.ts）から使う。
export { runResearch } from './pipeline.js';
export type {
  ResearchInput,
  ResearchResult,
  OnProgress,
  CachedFacts,
} from './pipeline.js';
export { runResearchCached } from './orchestrate.js';
export { loadConfig, loadDotenv, getPricing, textEnv } from './lib/env.js';
export type { WorkerConfig, EnvSource } from './lib/env.js';
export { AppError, toErrorResponse } from './lib/errors.js';
// クロールポリシーページが「実際に送出している UA」を表示するために公開する
export { USER_AGENT, BOT_UA_TOKEN } from './collector/robots.js';
export { FactsSchema, HypothesisSchema } from './ai/schema.js';
export type { Facts, Hypothesis } from './ai/schema.js';
// 永続化・キャッシュ（Phase 1。実体は Cloudflare D1）
export { isCacheFresh } from './db/repo.js';
export type {
  ReportRepo,
  CachedCompany,
  ReportSummary,
  GrantPurchaseInput,
} from './db/repo.js';
export { createD1Repo } from './db/d1-repo.js';
export { createD1AuthRepo } from './db/auth-repo.js';
export type {
  AuthRepo,
  SessionUser,
  UserCredentials,
} from './db/auth-repo.js';
export type { D1Like } from './db/d1.js';
// レート制限・サーキットブレーカー（Phase 1・原価防衛）
export {
  guardGeneration,
  checkFreeRateLimit,
  checkCircuitBreaker,
  FREE_ANON_DAILY_LIMIT,
  FREE_USER_DAILY_LIMIT,
  IP_DAILY_LIMIT,
} from './guard.js';
export type { KvStore, GuardResult, GuardInput } from './guard.js';
// 認証まわりの試行制限（総当たり・メール爆撃対策）
export {
  checkLoginAttempt,
  bumpLoginAttempt,
  clearLoginAttempts,
  checkResetRequest,
  checkSignupAttempt,
} from './guard.js';
export type { AuthAttemptInput } from './guard.js';
// BFF リクエストハンドラ（docs/04 の /api/research 処理順）。
// beginResearch=同期の前半（即レス用）、finishResearch=背景実行の生成本体。
export { beginResearch, finishResearch, abandonResearch } from './bff.js';
export type {
  HandleResearchInput,
  HandleResearchDeps,
  FinishResearchDeps,
  BeginResult,
} from './bff.js';
// Queue コンシューマ（非同期生成の本体）。waitUntil の30秒制限を避けるため、
// 生成はリクエストから切り離してここで走らせる。
export { handleResearchJob, isResearchJob } from './consumer.js';
export type { ResearchJob, ResearchQueueEnv } from './consumer.js';
