'use client';

import { useState } from 'react';
import { deriveClientKey, KDF_VERSION } from '@/lib/password-kdf';

type Mode = 'login' | 'signup';

const COPY: Record<Mode, { submit: string; pending: string; endpoint: string }> = {
  login: { submit: 'ログイン', pending: 'ログイン中…', endpoint: '/api/auth/login' },
  signup: { submit: '登録する', pending: '登録中…', endpoint: '/api/auth/signup' },
};

interface ApiError {
  error?: { code?: string; message?: string };
}

// ログイン / 新規登録の共通フォーム。
// パスワードはサーバーへ送らず、ここで鍵に変換してから送る（docs/03）。
// PBKDF2 は端末で 0.2〜0.6 秒かかるため、押した直後の表示を「確認中…」にする。
// 成功したら画面全体を読み込み直してヘッダーの残高を確実に反映させる。
export function AuthForm({
  mode,
  next,
  passwordMinLength,
}: {
  mode: Mode;
  next: string;
  passwordMinLength: number;
}) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const copy = COPY[mode];

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const key = await deriveClientKey(email, password);
      const res = await fetch(copy.endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, kdfVersion: KDF_VERSION, key }),
      });
      if (res.ok) {
        window.location.href = next;
        return;
      }
      const body = (await res.json().catch(() => ({}))) as ApiError;
      setError(body.error?.message ?? 'エラーが発生しました。');
    } catch {
      setError('通信に失敗しました。電波状況をご確認ください。');
    }
    setLoading(false);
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

      <div>
        <label
          htmlFor="password"
          className="mb-1.5 block text-sm font-medium text-slate-700"
        >
          パスワード
        </label>
        <input
          id="password"
          type="password"
          required
          minLength={mode === 'signup' ? passwordMinLength : undefined}
          // ブラウザのパスワード管理に「新規」「既存」を正しく伝える
          autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm shadow-sm outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
        />
        {mode === 'signup' && (
          <p className="mt-1.5 text-xs text-slate-500">
            {passwordMinLength} 文字以上で設定してください。
          </p>
        )}
      </div>

      <button type="submit" disabled={loading} className="btn-primary w-full">
        {loading ? copy.pending : copy.submit}
      </button>

      {error && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p>
      )}
    </form>
  );
}
