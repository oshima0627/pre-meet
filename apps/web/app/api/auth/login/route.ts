import { NextResponse } from 'next/server';
import {
  bumpLoginAttempt,
  checkLoginAttempt,
  clearLoginAttempts,
} from '@premeet/worker';
import { getAuthRepo } from '@/lib/db';
import { getKv } from '@/lib/kv';
import { getRateLimitKv } from '@/lib/cf';
import { getIpHash } from '@/lib/request';
import { establishSession, hashForKey } from '@/lib/auth';
import { normalizeEmail, readClientKeyInput, verifyClientKey } from '@/lib/password';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// 「メールが存在しない」と「パスワードが違う」を区別しない。
// 区別できると登録済みアドレスの洗い出しに使われる
const GENERIC_FAILURE = {
  error: {
    code: 'INVALID_CREDENTIALS',
    message: 'メールアドレスまたはパスワードが違います。',
  },
};

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      email?: unknown;
      kdfVersion?: unknown;
      key?: unknown;
    };
    const email = normalizeEmail(body.email);
    // パスワード本体は届かない。ブラウザで導出済みの鍵を照合する（docs/03）
    const derived = readClientKeyInput(body);
    if (!email || !derived) {
      return NextResponse.json(GENERIC_FAILURE, { status: 401 });
    }

    // 総当たり対策。アカウント単位とIP単位の両方を見る（guard.ts）
    const kv = getKv(await getRateLimitKv());
    const attempt = {
      emailHash: await hashForKey(email),
      ipHash: await getIpHash(),
    };
    const gate = await checkLoginAttempt(kv, attempt);
    if (!gate.allowed) {
      return NextResponse.json(
        {
          error: {
            code: 'RATE_LIMITED',
            message:
              'ログインの試行回数が上限に達しました。しばらくしてからお試しください。',
          },
        },
        { status: 429 },
      );
    }

    const authRepo = await getAuthRepo();
    const found = await authRepo.getUserCredentials(email);
    const ok = found ? await verifyClientKey(derived.key, found.passwordHash) : false;
    if (!found || !ok) {
      await bumpLoginAttempt(kv, attempt);
      return NextResponse.json(GENERIC_FAILURE, { status: 401 });
    }

    // 本人の失敗カウントだけ戻す（IP側は他アカウントへの総当たり枠なので戻さない）
    await clearLoginAttempts(kv, attempt.emailHash);

    const session = await establishSession(found.userId);
    const res = NextResponse.json({ ok: true });
    res.cookies.set(session.name, session.value, session.options);
    return res;
  } catch (err) {
    console.error('[api/auth/login] ログインに失敗:', err);
    return NextResponse.json(
      { error: { code: 'INTERNAL', message: 'ログインに失敗しました。' } },
      { status: 500 },
    );
  }
}
