import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { getAuthRepo, getServerRepo } from '@/lib/db';
import { startSession } from '@/lib/auth';
import { creditExpiryIso } from '@/lib/stripe';
import {
  exchangeCodeForIdentity,
  safeNextPath,
  OAUTH_COOKIE,
  type OAuthHandshake,
} from '@/lib/google-oauth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// 初回登録ボーナス（docs/06）。有効期限は購入分と同じ6ヶ月（docs/07）。
// Postgres 版は auth.users のトリガーで付与していたが D1 にトリガーは無いので
// ここで付ける。1人1回は credit_ledger の部分ユニーク索引で担保している。
const SIGNUP_BONUS_CREDITS = 3;

function parseHandshake(raw: string | undefined): OAuthHandshake | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<OAuthHandshake>;
    if (typeof v.state !== 'string' || typeof v.verifier !== 'string') return null;
    return {
      state: v.state,
      verifier: v.verifier,
      next: safeNextPath(typeof v.next === 'string' ? v.next : null),
    };
  } catch {
    return null;
  }
}

// Google OAuth のコールバック。セッション確立後、匿名で作った結果を
// ログインユーザーへマージする（「無料で作った結果を残したいからログイン」導線。docs/03）。
export async function GET(req: Request) {
  const url = new URL(req.url);
  const store = await cookies();
  const handshake = parseHandshake(store.get(OAUTH_COOKIE)?.value);

  const fail = (reason: string) => {
    const res = NextResponse.redirect(new URL(`/login?error=${reason}`, url.origin));
    res.cookies.delete(OAUTH_COOKIE);
    return res;
  };

  // Google 側で拒否・エラーになった場合
  if (url.searchParams.get('error')) return fail('denied');

  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  if (!code || !state || !handshake) return fail('state');
  // CSRF 対策：自分が発行した state と一致しない認可コードは受け取らない
  if (state !== handshake.state) return fail('state');

  try {
    const identity = await exchangeCodeForIdentity(code, handshake.verifier);

    const authRepo = await getAuthRepo();
    const userId = await authRepo.upsertUserWithSignupBonus({
      googleSub: identity.sub,
      email: identity.email,
      bonusCredits: SIGNUP_BONUS_CREDITS,
      bonusExpiresAt: creditExpiryIso(),
    });

    const session = await startSession(userId);

    // 匿名で作ったレポートを引き継ぐ。失敗してもログインは妨げない
    const anonId = store.get('pm_anon')?.value;
    if (anonId) {
      try {
        const repo = await getServerRepo();
        await repo.mergeAnonToUser(anonId, userId);
      } catch (err) {
        console.error('[auth/callback] 匿名マージに失敗:', err);
      }
    }

    const res = NextResponse.redirect(new URL(handshake.next, url.origin));
    res.cookies.set(session.name, session.value, session.options);
    res.cookies.delete(OAUTH_COOKIE);
    return res;
  } catch (err) {
    // トークン交換・DB 書き込みの失敗。原因は運用ログにのみ残す
    console.error('[auth/callback] ログイン処理に失敗:', err);
    return fail('exchange');
  }
}
