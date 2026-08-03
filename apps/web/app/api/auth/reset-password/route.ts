import { NextResponse } from 'next/server';
import { getAuthRepo } from '@/lib/db';
import { hashToken } from '@/lib/auth';
import { hashClientKey, readClientKeyInput } from '@/lib/password';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// パスワードの再設定。成功しても自動ログインはしない
// （再設定で全セッションを切る仕様なので、新しいパスワードで入り直してもらう）。
export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      token?: unknown;
      kdfVersion?: unknown;
      key?: unknown;
    };
    const token = typeof body.token === 'string' ? body.token : '';
    // パスワード本体は届かない。ブラウザで導出済みの鍵を保存する（docs/03）
    const derived = readClientKeyInput(body);
    if (!derived) {
      return NextResponse.json(
        {
          error: {
            code: 'INVALID_INPUT',
            message: '入力の形式が不正です。画面を再読み込みしてお試しください。',
          },
        },
        { status: 400 },
      );
    }
    if (!token) {
      return NextResponse.json(
        { error: { code: 'INVALID_TOKEN', message: 'リンクが不正です。' } },
        { status: 400 },
      );
    }

    const authRepo = await getAuthRepo();
    const ok = await authRepo.consumePasswordReset({
      tokenHash: await hashToken(token),
      passwordHash: await hashClientKey(derived.key, derived.kdfVersion),
    });
    if (!ok) {
      return NextResponse.json(
        {
          error: {
            code: 'INVALID_TOKEN',
            message:
              'リンクの有効期限が切れているか、既に使用されています。もう一度お試しください。',
          },
        },
        { status: 400 },
      );
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error('[api/auth/reset-password] 再設定に失敗:', err);
    return NextResponse.json(
      { error: { code: 'INTERNAL', message: '再設定に失敗しました。' } },
      { status: 500 },
    );
  }
}
