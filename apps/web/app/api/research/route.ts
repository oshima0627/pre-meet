import { NextResponse } from 'next/server';
import {
  abandonResearch,
  beginResearch,
  finishResearch,
  loadConfig,
  toErrorResponse,
  AppError,
  type HandleResearchInput,
  type ResearchJob,
} from '@premeet/worker';
import { getServerRepo } from '@/lib/db';
import { getKv } from '@/lib/kv';
import { getRateLimitKv, getResearchQueue } from '@/lib/cf';
import {
  getIpHash,
  getOrCreateAnonId,
  setAnonCookie,
  todayUtc,
} from '@/lib/request';
import { getUserId } from '@/lib/auth';
import type { OwnContext } from '@premeet/shared';

// 生成は最大90秒（docs/01）。Node ランタイムで動かす（CF Pages では edge 化が必要）。
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface Body {
  input?: string;
  inputType?: 'url' | 'name';
  tier?: 'free' | 'paid';
  // 自社文脈（用途・自社サービス等）。型は shared を単一の情報源とする（CLAUDE.md）。
  ownContext?: OwnContext | null;
}

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as Body;
    if (!body.input || typeof body.input !== 'string') {
      throw new AppError('INVALID_INPUT', 'input が必要です');
    }

    const [userId, ipHash, anon] = await Promise.all([
      getUserId(),
      getIpHash(),
      getOrCreateAnonId(),
    ]);

    const input: HandleResearchInput = {
      input: body.input,
      inputType: body.inputType === 'name' ? 'name' : 'url',
      tier: body.tier === 'paid' ? 'paid' : 'free',
      ownContext: body.ownContext ?? null,
      userId,
      anonId: anon.anonId,
      ipHash,
      date: todayUtc(),
    };

    const config = loadConfig();
    const repo = await getServerRepo();
    // 本番は Cloudflare KV（共有）、ローカルはメモリにフォールバック
    const kv = getKv(await getRateLimitKv());
    const deps = { repo, kv, config };

    // 前半（同期）: 検証・キャッシュ確認・課金・レポート作成まで
    const begin = await beginResearch(deps, input);

    // KPI 計測（失敗しても本流を止めない。docs/03 events）
    void repo
      .logEvent({
        name: 'submit_url',
        anonId: anon.anonId,
        userId,
        props: { tier: input.tier, cached: begin.kind === 'cached' },
      })
      .catch(() => {});

    // キャッシュヒットは即結果を返す（生成なし）
    let payload:
      | { slug: string; status: 'done'; cached: true; report: unknown }
      | { slug: string; reportId: string; status: 'queued'; cached: false };
    if (begin.kind === 'cached') {
      payload = {
        slug: begin.slug,
        status: 'done',
        cached: true,
        report: begin.report,
      };
    } else {
      // 生成本体は Queue に流してリクエストから切り離す。
      // waitUntil はレスポンス送信後30秒しか実行を延長しないため、数分かかる
      // 生成をそこに載せると必ず途中で殺され、レポートが queued のまま残る。
      // クライアントは /api/status/[slug] をポーリングして完了を待つ。
      const job: ResearchJob = {
        kind: 'research',
        input,
        reportId: begin.reportId,
        startUrl: begin.startUrl,
      };
      const queue = await getResearchQueue();
      if (queue) {
        try {
          await queue.send(job);
        } catch (err) {
          // 投入できなければ生成は永遠に始まらない。消費済みクレジットを
          // ここで返しておかないと、ユーザーは残高だけ失う
          console.error('[api/research] キュー投入に失敗:', err);
          await abandonResearch(deps, input, begin.reportId, 'AI_FAILED');
          throw new AppError('AI_FAILED');
        }
      } else {
        // next dev 等、Queue バインディングが無い環境。プロセスが生き続けるので
        // その場で走らせるだけでよい（本番＝Workers ではここには来ない）
        void finishResearch(deps, input, begin.reportId, begin.startUrl);
      }
      payload = {
        slug: begin.slug,
        reportId: begin.reportId,
        status: 'queued',
        cached: false,
      };
    }

    const res = NextResponse.json(payload);
    // 匿名IDを発行した場合は Cookie を保存（次回以降のレート制限・履歴紐付け・ポーリング認可）
    if (anon.isNew) {
      const c = setAnonCookie(anon.anonId);
      res.cookies.set(c.name, c.value, c.options);
    }
    return res;
  } catch (err) {
    const status = err instanceof AppError ? err.http : 500;
    // 想定外エラー（UNKNOWN）は原因が握りつぶされるため、本番ログに実体を残す。
    // AppError は想定内なので出さない（ログ汚染を避ける）。
    // 想定外エラーは運用ログに実体を残す（ユーザーには定型文言のみ返す）。
    if (!(err instanceof AppError)) {
      console.error('[api/research] 想定外エラー:', err);
    }
    return NextResponse.json(toErrorResponse(err), { status });
  }
}
