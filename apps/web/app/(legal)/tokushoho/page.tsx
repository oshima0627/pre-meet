import type { Metadata } from 'next';
import { BUSINESS, UNSET } from '@/lib/legal';

export const metadata: Metadata = {
  title: '特定商取引法に基づく表記',
  description: 'PreMeet の特定商取引法に基づく表記です。',
};

// 未記入（UNSET）はグレーの本文に混ぜず、赤字で目立たせる。
// 「（記入してください）」を普通の文字色で出していたせいで、
// プレースホルダのまま公開されうる状態になっていたため。
function Value({ v }: { v: string }) {
  if (!v.includes(UNSET)) return <>{v}</>;
  const rest = v.replace(UNSET, '').trim();
  return (
    <span className="font-semibold text-red-600">
      未記入（公開前に lib/legal.ts を編集してください）
      {rest && <span className="ml-1 font-normal text-slate-800">{rest}</span>}
    </span>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="grid grid-cols-3 gap-2 border-b border-slate-200 py-2 text-sm">
      <dt className="font-medium text-slate-600">{k}</dt>
      <dd className="col-span-2 text-slate-800">
        <Value v={v} />
      </dd>
    </div>
  );
}

export default function Tokushoho() {
  return (
    <article>
      <h1 className="text-xl font-bold">特定商取引法に基づく表記</h1>
      <dl className="mt-4">
        <Row k="事業者名" v={BUSINESS.name} />
        <Row k="運営責任者" v={BUSINESS.representative} />
        <Row k="所在地" v={BUSINESS.address} />
        <Row k="電話番号" v={BUSINESS.phone} />
        <Row k="連絡先" v={BUSINESS.email} />
        <Row k="販売価格" v="料金ページに表示（980円〜7,980円・税込）" />
        <Row k="追加費用" v="なし" />
        <Row k="支払方法" v="クレジットカード（Stripe）" />
        <Row k="支払時期" v="購入手続き完了時" />
        <Row k="役務の提供時期" v="決済完了後、即時にクレジットを付与" />
        <Row
          k="返品・キャンセル"
          v="デジタルサービスのため購入後の返金は原則不可。生成失敗時はクレジットを自動返還します"
        />
        <Row k="クレジット有効期限" v="購入日から6ヶ月" />
        <Row k="動作環境" v="最新版の Google Chrome / Safari / Microsoft Edge" />
      </dl>

      <p className="mt-6 text-sm text-slate-600">
        ご不明な点は{' '}
        <a href="/contact" className="font-medium text-indigo-600 hover:underline">
          問い合わせ窓口
        </a>{' '}
        までご連絡ください。
      </p>
    </article>
  );
}
