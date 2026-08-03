import { AuthShell } from '@/components/auth-shell';
import { ForgotPasswordForm } from '@/components/forgot-password-form';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// 認証画面は検索結果に出す価値がなく、再設定リンクはURLにトークンを含む。
// クロール・索引の対象から明示的に外す。
export const metadata = { robots: { index: false, follow: false } };

export default function ForgotPassword() {
  return (
    <AuthShell
      title="パスワードの再設定"
      description="登録したメールアドレスに再設定用のリンクを送ります。"
      footer={<span />}
    >
      <ForgotPasswordForm />
    </AuthShell>
  );
}
