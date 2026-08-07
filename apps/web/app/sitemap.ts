import type { MetadataRoute } from 'next';
import { appUrl } from '@/lib/env';

// 公開URLの読み出しは lib/env.ts に集約する（CLAUDE.md: 環境変数を直読みしない）
const SITE_URL = appUrl();

// 会員向け・生成物のページは載せない。
//   /login /signup /forgot-password /reset-password  認証画面
//             （再設定リンクはトークン付きなので特に索引させてはいけない）
//   /reports  ログイン中ユーザーの生成履歴
//   /r/[slug] 個別のリサーチシート。有料機能の共有リンクであり、
//             他人の会社情報を検索結果に出すことになるため索引させない
const paths: Array<{
  path: string;
  changeFrequency: MetadataRoute.Sitemap[number]['changeFrequency'];
  priority: number;
}> = [
  { path: '/', changeFrequency: 'weekly', priority: 1 },
  { path: '/pricing', changeFrequency: 'monthly', priority: 0.8 },
  { path: '/bot', changeFrequency: 'yearly', priority: 0.3 },
  // 掲載停止の要請先。クロールされた企業が辿り着けることに意味がある
  { path: '/contact', changeFrequency: 'yearly', priority: 0.3 },
  { path: '/terms', changeFrequency: 'yearly', priority: 0.1 },
  { path: '/privacy', changeFrequency: 'yearly', priority: 0.1 },
  { path: '/tokushoho', changeFrequency: 'yearly', priority: 0.1 },
];

export default function sitemap(): MetadataRoute.Sitemap {
  const lastModified = new Date();

  return paths.map(({ path, changeFrequency, priority }) => ({
    url: path === '/' ? SITE_URL : `${SITE_URL}${path}`,
    lastModified,
    changeFrequency,
    priority,
  }));
}
