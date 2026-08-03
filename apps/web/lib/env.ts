// 環境変数は必ず型付きで読む（CLAUDE.md）。process.env.X! を直に書かない。

function requireEnv(key: string): string {
  const v = process.env[key];
  if (!v || v.trim() === '') {
    throw new Error(`環境変数 ${key} が未設定です（.env.example を参照）`);
  }
  return v.trim();
}

// アプリの公開URL。メール内リンクと Stripe の戻り先に使う。
export function appUrl(): string {
  return (process.env.NEXT_PUBLIC_APP_URL?.trim() || 'http://localhost:3000').replace(
    /\/$/,
    '',
  );
}

// Cookie に Secure を付けるか。http のローカル開発では付けるとログインできない。
export function useSecureCookie(): boolean {
  return appUrl().startsWith('https://');
}

export interface ResendConfig {
  apiKey: string;
  from: string;
}

export function resendConfig(): ResendConfig {
  return {
    apiKey: requireEnv('RESEND_API_KEY'),
    // 例: PreMeet <noreply@nexeed-lab.com>。Resend で検証済みのドメインであること
    from: requireEnv('MAIL_FROM'),
  };
}
