import { finishResearch, type HandleResearchInput } from './bff.js';
import { createD1Repo } from './db/d1-repo.js';
import type { D1Like } from './db/d1.js';
import { loadConfig, textEnv } from './lib/env.js';

// ============================================================
// Queue コンシューマ（docs/02 の非同期生成）
//
// 生成をリクエスト/レスポンスから完全に切り離すためにある。Cloudflare の
// waitUntil はレスポンス送信後 30 秒しか実行を延長しないので、収集＋Stage1＋
// Stage2 で数分かかるこの処理は waitUntil では必ず途中で殺される（＝レポートが
// queued のまま残り、ユーザーには何も出ない）。Queue コンシューマなら
// リクエストと無関係に走れる。
// ============================================================

// キューに載せるジョブ。beginResearch が確定させた reportId と startUrl を運ぶ
// （コンシューマ側で URL 解決やクレジット消費をやり直さないため）。
export interface ResearchJob {
  kind: 'research';
  input: HandleResearchInput;
  reportId: string;
  startUrl: string;
}

// キューから来る値は信用しない（形が違うメッセージで無限リトライさせない）
export function isResearchJob(value: unknown): value is ResearchJob {
  if (typeof value !== 'object' || value === null) return false;
  const job = value as Partial<ResearchJob>;
  return (
    job.kind === 'research' &&
    typeof job.reportId === 'string' &&
    typeof job.startUrl === 'string' &&
    typeof job.input === 'object' &&
    job.input !== null
  );
}

// コンシューマが必要とするバインディング。Workers の env をそのまま渡せる形にする。
// @cloudflare/workers-types に依存しないよう必要な形だけ宣言する（db/d1.ts と同じ方針）。
// 他のバインディングやシークレットも実際には同じ env に入っているので、
// AI キー等は textEnv() 経由で読む。
export interface ResearchQueueEnv {
  DB?: D1Like;
}

// ジョブ1件を処理する。finishResearch は例外を投げない（内部で failed マーク＋
// 有料は返金まで済ませる）ので、ここで投げるのは環境不備のときだけ。
// その場合だけ Queue のリトライに載せたいので、意図的に再スローする。
export async function handleResearchJob(
  job: ResearchJob,
  env: ResearchQueueEnv,
): Promise<void> {
  if (!env.DB) {
    throw new Error(
      'D1 バインディング DB が未設定です（wrangler.jsonc の d1_databases を確認）',
    );
  }
  // Workers の queue ハンドラでは process.env が空になり得るため、
  // バインディング由来の env から明示的に読む（CLAUDE.md: 型付きで読む）
  const config = loadConfig(textEnv(env));
  const repo = createD1Repo(env.DB);
  await finishResearch({ repo, config }, job.input, job.reportId, job.startUrl);
}
