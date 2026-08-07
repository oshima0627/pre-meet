import { NextResponse } from 'next/server';
import Stripe from 'stripe';
import { getStripe, creditExpiryIso } from '@/lib/stripe';
import { getServerRepo } from '@/lib/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// 必ず署名検証する（docs/04）。検証なしで残高を増やすとリクエスト偽造で無限クレジットになる。
export async function POST(req: Request) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  const sig = req.headers.get('stripe-signature');
  if (!secret || !sig) {
    return NextResponse.json({ error: 'signature missing' }, { status: 400 });
  }

  // 署名検証には生ボディが必要。text() だと Workers/OpenNext の復号でマルチバイト
  // （日本語を含む charge.refunded 等）がズレて署名不一致になるため、生バイトを
  // そのまま渡し、UTF-8 デコードは Stripe SDK 側に任せる（byte-faithful 検証）。
  const raw = Buffer.from(await req.arrayBuffer());
  let event: Stripe.Event;
  try {
    // Cloudflare Workers では同期版の署名検証（Node crypto 依存）が使えないため、
    // SubtleCrypto を使う非同期版 constructEventAsync で検証する。
    event = await getStripe().webhooks.constructEventAsync(
      raw,
      sig,
      secret,
      undefined,
      Stripe.createSubtleCryptoProvider(),
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : 'invalid';
    return NextResponse.json({ error: `signature: ${message}` }, { status: 400 });
  }

  try {
    // 台帳への書き込みは repo に集約する（SQL をルートに散らすと、
    // 原子性・冪等性の担保がどこにあるか追えなくなる）
    const repo = await getServerRepo();

    if (event.type === 'checkout.session.completed') {
      const s = event.data.object;
      const userId = s.client_reference_id;
      const credits = Number(s.metadata?.credits ?? 0);
      const paymentIntentId =
        typeof s.payment_intent === 'string' ? s.payment_intent : null;
      if (userId && credits > 0) {
        // 付与は原子的・冪等（payments/credit_ledger を1トランザクション）。
        // 二重付与防止は Checkout の session_id の一意性で担保する。
        const granted = await repo.grantPurchaseCredits({
          userId,
          sessionId: s.id,
          paymentIntentId,
          amountJpy: s.amount_total ?? 0,
          credits,
          expiresAt: creditExpiryIso(),
        });
        // purchase は決済が確定したここでしか正しく取れない（画面側の
        // success_url は戻ってこない人がいるので取りこぼす）。
        // 再送された Webhook で二重計上しないよう、実際に付与できた時だけ記録する。
        if (granted) {
          await repo
            .logEvent({
              name: 'purchase',
              anonId: null,
              userId,
              props: {
                pack: s.metadata?.pack ?? null,
                credits,
                amountJpy: s.amount_total ?? 0,
              },
            })
            .catch(() => {});
        }
      }
    } else if (event.type === 'charge.refunded') {
      const charge = event.data.object;
      const paymentIntentId =
        typeof charge.payment_intent === 'string' ? charge.payment_intent : null;
      if (paymentIntentId) {
        // 返金も原子的・冪等に反映（再送しても二重減算しない）
        await repo.applyPurchaseRefund(paymentIntentId);
      }
    }
    return NextResponse.json({ received: true });
  } catch (err) {
    // DB 書き込み失敗は 500 で返し Stripe に再送させる（処理が冪等なので安全）。
    // 生のエラー文言は外へ出さず運用ログにのみ残す（情報漏洩を避ける）。
    console.error('[stripe/webhook] 処理失敗:', err);
    return NextResponse.json({ error: 'internal error' }, { status: 500 });
  }
}
