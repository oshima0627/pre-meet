import type { MetadataRoute } from 'next';
import { appUrl } from '@/lib/env';

// robots.txt。sitemap.ts があっても、その所在を宣言する場所がここにしか無い。
// 非公開・会員向けの経路は sitemap から外すだけでなく、明示的に拒否する
// （共有リンクを踏んだクローラが /r/[slug] を辿ると、他社の情報が検索結果に出る）。
export default function robots(): MetadataRoute.Robots {
  const base = appUrl();
  return {
    rules: [
      {
        userAgent: '*',
        allow: '/',
        disallow: [
          '/api/',
          '/r/', // 個別のリサーチシート
          '/reports', // 生成履歴
          '/login',
          '/signup',
          '/forgot-password',
          '/reset-password',
        ],
      },
    ],
    sitemap: `${base}/sitemap.xml`,
    host: base,
  };
}
