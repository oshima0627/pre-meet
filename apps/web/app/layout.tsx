import type { Metadata } from 'next';
import './globals.css';
import { SiteHeader } from '@/components/site-header';
import { WebAnalytics } from '@/components/web-analytics';
import { appUrl } from '@/lib/env';

const SITE_NAME = 'PreMeet';
const DESCRIPTION =
  'BtoB営業の商談前リサーチを自動化。企業URLを入れるだけで、想定課題・切り口・ヒアリング質問・想定反論までを構造化して出力します。';

export const metadata: Metadata = {
  // OGP の画像・URL は絶対URLでなければ効かない。基準URLを与えておくと
  // 各ページは相対パスのまま書ける
  metadataBase: new URL(appUrl()),
  title: {
    default: 'PreMeet — 会社URLで商談前リサーチを1枚に',
    // 各ページが title を出せば「料金 | PreMeet」のように出る。
    // これが無いと全ページのタブが同じ文字列になり、履歴からも探せない
    template: `%s | ${SITE_NAME}`,
  },
  description: DESCRIPTION,
  applicationName: SITE_NAME,
  openGraph: {
    type: 'website',
    siteName: SITE_NAME,
    locale: 'ja_JP',
    url: '/',
    title: 'PreMeet — 会社URLで商談前リサーチを1枚に',
    description: DESCRIPTION,
  },
  twitter: {
    card: 'summary',
    title: 'PreMeet — 会社URLで商談前リサーチを1枚に',
    description: DESCRIPTION,
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ja">
      <body>
        {/* ヘッダーは画面上部に貼り付け、スクロールでもブランドと残高を常に見せる。
            半透明＋ブラーで背景のグラデが透けるモダンな見せ方にする。
            印刷時は不要なので no-print で落とす。 */}
        <header className="no-print sticky top-0 z-40 border-b border-slate-200/70 bg-white/70 backdrop-blur-md">
          <div className="mx-auto max-w-4xl px-4">
            <SiteHeader />
          </div>
        </header>

        <div className="mx-auto max-w-4xl px-4 py-8 sm:py-10">
          <div className="animate-fade-up">{children}</div>

          <footer className="no-print mt-20 border-t border-slate-200/70 pt-6 text-xs text-slate-600">
            <div className="flex flex-wrap gap-x-4 gap-y-1">
              <a href="/contact" className="transition hover:text-slate-900">
                お問い合わせ
              </a>
              <a href="/terms" className="transition hover:text-slate-900">
                利用規約
              </a>
              <a href="/privacy" className="transition hover:text-slate-900">
                プライバシーポリシー
              </a>
              <a href="/tokushoho" className="transition hover:text-slate-900">
                特定商取引法に基づく表記
              </a>
              <a href="/bot" className="transition hover:text-slate-900">
                クロールポリシー
              </a>
            </div>
            <p className="mt-2 text-slate-600">© {SITE_NAME}</p>
          </footer>
        </div>

        <WebAnalytics />
      </body>
    </html>
  );
}
