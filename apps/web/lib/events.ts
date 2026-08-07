// KPI イベントの単一情報源（docs/03 events）。
// クライアントから任意の名前で書き込めると events テーブルが投書箱になるため、
// 送れる名前をここで固定し、API 側はこの集合以外を黙って捨てる。

// クライアント（ブラウザ）から送るイベント。
export const CLIENT_EVENTS = [
  'view_lp', // LP を表示した
  'view_report', // リサーチシートを表示した
  'click_unlock', // 無料版から完全版のアンロックCTAを押した
] as const;

export type ClientEventName = (typeof CLIENT_EVENTS)[number];

export function isClientEventName(v: unknown): v is ClientEventName {
  return (
    typeof v === 'string' && (CLIENT_EVENTS as readonly string[]).includes(v)
  );
}

// props はクライアントの自由入力なので、受け取るキーと型・長さを固定する。
// （tier と slug だけあればファネルは追える）
export interface ClientEventProps {
  tier?: 'free' | 'paid';
  slug?: string;
}

const MAX_SLUG_LEN = 64;

export function sanitizeProps(raw: unknown): ClientEventProps {
  if (typeof raw !== 'object' || raw === null) return {};
  const r = raw as Record<string, unknown>;
  const out: ClientEventProps = {};
  if (r.tier === 'free' || r.tier === 'paid') out.tier = r.tier;
  if (typeof r.slug === 'string' && r.slug.length <= MAX_SLUG_LEN) {
    // スラッグは英数字とハイフンのみ。それ以外は保存しない
    if (/^[a-z0-9-]+$/i.test(r.slug)) out.slug = r.slug;
  }
  return out;
}
