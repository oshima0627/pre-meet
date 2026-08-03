// `wrangler types` で再生成可能。Workers バインディングの型。
interface CloudflareEnv {
  // 本体DB（Cloudflare D1）。Supabase(PostgreSQL) から移行済み
  DB?: D1Database;
  RATE_LIMIT?: KVNamespace;
  ASSETS: Fetcher;
  // リサーチ生成のジョブキュー。waitUntil（レスポンス後30秒まで）では
  // 数分かかる生成を完了できないため、生成はここに流して切り離す
  RESEARCH_QUEUE?: Queue;
  // Cloudflare Web Analytics のビーコントークン（HTMLに出る公開値。未設定なら計測しない）
  CF_BEACON_TOKEN?: string;
}
