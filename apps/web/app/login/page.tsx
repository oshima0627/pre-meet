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

export default async function Login({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const params = await searchParams;
  const next = safeNextPath(params.next);
  // 既にログイン済みならログイン画面を見せず戻り先へ送る
  if (await getUserId()) redirect(next);

  const signupHref = `/signup?next=${encodeURIComponent(next)}`;

  return (
    <AuthShell title="ログイン" description="メールアドレスとパスワードでログインします。">
      <AuthForm mode="login" next={next} passwordMinLength={PASSWORD_MIN_LENGTH} />

      <div className="mt-4 text-center">
        <a
          href="/forgot-password"
          className="text-xs text-slate-500 hover:text-slate-700 hover:underline"
        >
          パスワードをお忘れですか？
        </a>
      </div>

      <p className="mt-6 border-t border-slate-100 pt-6 text-center text-sm text-slate-600">
        アカウントをお持ちでない場合は{' '}
        <a href={signupHref} className="font-semibold text-indigo-600 hover:underline">
          新規登録
        </a>
      </p>
    </AuthShell>
  );
}
