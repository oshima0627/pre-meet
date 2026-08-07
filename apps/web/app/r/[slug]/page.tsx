import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getServerRepo } from '@/lib/db';
import { getViewerIdentity } from '@/lib/request';
import { ReportView } from '@/components/report-view';
import { ReportActions } from '@/components/report-actions';
import { TrackEvent } from '@/components/track-event';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// タブ・履歴・ブックマークで「どの会社のシートか」が分かるようにする。
// 索引は明示的に拒否する（他社の情報を検索結果に出さないため。sitemap.ts と同じ判断）。
export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const robots = { index: false, follow: false };
  try {
    const viewer = await getViewerIdentity();
    const repo = await getServerRepo();
    const report = await repo.getReportBySlug(slug, viewer);
    if (!report) return { title: 'リサーチシート', robots };
    const name = report.company.name ?? report.company.domain;
    return {
      title: `${name} の商談前リサーチ`,
      description: `${name}（${report.company.domain}）の公開情報をもとにしたリサーチシートです。`,
      robots,
    };
  } catch {
    return { title: 'リサーチシート', robots };
  }
}

// 結果ページ（docs/04）。共有可・OGP対応の対象だが、デフォルトは非公開（docs/06,07）。
export default async function ReportPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  // 公開レポート or 所有者本人にのみ表示する（非公開の他人レポートは 404 扱い）
  const viewer = await getViewerIdentity();
  const repo = await getServerRepo();
  const report = await repo.getReportBySlug(slug, viewer);
  if (!report) notFound();

  if (report.status === 'failed') {
    return (
      <main className="mx-auto max-w-lg py-8">
        <div className="card p-8 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-amber-50 text-2xl">
            😔
          </div>
          <h1 className="mt-4 text-xl font-bold">生成できませんでした</h1>
          <p className="mt-2 text-sm leading-relaxed text-slate-600">
            {report.errorCode === 'THIN_CONTENT'
              ? '公開情報が少なく、十分なリサーチができませんでした。'
              : '取得または生成に失敗しました。'}
            {report.tier === 'paid' && ' クレジットは返還されています。'}
          </p>
          <a href="/" className="btn-primary mt-6">
            別の会社で試す
          </a>
        </div>
      </main>
    );
  }

  const companyName = report.company.name ?? report.company.domain;

  return (
    <main>
      {/* 無料版を見た人のうち何%がアンロックを押したか、を測るための分母 */}
      <TrackEvent
        name="view_report"
        props={{ tier: report.tier, slug: report.slug }}
      />

      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight">{companyName}</h1>
          <p className="mt-0.5 text-sm text-slate-600">{report.company.domain}</p>
        </div>
        <ReportActions companyName={companyName} />
      </div>

      <ReportView report={report} />

      <a
        href="/"
        className="no-print mt-8 inline-flex items-center gap-1 text-sm font-medium text-indigo-700 transition hover:gap-2 hover:text-indigo-800"
      >
        ← 別の会社で試す
      </a>
    </main>
  );
}
