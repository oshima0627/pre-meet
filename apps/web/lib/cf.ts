import type { KvStore } from '@premeet/worker';

// リサーチ生成のジョブキュー（RESEARCH_QUEUE）を取り出す。
//
// 生成は waitUntil ではなく Queue に載せる。waitUntil はレスポンス送信後
// 「最大30秒」しか実行を延長せず、収集＋Stage1＋Stage2 で数分かかる生成は
// 必ず途中で殺されるため（レポートが queued のまま残る）。
// CF 外（next dev / build）では undefined を返す。
export async function getResearchQueue(): Promise<
  { send(body: unknown): Promise<void> } | undefined
> {
  try {
    const { getCloudflareContext } = await import('@opennextjs/cloudflare');
    return getCloudflareContext().env.RESEARCH_QUEUE;
  } catch {
    // CF 外（next dev / next build）ではバインディングが無い
    return undefined;
  }
}

// Cloudflare Web Analytics のビーコントークンを取り出す。
// 実行時 env を先に見るのは、ダッシュボードに貼るだけで済ませたいため
// （NEXT_PUBLIC_* はビルド時に焼き込まれるので値を変えるたび再ビルドが必要になる）。
// ローカル開発では .env.local の NEXT_PUBLIC_CF_BEACON_TOKEN にフォールバックする。
export async function getWebAnalyticsToken(): Promise<string | undefined> {
  // ローカル開発では絶対に出さない。トークンは wrangler.jsonc の vars に
  // 書いてあり、initOpenNextCloudflareForDev 経由で next dev からも読めてしまうため、
  // 「未設定なら出さない」だけでは本番の計測値にローカル閲覧が混ざる。
  if (process.env.NODE_ENV !== 'production') return undefined;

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
