import type { Metadata } from 'next';
import { BUSINESS } from '@/lib/legal';

export const metadata: Metadata = {
  title: 'プライバシーポリシー',
  description: 'PreMeet のプライバシーポリシーです。',
};

export default function Privacy() {
  return (
    <article className="prose prose-sm max-w-none">
      <h1 className="text-xl font-bold">プライバシーポリシー</h1>

      <p className="mt-4 text-sm leading-relaxed text-slate-700">
        本サービスは、リサーチの対象として<span className="font-semibold">企業単位の公開情報のみ</span>
        を扱います。商談相手個人の氏名・役職・名刺情報などを収集・生成・保存することはありません。
        一方、本サービスを利用するお客さまご自身のアカウント情報は、以下のとおり取得・利用します。
      </p>

      <h2 className="mt-6 font-semibold">取得する情報</h2>
      <ul className="list-disc space-y-1 pl-5 text-sm text-slate-700">
        <li>
          <span className="font-medium">メールアドレス</span>
          （アカウント登録時。ログインとパスワード再設定に使用します）
        </li>
        <li>
          パスワードから導出された鍵（お客さまのブラウザ内で変換したもの。
          <span className="font-medium">パスワードそのものは送信も保存もしません</span>）
        </li>
        <li>入力されたURL・企業名、および生成結果</li>
        <li>利用状況の計測データ（匿名ID・イベント）</li>
        <li>IPアドレスから導出した不可逆なハッシュ値（不正利用・レート制限の判定に使用します）</li>
        <li>
          アクセス解析データ（Cloudflare Web Analytics。Cookie を使わず、個人を識別しません）
        </li>
        <li>決済に関する情報（Stripe 経由。カード情報は当方では保持しません）</li>
      </ul>

      <h2 className="mt-6 font-semibold">利用目的</h2>
      <p className="text-sm text-slate-700">
        サービスの提供、本人確認、品質改善、不正利用の防止のために利用します。これ以外の目的には利用しません。
      </p>

      <h2 className="mt-6 font-semibold">第三者提供・外部送信</h2>
      <p className="text-sm text-slate-700">
        法令に基づく場合を除き、取得した情報を第三者に提供しません。ただし、サービス提供に必要な範囲で以下の事業者を利用します。
      </p>
      <ul className="list-disc space-y-1 pl-5 text-sm text-slate-700">
        <li>Cloudflare, Inc.（ホスティング・データベース・アクセス解析）</li>
        <li>Anthropic PBC（生成AI。入力されたURL・企業名と収集した公開情報を送信します）</li>
        <li>Stripe, Inc.（決済処理）</li>
        <li>Resend, Inc.（パスワード再設定メールの送信）</li>
      </ul>

      <h2 className="mt-6 font-semibold">保存期間</h2>
      <ul className="list-disc space-y-1 pl-5 text-sm text-slate-700">
        <li>アカウント情報・生成結果：退会のお申し出があるまで</li>
        <li>ログインセッション：発行から30日</li>
        <li>企業情報のキャッシュ：最終取得から7日</li>
      </ul>

      <h2 className="mt-6 font-semibold">Cookie の利用</h2>
      <p className="text-sm text-slate-700">
        ログイン状態の保持と、未ログイン時に生成結果をご自身のものと紐づけるために Cookie を使用します。
        広告目的の Cookie は使用していません。
      </p>

      <h2 className="mt-6 font-semibold">開示・訂正・削除のご請求</h2>
      <p className="text-sm text-slate-700">
        ご自身の情報の開示・訂正・削除・利用停止をご希望の場合は、{' '}
        <a href="/contact" className="text-indigo-600 underline">
          問い合わせ窓口
        </a>
        （{BUSINESS.email}）までご連絡ください。ご本人であることを確認のうえ、遅滞なく対応します。
      </p>

      <h2 className="mt-6 font-semibold">本ポリシーの変更</h2>
      <p className="text-sm text-slate-700">
        必要に応じて本ポリシーを変更することがあります。重要な変更を行う場合は、本ページに掲示します。
      </p>
    </article>
  );
}
