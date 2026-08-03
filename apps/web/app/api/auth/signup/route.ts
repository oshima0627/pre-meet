import { NextResponse } from 'next/server';
import { checkSignupAttempt } from '@premeet/worker';
import { getAuthRepo } from '@/lib/db';
import { getKv } from '@/lib/kv';
import { getRateLimitKv } from '@/lib/cf';
import { getIpHash, todayUtc } from '@/lib/request';
import { establishSession } from '@/lib/auth';
import { creditExpiryIso } from '@/lib/stripe';
import { hashClientKey, normalizeEmail, readClientKeyInput } from '@/lib/password';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// 初回登録ボーナス（docs/06）。有効期限は購入分と同じ6ヶ月（docs/07）。
// 1人1回であることは credit_ledger の部分ユニーク索引で担保している。
const SIGNUP_BONUS_CREDITS = 3;

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      email?: unknown;
      kdfVersion?: unknown;
      key?: unknown;
    };
    const email = normalizeEmail(body.email);
    // パスワード本体は届かない。ブラウザで導出済みの鍵を受け取る（docs/03）
    const derived = readClientKeyInput(body);
    if (!email) {
      return NextResponse.json(
        {
          error: {
            code: 'INVALID_INPUT',
            message: 'メールアドレスの形式が正しくありません。',
          },
        },
        { status: 400 },
      );
    }
    if (!derived) {
      // 正規の画面からは起きない（起きるならリクエストの改変か版ズレ）
      return NextResponse.json(
        {
          error: {
            code: 'INVALID_INPUT',
            message: '登録情報の形式が不正です。画面を再読み込みしてお試しください。',
          },
        },
        { status: 400 },
      );
    }

    // 登録＝ボーナス3クレジット付与＝原価が動く操作なので、IP単位で絞る（docs/06）
    const kv = getKv(await getRateLimitKv());
    const gate = await checkSignupAttempt(kv, await getIpHash(), todayUtc());
    if (!gate.allowed) {
      return NextResponse.json(
        {
          error: {
            code: 'RATE_LIMITED',
            message: '登録の回数が上限に達しました。時間をおいてお試しください。',
          },
        },
        { status: 429 },
      );
    }

    const authRepo = await getAuthRepo();
    const userId = await authRepo.createUserWithSignupBonus({
      email,
      passwordHash: await hashClientKey(derived.key, derived.kdfVersion),
      bonusCredits: SIGNUP_BONUS_CREDITS,
      bonusExpiresAt: creditExpiryIso(),
    });
    // null = メール重複。既存アカウントには一切触れていない
    if (!userId) {
      return NextResponse.json(
        {
          error: {
            code: 'EMAIL_TAKEN',
            message:
              'このメールアドレスは既に登録されています。ログインしてください。',
          },
        },
        { status: 409 },
      );
    }

    const session = await establishSession(userId);
    const res = NextResponse.json({ ok: true });
    res.cookies.set(session.name, session.value, session.options);
    return res;
  } catch (err) {
    console.error('[api/auth/signup] 登録に失敗:', err);
    return NextResponse.json(
      { error: { code: 'INTERNAL', message: '登録に失敗しました。' } },
      { status: 500 },
    );
  }
}
