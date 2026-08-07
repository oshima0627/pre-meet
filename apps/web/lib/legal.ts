// 事業者情報の単一情報源。
// 特商法ページ・問い合わせ窓口・規約・プライバシーポリシーが同じ値を参照する。
// 3ページに同じ文字列を散らすと、片方だけ古いという事故が必ず起きるため。

// 未記入を「それっぽく」表示させないための番兵。
// 画面側はこの値を検出したら赤字の警告として出す（本番で気付ける形にしておく）。
export const UNSET = '__UNSET__';

export interface BusinessInfo {
  /** 事業者名。個人事業主は氏名（屋号があれば併記） */
  name: string;
  /** 運営責任者。個人事業主は事業者名と同一 */
  representative: string;
  /** 所在地。請求時開示の運用なので、ここは開示方針の文言を置く */
  address: string;
  /** 電話番号。同上 */
  phone: string;
  /** 問い合わせ窓口。削除要請もここで受ける（docs/07） */
  email: string;
}

// 個人事業主（屋号 Nexeed Lab）。所在地・電話番号は「請求があれば遅滞なく開示」方式。
export const BUSINESS: BusinessInfo = {
  name: '大島 直孝（屋号: Nexeed Lab）',
  representative: '大島 直孝',
  address: '請求があれば遅滞なく開示します',
  phone: '請求があれば遅滞なく開示します',
  email: 'support@nexeed-lab.com',
};

/** 未記入の項目が残っているか（公開前チェック用） */
export function hasUnsetBusinessInfo(): boolean {
  return Object.values(BUSINESS).some((v) => v.includes(UNSET));
}
