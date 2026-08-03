'use client';

import { useState } from 'react';
import { deriveClientKey, KDF_VERSION } from '@/lib/password-kdf';

interface ApiError {
  error?: { message?: string };
}

// 新しいパスワードの設定。再設定すると全セッションが切れる仕様なので、
// 成功後は自動ログインせずログイン画面へ送る。
export function ResetPasswordForm({
  token,
  email,
  passwordMinLength,
}: {
  token: string;
  // 鍵導出のソルトはメールから作るので、ログイン時と同じ値を再現するために必要。
  // サーバーがトークンから引いて渡している（利用者に入力させない）
  email: string;
  passwordMinLength: number;
}) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    // 打ち間違いに気づかないまま締め出されるのを防ぐため、確認欄と照合する
    if (password !== confirm) {
      setError('確認用のパスワードが一致しません。');
      return;
    }
    setLoading(true);
    try {
      const key = await deriveClientKey(email, password);
      const res = await fetch('/api/auth/reset-password', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token, kdfVersion: KDF_VERSION, key }),
      });
      if (res.ok) {
        setDone(true);
      } else {
        const body = (await res.json().catch(() => ({}))) as ApiError;
        setError(body.error?.message ?? 'エラーが発生しました。');
      }
    } catch {
      setError('通信に失敗しました。電波状況をご確認ください。');
    }
    setLoading(false);
  }

  if (done) {
    return (
      <div className="text-center">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-green-100 text-2xl">
          ✅
        </div>
        <h2 className="mt-4 font-semibold">パスワードを変更しました</h2>
        <p className="mt-2 text-sm leading-relaxed text-slate-600">
          安全のため、ログイン中だった端末はすべてログアウトされています。
        </p>
        <a href="/login" className="btn-primary mt-6 inline-block px-6">
          ログインする
        </a>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <div>
        <label
          htmlFor="password"
          className="mb-1.5 block text-sm font-medium text-slate-700"
        >
          新しいパスワード
        </label>
        <input
          id="password"
          type="password"
          required
          minLength={passwordMinLength}
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm shadow-sm outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
        />
        <p className="mt-1.5 text-xs text-slate-500">
          {passwordMinLength} 文字以上で設定してください。
        </p>
      </div>

      <div>
        <label
          htmlFor="confirm"
          className="mb-1.5 block text-sm font-medium text-slate-700"
        >
          新しいパスワード（確認）
        </label>
        <input
          id="confirm"
          type="password"
          required
          autoComplete="new-password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm shadow-sm outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
        />
      </div>

      <button type="submit" disabled={loading} className="btn-primary w-full">
        {loading ? '変更中…' : 'パスワードを変更する'}
      </button>

      {error && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p>
      )}
    </form>
  );
}
