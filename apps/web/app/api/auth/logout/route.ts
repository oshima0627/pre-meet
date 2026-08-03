import { NextResponse } from 'next/server';
import { endSession } from '@/lib/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// ログアウト。POST のみ受ける（GET だと画像埋め込み等で強制ログアウトさせられる）。
export async function POST() {
  const cleared = await endSession();
  const res = NextResponse.json({ ok: true });
  res.cookies.set(cleared.name, cleared.value, cleared.options);
  return res;
}
