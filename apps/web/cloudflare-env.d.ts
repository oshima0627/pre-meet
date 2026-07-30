// `wrangler types` で再生成可能。Workers バインディングの型。
interface CloudflareEnv {
  RATE_LIMIT?: KVNamespace;
  ASSETS: Fetcher;
  // Cloudflare Web Analytics のビーコントークン（HTMLに出る公開値。未設定なら計測しない）
  CF_BEACON_TOKEN?: string;
}
