import type { MetadataRoute } from 'next';

const SITE_URL = (process.env.NEXT_PUBLIC_APP_URL ?? 'https://pre-meet.nexeed-lab.com').replace(
  /\/$/,
  ''
);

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
