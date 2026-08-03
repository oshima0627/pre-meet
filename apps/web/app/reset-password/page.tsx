import { getAuthRepo } from '@/lib/db';
import { hashToken } from '@/lib/auth';
import { PASSWORD_MIN_LENGTH } from '@/lib/password';
import { AuthShell } from '@/components/auth-shell';
import { ResetPasswordForm } from '@/components/reset-password-form';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// 認証画面は検索結果に出す価値がなく、再設定リンクはURLにトークンを含む。
// クロール・索引の対象から明示的に外す。
export const metadata = { robots: { index: false, follow: false } };

function InvalidLink() {
  return (
    <AuthShell
      title="パスワードの再設定"
      description="リンクが無効です。"
      footer={<span />}
    >
      <div className="text-center">
        <p className="text-sm leading-relaxed text-slate-600">
          有効期限が切れているか、既に使用されたリンクです。
          <br />
          お手数ですが、もう一度お送りください。
        </p>
        <a
          href="/forgot-password"
          className="btn-primary mt-6 inline-block px-6"
        >
          再設定リンクを送り直す
        </a>
      </div>
    </AuthShell>
  );
}

export default async function ResetPassword({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  const { token } = await searchParams;
  if (!token) return <InvalidLink />;

  // メールを引くのは、鍵導出のソルトをログイン時と同じ値で再現するため
  // （ソルトはメールから作る。docs/03）。ここは読み取りだけでトークンを
  // 消費しないので、メールのプレビュー取得等でリンクを踏まれても無効化されない。
  let email: string | null = null;
  try {
    const authRepo = await getAuthRepo();
    email = await authRepo.findPasswordResetEmail(await hashToken(token));
  } catch (err) {
    console.error('[reset-password] トークンの照会に失敗:', err);
  }
  if (!email) return <InvalidLink />;

  return (
    <AuthShell
      title="パスワードの再設定"
      description={`${email} の新しいパスワードを設定します。`}
      footer={<span />}
    >
      <ResetPasswordForm
        token={token}
        email={email}
        passwordMinLength={PASSWORD_MIN_LENGTH}
      />
    </AuthShell>
  );
}
