import type { Metadata } from 'next';
import { BUSINESS } from '@/lib/legal';

export const metadata: Metadata = {
  title: '利用規約',
  description: 'PreMeet の利用規約です。',
};

export default function Terms() {
  return (
    <article className="prose prose-sm max-w-none">
      <h1 className="text-xl font-bold">利用規約</h1>
      <p className="mt-4 text-sm text-slate-700">
        本サービス「PreMeet」（以下「本サービス」）の利用条件を定めます。本サービスを利用した時点で、本規約に同意したものとみなします。
      </p>

      <h2 className="mt-6 font-semibold">生成結果について</h2>
      <p className="text-sm text-slate-700">
        本サービスの生成物は公開情報をもとにAIが自動生成したものであり、事実と異なる内容を含む可能性があります。
        特に「想定課題」「想定反論」等の推測部分は、実際の状況と一致することを保証しません。ご利用者ご自身で内容をご確認ください。
      </p>

      <h2 className="mt-6 font-semibold">禁止事項</h2>
      <ul className="list-disc pl-5 text-sm text-slate-700">
        <li>法令または公序良俗に違反する利用</li>
        <li>第三者の権利を侵害する利用</li>
        <li>本サービスの運営を妨害する行為</li>
        <li>生成結果を、対象企業を誹謗中傷する目的で用いる行為</li>
      </ul>

      <h2 className="mt-6 font-semibold">クレジット</h2>
      <p className="text-sm text-slate-700">
        クレジットは買い切り制で、有効期限は購入日から6ヶ月です。返金は原則行いません（生成失敗時は自動で返還します）。
      </p>

      <h2 className="mt-6 font-semibold">削除要請</h2>
      <p className="text-sm text-slate-700">
        掲載企業からの削除要請は{' '}
        <a href="/contact" className="text-indigo-600 underline">
          問い合わせ窓口
        </a>
        （{BUSINESS.email}）で受け付け、該当キャッシュを削除します。
      </p>

      <h2 className="mt-6 font-semibold">免責</h2>
      <p className="text-sm text-slate-700">
        本サービスの利用または利用不能から生じた損害について、当方は責任を負いません。ただし、当方の故意または重過失による場合はこの限りではありません。
        消費者契約法上の消費者にあたる利用者との関係では、当方が負う賠償額の上限は、当該利用者が直近6ヶ月に本サービスへ支払った金額とします。
      </p>

      <h2 className="mt-6 font-semibold">サービスの変更・終了</h2>
      <p className="text-sm text-slate-700">
        当方は本サービスの内容を変更し、または提供を終了することがあります。終了する場合は、未使用かつ有効期限内のクレジットについて、
        購入額に応じた金額を返金します。
      </p>

      <h2 className="mt-6 font-semibold">規約の変更</h2>
      <p className="text-sm text-slate-700">
        本規約は必要に応じて変更することがあります。重要な変更を行う場合は、本ページに変更内容と効力発生日を掲示します。
      </p>

      <h2 className="mt-6 font-semibold">準拠法・管轄</h2>
      <p className="text-sm text-slate-700">
        本規約は日本法に準拠します。本サービスに関して紛争が生じた場合、当方の所在地を管轄する地方裁判所を第一審の専属的合意管轄裁判所とします。
      </p>
    </article>
  );
}
