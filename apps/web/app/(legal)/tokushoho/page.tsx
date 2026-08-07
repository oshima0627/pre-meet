export default function Tokushoho() {
  const Row = ({ k, v }: { k: string; v: string }) => (
    <div className="grid grid-cols-3 gap-2 border-b py-2 text-sm">
      <dt className="font-medium text-slate-600">{k}</dt>
      <dd className="col-span-2 text-slate-800">{v}</dd>
    </div>
  );
  return (
    <article>
      <h1 className="text-xl font-bold">特定商取引法に基づく表記</h1>
      <dl className="mt-4">
        <Row k="事業者名" v="Nexeed Lab" />
        <Row k="運営責任者" v="大島直孝" />
        <Row k="所在地" v="〒901-0405 沖縄県島尻郡八重瀬町伊覇106-5 アビタシオンT・K 103" />
        <Row k="電話番号" v="080-6176-0627（受付時間：平日10:00〜18:00）" />
        <Row k="メールアドレス" v="oshima6.27@gmail.com" />
        <Row k="販売URL" v="https://pre-meet.nexeed-lab.com" />
        <Row k="販売価格" v="料金ページに表示（980円〜7,980円）" />
        <Row k="追加費用" v="なし" />
        <Row k="支払方法" v="クレジットカード（Stripe）" />
        <Row k="支払時期" v="購入手続き完了時" />
        <Row k="役務の提供時期" v="決済完了後、即時にクレジットを付与" />
        <Row k="返品・キャンセル" v="デジタルサービスのため購入後の返金は原則不可。生成失敗時はクレジットを自動返還します" />
        <Row k="クレジット有効期限" v="購入日から6ヶ月" />
      </dl>
    </article>
  );
}
