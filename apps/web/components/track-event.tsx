'use client';

import { useEffect, useRef } from 'react';
import type { ClientEventName, ClientEventProps } from '@/lib/events';

// 画面表示を1件のイベントとして記録する（docs/03 events）。
// サーバーコンポーネント側で記録しないのは、プリレンダやボットのアクセスまで
// 数えてしまい、ファネルの分母が実際の人数とズレるため。
//
// React 18 以降の開発時 StrictMode では effect が2回走るので、
// ref で1回に抑える（重複PVで転換率が半分に見えるのを防ぐ）。
export function TrackEvent({
  name,
  props,
}: {
  name: ClientEventName;
  props?: ClientEventProps;
}) {
  const sent = useRef(false);

  useEffect(() => {
    if (sent.current) return;
    sent.current = true;
    trackEvent(name, props);
    // props はレンダーごとに新しいオブジェクトになるため依存に入れない。
    // 1マウント1送信が意図した挙動。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name]);

  return null;
}

// クリック等から直接呼ぶ用。ページ遷移で中断されないよう sendBeacon を優先する。
export function trackEvent(name: ClientEventName, props?: ClientEventProps): void {
  const body = JSON.stringify({ name, props: props ?? {} });
  try {
    if (typeof navigator !== 'undefined' && navigator.sendBeacon) {
      navigator.sendBeacon(
        '/api/events',
        new Blob([body], { type: 'application/json' }),
      );
      return;
    }
    void fetch('/api/events', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
      keepalive: true,
    }).catch(() => {});
  } catch {
    // 計測は本流ではないので黙って諦める
  }
}
