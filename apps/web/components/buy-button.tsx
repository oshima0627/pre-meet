'use client';

import { useState } from 'react';

// クレジット購入ボタン。/api/checkout で Stripe セッションを作り遷移する。
// highlight=true（おすすめプラン）はグラデの主ボタン、それ以外は控えめな枠線ボタンにして
// 視線をおすすめプランに誘導する。
export function BuyButton({
  pack,
  label,
  highlight = false,
  loggedIn = false,
}: {
  pack: string;
  label: string;
  highlight?: boolean;
  loggedIn?: boolean;
}) {
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<{ message: string; needsLogin: boolean } | null>(
    null,
  );

  const base = highlight
    ? 'btn-primary w-full'
    : 'w-full inline-flex items-center justify-center rounded-xl border border-indigo-200 bg-indigo-50/60 px-4 py-2.5 text-sm font-semibold text-indigo-700 transition hover:bg-indigo-100 disabled:opacity-60';

  // 未ログインだと決済APIが401を返すだけで手詰まりになる。押す前にログインへ送る。
  // 戻り先を料金ページにしておけば、ログイン後そのまま購入を続けられる。
  if (!loggedIn) {
    return (
      <a
        href={`/login?next=${encodeURIComponent('/pricing')}`}
        className={base}
      >
        ログインして購入
      </a>
    );
  }

  async function buy() {
    setLoading(true);
    setErr(null);
    try {
      const res = await fetch('/api/checkout', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ pack }),
      });
      const json = await res.json();
      if (res.status === 401) {
        // セッション切れ。行き止まりにせずログインへ戻せるようにする
        setErr({ message: 'ログインの有効期限が切れました。', needsLogin: true });
        return;
      }
      if (!res.ok || !json.url) {
        setErr({
          message: json?.error?.message ?? '購入手続きに失敗しました',
          needsLogin: false,
        });
        return;
      }
      window.location.href = json.url;
    } catch {
      setErr({ message: '通信に失敗しました。', needsLogin: false });
    } finally {
      setLoading(false);
    }
  }

  return (
    <div>
      <button onClick={buy} disabled={loading} className={base}>
        {loading ? '処理中…' : `${label}を購入`}
      </button>
      {err && (
        <p className="mt-2 text-xs text-red-700">
          {err.message}
          {err.needsLogin && (
            <a
              href={`/login?next=${encodeURIComponent('/pricing')}`}
              className="ml-1 font-semibold underline"
            >
              ログインする
            </a>
          )}
        </p>
      )}
    </div>
  );
}
