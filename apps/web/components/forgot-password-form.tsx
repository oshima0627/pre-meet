'use client';

import { useState } from 'react';

// 再設定メールの送信依頼。サーバーは登録の有無に関わらず同じ応答を返すので、
// 画面も「送りました」しか出さない（アドレスの存在を漏らさない）。
export function ForgotPasswordForm() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [loading, setLoading] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    await fetch('/api/auth/forgot-password', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email }),
    }).catch(() => {});
    setLoading(false);
    setSent(true);
  }

  if (sent) {
    return (
      <div className="text-center">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-green-100 text-2xl">
          ✉️
        </div>
        <h2 className="mt-4 font-semibold">メールを確認してください</h2>
        <p className="mt-2 text-sm leading-relaxed text-slate-600">
          登録済みのアドレスであれば、再設定用のリンクを送りました。
          <br />
          リンクは 30 分で無効になります。
        </p>
        <p className="mt-4 text-xs text-slate-600">
          届かない場合は迷惑メールフォルダもご確認ください。
        </p>
        <a
          href="/login"
          className="mt-6 inline-block text-sm font-medium text-indigo-600 hover:underline"
        >
          ← ログインに戻る
        </a>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <div>
        <label
          htmlFor="email"
          className="mb-1.5 block text-sm font-medium text-slate-700"
        >
          メールアドレス
        </label>
        <input
          id="email"
          type="email"
          required
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="you@example.com"
          className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm shadow-sm outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
        />
      </div>
      <button type="submit" disabled={loading} className="btn-primary w-full">
        {loading ? '送信中…' : '再設定リンクを送る'}
      </button>
      <p className="text-center text-xs text-slate-500">
        <a href="/login" className="hover:underline">
          ← ログインに戻る
        </a>
      </p>
    </form>
  );
}
