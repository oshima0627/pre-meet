import { getWebAnalyticsToken } from '@/lib/cf';

// Cloudflare Web Analytics のビーコン。
// Cookie を置かず個人を識別しないため、本サービスの「個人情報を扱わない」方針と両立する。
// トークン未設定なら何も出力しない（ローカル開発や未登録環境で余計な外部リクエストを出さない）。
export async function WebAnalytics() {
  const token = await getWebAnalyticsToken();
  if (!token) return null;

  return (
    <script
      // Cloudflare が配布するスニペットと同じ module 形式（module は既定で defer 相当）
      type="module"
      src="https://static.cloudflareinsights.com/beacon.min.js"
      // App Router のクライアント遷移も1PVとして数えたいので spa を有効にする
      data-cf-beacon={JSON.stringify({ token, spa: true })}
    />
  );
}
