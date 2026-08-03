// `wrangler types` で再生成可能。Workers バインディングの型。
interface CloudflareEnv {
  // 本体DB（Cloudflare D1）。Supabase(PostgreSQL) から移行済み
  DB?: D1Database;
  RATE_LIMIT?: KVNamespace;
  ASSETS: Fetcher;
  // Cloudflare Web Analytics のビーコントークン（HTMLに出る公開値。未設定なら計測しない）
  CF_BEACON_TOKEN?: string;
}
