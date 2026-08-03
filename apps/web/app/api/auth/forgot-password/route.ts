import { NextResponse } from 'next/server';
import { checkResetRequest } from '@premeet/worker';
import { getAuthRepo } from '@/lib/db';
import { getKv } from '@/lib/kv';
import { getRateLimitKv } from '@/lib/cf';
import { getIpHash } from '@/lib/request';
import { hashForKey, hashToken, newSessionToken } from '@/lib/auth';
import { normalizeEmail } from '@/lib/password';
import { sendPasswordResetMail } from '@/lib/email';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// 再設定リンクの有効期限。短いほど安全だが、メール受信のラグを考えて30分。
const RESET_TTL_MINUTES = 30;

// 「送りました」しか返さない。アドレスが登録済みかどうかを応答から
// 判別できると、登録済みアドレスの洗い出しに使われる。
const ALWAYS_OK = NextResponse.json({ ok: true });

export async function POST(req: Request) {
  let email: string | null = null;
  try {
    const body = (await req.json()) as { email?: unknown };
    email = normalizeEmail(body.email);
  } catch {
    return ALWAYS_OK;
  }
  if (!email) return ALWAYS_OK;

  try {
    // Resend の送信枠を消費する操作なので、ログインより厳しく絞る。
    // アドレスの存在に関わらず枠を消費させ、回数差から存在を推測されないようにする
    const kv = getKv(await getRateLimitKv());
    const gate = await checkResetRequest(kv, {
      emailHash: await hashForKey(email),
      ipHash: await getIpHash(),
    });
    if (!gate.allowed) return ALWAYS_OK;

    const authRepo = await getAuthRepo();
    const userId = await authRepo.findUserIdByEmail(email);
    if (!userId) return ALWAYS_OK;

    // メールに載せるのは生トークン、DB に入れるのは SHA-256 だけ
    const token = newSessionToken();
    await authRepo.createPasswordReset({
      tokenHash: await hashToken(token),
      userId,
      expiresAt: new Date(Date.now() + RESET_TTL_MINUTES * 60 * 1000).toISOString(),
    });
    await sendPasswordResetMail(email, token, RESET_TTL_MINUTES);
  } catch (err) {
    // 送信失敗も含めて応答は変えない（原因は運用ログにのみ残す）
    console.error('[api/auth/forgot-password] 再設定メールの送信に失敗:', err);
  }
  return ALWAYS_OK;
}
