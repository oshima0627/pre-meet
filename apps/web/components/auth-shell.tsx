import type { ReactNode } from 'react';

// 認証系ページ（ログイン / 新規登録 / パスワード再設定）の共通レイアウト。
// 4画面で同じ枠を使い回すために切り出している。
export function AuthShell({
  title,
  description,
  badge,
  children,
  footer,
}: {
  title: string;
  description: string;
  badge?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <main className="flex flex-col items-center py-6 sm:py-12">
      <div className="w-full max-w-md">
        <div className="text-center">
          <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
          <p className="mt-2 text-sm text-slate-600">{description}</p>
          {badge}
        </div>

        <div className="card mt-6 p-6 sm:p-8">{children}</div>

        {footer ?? (
          <p className="mt-6 text-center text-xs leading-relaxed text-slate-400">
            続行すると
            <a href="/terms" className="text-slate-500 hover:underline">
              利用規約
            </a>
            ・
            <a href="/privacy" className="text-slate-500 hover:underline">
              プライバシーポリシー
            </a>
            に同意したものとみなされます。
          </p>
        )}
      </div>
    </main>
  );
}
