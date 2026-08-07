import type { Metadata } from 'next';
import { PACKS, type PackId } from '@/lib/stripe';
import { BuyButton } from '@/components/buy-button';
import { getUserId } from '@/lib/auth';
import { getServerRepo } from '@/lib/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: '料金',
  description:
    'PreMeet はサブスクではなくクレジット買い切り。1レポート = 1クレジット、有効期限は6ヶ月です。まずは無料でお試しいただけます。',
};

// 表示順とおすすめ（スタンダードを中央で強調＝選ばれやすくする）。
const ORDER: PackId[] = ['starter', 'standard', 'pro'];
const RECOMMENDED: PackId = 'standard';

// 全プラン共通の価値（各カードに小さく載せて安心材料にする）。
// 「全機能を利用可能」は3枚に同じことが書いてあるだけで差にならないため外し、
// 買う前に本当に気になること（期限・失敗時・サブスクでない事）に差し替えた。
const PERKS = [
  '有効期限は購入日から6ヶ月',
  '生成失敗時はクレジットを自動返還',
  '自動更新なし（都度購入）',
];

// 決済からの戻り先。Stripe の success_url / cancel_url と対応する。
async function PurchaseNotice({ status }: { status?: string }) {
  if (status !== 'success' && status !== 'cancel') return null;

  if (status === 'cancel') {
    return (
      <div className="mb-6 rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-700">
        <p className="font-semibold text-slate-900">お支払いは完了していません</p>
        <p className="mt-1 text-slate-600">
          手続きを中断しました。料金は発生していません。
        </p>
      </div>
    );
  }

  // 付与は Stripe Webhook 経由なので、戻ってきた直後はまだ反映されていないことがある。
  // 「払ったのに増えていない」という問い合わせを生まないよう、残高と待ち時間を明示する。
  const userId = await getUserId();
  const balance = userId
    ? await getServerRepo()
        .then((r) => r.getCreditBalance(userId))
        .catch(() => null)
    : null;

  return (
    <div className="mb-6 rounded-xl border border-emerald-200 bg-emerald-50 p-4">
      <p className="flex items-center gap-2 font-semibold text-emerald-900">
        <span aria-hidden>✓</span>
        ご購入ありがとうございます
      </p>
      {balance != null ? (
        <p className="mt-1 text-sm text-emerald-800">
          現在の残高は <span className="font-bold">{balance} クレジット</span> です。
          反映が遅れている場合は、数十秒ほど置いてこのページを再読み込みしてください。
        </p>
      ) : (
        <p className="mt-1 text-sm text-emerald-800">
          クレジットの反映まで数十秒かかることがあります。反映されない場合は
          問い合わせ窓口までご連絡ください。
        </p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <a href="/" className="btn-primary px-3 py-1.5 text-xs">
          リサーチを作成する
        </a>
        <a href="/contact" className="btn-secondary px-3 py-1.5 text-xs">
          反映されない場合はこちら
        </a>
      </div>
    </div>
  );
}

export default async function Pricing({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>;
}) {
  const { status } = await searchParams;
  const loggedIn = (await getUserId()) != null;

  return (
    <main>
      <PurchaseNotice status={status} />

      <section className="mb-8 text-center">
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">料金</h1>
        <p className="mx-auto mt-3 max-w-xl text-slate-600">
          サブスクではなく
          <span className="font-semibold text-slate-800">クレジット買い切り</span>。 1レポート =
          1クレジット。有効期限は購入日から6ヶ月です。
        </p>
      </section>

      {/* 買う前に「無料で試せる」ことが分かる導線。ここが無いと、
          初見の人がいきなり課金判断を迫られる画面になっていた。 */}
      <section className="card mb-6 flex flex-col items-start gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="font-semibold text-slate-900">まずは無料でお試しください</h2>
          <p className="mt-1 text-sm leading-relaxed text-slate-600">
            事実の要約までは、登録なし・無料でご利用いただけます。
            {!loggedIn && '登録すると、完全版を試せる 3 クレジットを無料で差し上げます。'}
          </p>
        </div>
        <a
          href={loggedIn ? '/' : '/signup'}
          className="btn-secondary shrink-0 whitespace-nowrap"
        >
          {loggedIn ? '無料で試す' : '無料登録して3クレジット受け取る'}
        </a>
      </section>

      <div className="grid items-start gap-5 sm:grid-cols-3">
        {ORDER.map((id) => {
          const p = PACKS[id];
          const recommended = id === RECOMMENDED;
          const perCredit = Math.round(p.amountJpy / p.credits);
          return (
            <div
              key={id}
              className={
                recommended
                  ? 'relative flex flex-col rounded-2xl bg-white p-6 shadow-lift ring-2 ring-indigo-500 sm:-mt-2 sm:mb-2'
                  : 'card relative flex flex-col p-6'
              }
            >
              {recommended && (
                <span className="absolute -top-3 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-gradient-to-r from-indigo-600 to-violet-600 px-3 py-1 text-xs font-semibold text-white shadow-sm">
                  人気No.1
                </span>
              )}

              <h2 className="font-semibold text-slate-900">{p.label}</h2>

              <div className="mt-2 flex items-baseline gap-1">
                <span className="text-3xl font-bold tracking-tight text-slate-900">
                  {p.amountJpy.toLocaleString()}
                </span>
                <span className="text-sm text-slate-500">円</span>
              </div>

              <div className="mt-1 flex flex-wrap items-center gap-2">
                <span className="text-sm text-slate-600">{p.credits}クレジット</span>
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
                  1回あたり約{perCredit}円
                </span>
              </div>

              <ul className="mt-4 space-y-2 text-sm text-slate-600">
                {PERKS.map((perk) => (
                  <li key={perk} className="flex items-start gap-2">
                    <svg
                      viewBox="0 0 24 24"
                      className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden
                    >
                      <path d="M20 6 9 17l-5-5" />
                    </svg>
                    {perk}
                  </li>
                ))}
              </ul>

              <div className="mt-6">
                <BuyButton
                  pack={id}
                  label={p.label}
                  highlight={recommended}
                  loggedIn={loggedIn}
                />
              </div>
            </div>
          );
        })}
      </div>

      <p className="mx-auto mt-8 max-w-2xl text-center text-xs leading-relaxed text-slate-600">
        購入前にご確認ください：クレジットの有効期限は6ヶ月です。生成に失敗した場合はクレジットを自動で返還します。
        詳細は
        <a href="/tokushoho" className="text-slate-700 underline">
          特定商取引法に基づく表記
        </a>
        をご覧ください。
      </p>
    </main>
  );
}
