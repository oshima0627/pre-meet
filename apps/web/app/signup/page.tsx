import { redirect } from 'next/navigation';
import { getUserId, safeNextPath } from '@/lib/auth';
import { PASSWORD_MIN_LENGTH } from '@/lib/password';
import { AuthForm } from '@/components/auth-form';
import { AuthShell } from '@/components/auth-shell';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// 認証画面は検索結果に出す価値がなく、再設定リンクはURLにトークンを含む。
// クロール・索引の対象から明示的に外す。
export const metadata = { robots: { index: false, follow: false } };

export default async function Signup({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const params = await searchParams;
  const next = safeNextPath(params.next);
  if (await getUserId()) redirect(next);

  const loginHref = `/login?next=${encodeURIComponent(next)}`;

  return (
    <AuthShell
      title="新規登録"
      description="結果の保存とクレジット購入にはアカウントが必要です。"
      badge={
        // 初回ボーナスは転換の主要な動機なので目立たせる（docs/03）
        <div className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700 ring-1 ring-inset ring-indigo-100">
          <span aria-hidden>🎁</span>
          初回登録で 3 クレジット無料
        </div>
      }
    >
      <AuthForm mode="signup" next={next} passwordMinLength={PASSWORD_MIN_LENGTH} />

      <p className="mt-6 border-t border-slate-100 pt-6 text-center text-sm text-slate-600">
        既にアカウントをお持ちの場合は{' '}
        <a href={loginHref} className="font-semibold text-indigo-600 hover:underline">
          ログイン
        </a>
      </p>
    </AuthShell>
  );
}
