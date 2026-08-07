import { NextResponse } from 'next/server';
import { AppError, toErrorResponse } from '@premeet/worker';
import { getStripe, PACKS, isPackId } from '@/lib/stripe';
import { getUserId } from '@/lib/auth';
import { appUrl } from '@/lib/env';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Stripe Checkout セッション作成（docs/04）。mode は payment のみ（サブスク不可）。
export async function POST(req: Request) {
  try {
    const body = (await req.json()) as { pack?: string };
    if (!isPackId(body.pack)) {
      throw new AppError('INVALID_INPUT', 'pack が不正です');
    }
    // 決済にはアカウントが必要（docs/04：未ログインは先にログインへ）
    const userId = await getUserId();
    if (!userId) {
      return NextResponse.json(
        { error: { code: 'AUTH_REQUIRED', message: 'ログインが必要です' } },
        { status: 401 },
      );
    }

    const pack = PACKS[body.pack];
    // 公開URLの読み出しは lib/env.ts に集約する（CLAUDE.md: 環境変数を直読みしない）
    const base = appUrl();
    const stripe = getStripe();
    const session = await stripe.checkout.sessions.create({
      mode: 'payment',
      client_reference_id: userId,
      metadata: { userId, pack: body.pack, credits: String(pack.credits) },
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: 'jpy',
            unit_amount: pack.amountJpy,
            product_data: { name: `PreMeet クレジット ${pack.label}（${pack.credits}回）` },
          },
        },
      ],
      success_url: `${base}/pricing?status=success`,
      cancel_url: `${base}/pricing?status=cancel`,
    });

    return NextResponse.json({ url: session.url });
  } catch (err) {
    // Stripe の生エラー文をそのまま返すと、設定不備の詳細が外に漏れる。
    // 想定内は AppError のコードで、想定外は定型文言で返し、実体はログにだけ残す
    // （Webhook 側と同じ作法に揃える）。
    if (!(err instanceof AppError)) {
      console.error('[api/checkout] 想定外エラー:', err);
      return NextResponse.json(
        {
          error: {
            code: 'STRIPE_ERROR',
            message: '購入手続きを開始できませんでした。時間をおいてお試しください。',
          },
        },
        { status: 500 },
      );
    }
    return NextResponse.json(toErrorResponse(err), { status: err.http });
  }
}
