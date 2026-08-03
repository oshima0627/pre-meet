import { NextResponse } from 'next/server';
import { getUserId } from '@/lib/auth';
import { getServerRepo } from '@/lib/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// クレジット残高（docs/04）。集計対象はセッションから解決した自分の user_id のみ。
// クライアントから user_id を受け取らないことで、他人の残高を引けなくしている。
export async function GET() {
  try {
    const userId = await getUserId();
    if (!userId) return NextResponse.json({ balance: 0 });
    const repo = await getServerRepo();
    return NextResponse.json({ balance: await repo.getCreditBalance(userId) });
  } catch {
    return NextResponse.json({ balance: 0 });
  }
}
