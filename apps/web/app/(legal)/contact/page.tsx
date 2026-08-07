import type { Metadata } from 'next';
import { BUSINESS } from '@/lib/legal';

export const metadata: Metadata = {
  title: 'お問い合わせ',
  description:
    'PreMeet のお問い合わせ窓口です。掲載企業からの削除要請もこちらで受け付けます。',
};

// 問い合わせ窓口。フォームは置かずメール1本にする（無人運用のため、
// 受信箱に一本化したほうが取りこぼしが起きない）。
// 規約・クロールポリシー・特商法から参照される「窓口」の実体はこのページ。
const TOPICS: { title: string; desc: string; subject: string }[] = [
  {
    title: '掲載の停止・削除のご要望',
    desc: '自社の情報を収集・生成の対象から外したい企業のご担当者さまはこちら。対象ドメインをお知らせください。',
    subject: '【削除要請】対象ドメイン: ',
  },
  {
    title: '生成結果の内容について',
    desc: '事実と異なる記載を見つけた場合はこちら。該当のリサーチシートのURLを添えてください。',
    subject: '【内容の訂正】対象URL: ',
  },
  {
    title: 'クレジット・お支払いについて',
    desc: '購入したクレジットが反映されない等はこちら。ご登録のメールアドレスをお知らせください。',
    subject: '【お支払い】',
  },
];

export default function Contact() {
  return (
    <article>
      <h1 className="text-xl font-bold">お問い合わせ</h1>
      <p className="mt-4 text-sm leading-relaxed text-slate-700">
        以下のメールアドレスで受け付けています。個人で運営しているため、返信までに数営業日いただく場合があります。
      </p>

      <div className="card mt-4 p-5">
        <p className="text-xs font-medium text-slate-500">問い合わせ先</p>
        <a
          href={`mailto:${BUSINESS.email}`}
          className="mt-1 block break-all text-lg font-semibold text-indigo-600 hover:underline"
        >
          {BUSINESS.email}
        </a>
      </div>

      <h2 className="mt-8 font-semibold text-slate-900">ご用件別の窓口</h2>
      <ul className="mt-3 space-y-3">
        {TOPICS.map((t) => (
          <li key={t.title} className="card p-4">
            <h3 className="text-sm font-semibold text-slate-900">{t.title}</h3>
            <p className="mt-1 text-sm leading-relaxed text-slate-600">{t.desc}</p>
            <a
              href={`mailto:${BUSINESS.email}?subject=${encodeURIComponent(t.subject)}`}
              className="mt-2 inline-flex items-center gap-1 text-sm font-medium text-indigo-600 hover:underline"
            >
              この件でメールする →
            </a>
          </li>
        ))}
      </ul>

      <p className="mt-8 text-xs leading-relaxed text-slate-500">
        削除要請をいただいた場合は、該当ドメインのキャッシュを削除し、以後の収集対象から除外します（
        <a href="/bot" className="text-slate-600 underline">
          クロールポリシー
        </a>
        ）。
      </p>
    </article>
  );
}
