import { NextResponse } from 'next/server';
import {
  buildAuthorizationRequest,
  safeNextPath,
  OAUTH_COOKIE,
} from '@/lib/google-oauth';
import { useSecureCookie } from '@/lib/env';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// ログイン開始。Google の同意画面へ送る。
export async function GET(req: Request) {
  const url = new URL(req.url);
  const next = safeNextPath(url.searchParams.get('next'));

  let authorization: Awaited<ReturnType<typeof buildAuthorizationRequest>>;
  try {
    authorization = await buildAuthorizationRequest(next);
  } catch (err) {
    // 環境変数未設定などの構成ミス。ユーザーには定型文言のみ返す
    console.error('[auth/google] 認可URLの生成に失敗:', err);
    return NextResponse.redirect(new URL('/login?error=config', url.origin));
  }

  const res = NextResponse.redirect(authorization.url);
  res.cookies.set(OAUTH_COOKIE, JSON.stringify(authorization.handshake), {
    httpOnly: true,
    secure: useSecureCookie(),
    // Google からの戻りは外部ドメインからのトップレベル遷移なので lax が必要
    sameSite: 'lax',
    path: '/',
    maxAge: 10 * 60, // 同意画面の滞在時間ぶんだけ。長く残さない
  });
  return res;
}
