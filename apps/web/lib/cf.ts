import type { KvStore } from '@premeet/worker';

// Cloudflare の実行コンテキスト（waitUntil）を取り出す。レスポンス返却後も背景処理を
// 継続させて生成を完了させるために使う（同期リクエストの90秒の壁を回避）。
// CF 外（next dev / build）では undefined を返す。
export async function getExecutionCtx(): Promise<
  { waitUntil(p: Promise<unknown>): void } | undefined
> {
  try {
    const { getCloudflareContext } = await import('@opennextjs/cloudflare');
    const { ctx } = getCloudflareContext();
    return ctx && typeof ctx.waitUntil === 'function' ? ctx : undefined;
  } catch {
    return undefined;
  }
}

// Cloudflare Web Analytics のビーコントークンを取り出す。
// 実行時 env を先に見るのは、ダッシュボードに貼るだけで済ませたいため
// （NEXT_PUBLIC_* はビルド時に焼き込まれるので値を変えるたび再ビルドが必要になる）。
// ローカル開発では .env.local の NEXT_PUBLIC_CF_BEACON_TOKEN にフォールバックする。
export async function getWebAnalyticsToken(): Promise<string | undefined> {
  const fromBuild = process.env.NEXT_PUBLIC_CF_BEACON_TOKEN?.trim();
  try {
    const { getCloudflareContext } = await import('@opennextjs/cloudflare');
    const fromRuntime = getCloudflareContext().env.CF_BEACON_TOKEN?.trim();
    return fromRuntime || fromBuild || undefined;
  } catch {
    // CF 外（next dev / next build）では実行時 env が無い
    return fromBuild || undefined;
  }
}

// Cloudflare Workers の KV バインディング（RATE_LIMIT）を取り出す。
// CF 実行時のみ存在し、ローカル next dev / 通常ビルドでは undefined を返す。
export async function getRateLimitKv(): Promise<KvStore | undefined> {
  try {
    const { getCloudflareContext } = await import('@opennextjs/cloudflare');
    const ctx = getCloudflareContext();
    const kv = ctx.env.RATE_LIMIT;
    if (!kv) return undefined;
    // KVNamespace は get/put が KvStore と構造的に一致する
    return kv as unknown as KvStore;
  } catch {
    // CF 外（next dev / next build）ではバインディングが無い
    return undefined;
  }
}
