import { redirect } from 'next/navigation';
import { getUserId } from '@/lib/auth';
import { safeNextPath } from '@/lib/google-oauth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// ログイン失敗の理由をユーザー向けの文言にする（内部の例外文言は出さない）
const ERROR_MESSAGES: Record<string, string> = {
  denied: 'Google 側でログインがキャンセルされました。',
  state: 'ログインの有効期限が切れました。お手数ですが、もう一度お試しください。',
  exchange: 'ログインに失敗しました。時間をおいてもう一度お試しください。',
  config: 'ログインを一時的にご利用いただけません。',
};

export default async function Login({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; next?: string }>;
}) {
  const params = await searchParams;
  const next = safeNextPath(params.next ?? null);
  // 既にログイン済みならログイン画面を見せず戻り先へ送る
  if (await getUserId()) redirect(next);

  const error = params.error ? ERROR_MESSAGES[params.error] : undefined;
  const startUrl = `/api/auth/google?next=${encodeURIComponent(next)}`;

  return (
    <main className="flex flex-col items-center py-6 sm:py-12">
      <div className="w-full max-w-md">
        <div className="text-center">
          <h1 className="text-2xl font-bold tracking-tight">ログイン / 新規登録</h1>
          <p className="mt-2 text-sm text-slate-600">
            結果の保存とクレジット購入にはアカウントが必要です。
          </p>
          {/* 初回ボーナスは転換の主要な動機なので目立たせる（docs/03） */}
          <div className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700 ring-1 ring-inset ring-indigo-100">
            <span aria-hidden>🎁</span>
            初回登録で 3 クレジット無料
          </div>
        </div>

        <div className="card mt-6 p-6 sm:p-8">
          {/* state / PKCE verifier の発行はサーバー側（/api/auth/google）で行うので、
              ボタンは単なるリンクでよい。ログイン画面にクライアントJSを持ち込まない */}
          <a
            href={startUrl}
            className="flex w-full items-center justify-center gap-3 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 shadow-sm transition hover:bg-slate-50"
          >
            <GoogleIcon />
            Google で続ける
          </a>

          <p className="mt-4 text-center text-xs text-slate-500">
            パスワードは不要です。お使いの Google アカウントでログインできます。
          </p>

          {error && (
            <p className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">
              {error}
            </p>
          )}
        </div>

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
      </div>
    </main>
  );
}

// Google 公式配色のGマーク（外部依存を増やさないためインラインSVG）
function GoogleIcon() {
  return (
    <svg className="h-5 w-5" viewBox="0 0 24 24" aria-hidden>
      <path
        fill="#4285F4"
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z"
      />
      <path
        fill="#34A853"
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84A11 11 0 0 0 12 23z"
      />
      <path
        fill="#FBBC05"
        d="M5.84 14.1a6.6 6.6 0 0 1 0-4.2V7.06H2.18a11 11 0 0 0 0 9.88l3.66-2.84z"
      />
      <path
        fill="#EA4335"
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84C6.71 7.31 9.14 5.38 12 5.38z"
      />
    </svg>
  );
}
