// 環境変数は必ず型付きで読む（CLAUDE.md）。process.env.X! を直に書かない。

function requireEnv(key: string): string {
  const v = process.env[key];
  if (!v || v.trim() === '') {
    throw new Error(`環境変数 ${key} が未設定です（.env.example を参照）`);
  }
  return v.trim();
}

// アプリの公開URL。OAuth の redirect_uri と Stripe の戻り先に使う。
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

export interface GoogleOAuthConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

export function googleOAuthConfig(): GoogleOAuthConfig {
  return {
    clientId: requireEnv('GOOGLE_CLIENT_ID'),
    clientSecret: requireEnv('GOOGLE_CLIENT_SECRET'),
    redirectUri: `${appUrl()}/auth/callback`,
  };
}
