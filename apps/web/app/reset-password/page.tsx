import { PASSWORD_MIN_LENGTH } from '@/lib/password';
import { AuthShell } from '@/components/auth-shell';
import { ResetPasswordForm } from '@/components/reset-password-form';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// 認証画面は検索結果に出す価値がなく、再設定リンクはURLにトークンを含む。
// クロール・索引の対象から明示的に外す。
export const metadata = { robots: { index: false, follow: false } };

export default async function ResetPassword({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  const { token } = await searchParams;

  // トークンの有効性はここでは判定しない。判定するには DB を引く必要があり、
  // メールのプレビュー取得等でリンクを踏まれただけで使用済みになりかねない。
  // 実際の検証と消費は送信時（/api/auth/reset-password）に一度だけ行う。
  if (!token) {
    return (
      <AuthShell
        title="パスワードの再設定"
        description="リンクが正しくありません。"
        footer={<span />}
      >
        <div className="text-center">
          <p className="text-sm leading-relaxed text-slate-600">
            再設定リンクが不完全です。メール内のURLをそのまま開いてください。
          </p>
          <a
            href="/forgot-password"
            className="mt-6 inline-block text-sm font-medium text-indigo-600 hover:underline"
          >
            再設定リンクを送り直す
          </a>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title="パスワードの再設定"
      description="新しいパスワードを設定してください。"
      footer={<span />}
    >
      <ResetPasswordForm token={token} passwordMinLength={PASSWORD_MIN_LENGTH} />
    </AuthShell>
  );
}
