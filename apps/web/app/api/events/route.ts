import { NextResponse } from 'next/server';
import { getServerRepo } from '@/lib/db';
import { getViewerIdentity } from '@/lib/request';
import { isClientEventName, sanitizeProps } from '@/lib/events';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// KPI 計測の受け口（docs/03 events）。
// ここは「測るためだけ」の経路なので、失敗しても 204 を返して画面を壊さない。
// 匿名IDは発行しない（新規発行は生成リクエスト時のみ）。Cookie が無ければ
// anon_id は null のまま記録する — 計測のために Cookie を増やさないため。
export async function POST(req: Request) {
  try {
    const body = (await req.json()) as { name?: unknown; props?: unknown };
    // 未知の名前は黙って捨てる（events テーブルを自由書き込み先にしない）
    if (!isClientEventName(body.name)) return new NextResponse(null, { status: 204 });

    const [{ userId, anonId }, repo] = await Promise.all([
      getViewerIdentity(),
      getServerRepo(),
    ]);
    await repo.logEvent({
      name: body.name,
      anonId,
      userId,
      props: { ...sanitizeProps(body.props) },
    });
  } catch {
    // 計測の失敗で画面側にエラーを出さない
  }
  return new NextResponse(null, { status: 204 });
}
