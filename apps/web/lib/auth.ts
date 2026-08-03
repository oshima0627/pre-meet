import { cookies } from 'next/headers';
import type { SessionUser } from '@premeet/worker';
import { getAuthRepo, getServerRepo } from './db';
import { useSecureCookie } from './env';

// セッションCookie（Supabase Auth の JWT セッションの代替）。
export const SESSION_COOKIE = 'pm_session';
const SESSION_TTL_DAYS = 30;

export interface CookieSpec {
  name: string;
  value: string;
  options: {
    httpOnly: boolean;
    secure: boolean;
    sameSite: 'lax';
    path: string;
    maxAge: number;
  };
}

// 32バイトの乱数をセッショントークンにする。Cookie にはこの生値だけを入れる。
export function newSessionToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// DB に保存するのはハッシュだけ。DB が漏れてもセッションを復元できないようにする。
export async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(token),
  );
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

// レート制限のキーに使う不可逆な短縮ハッシュ。KV のキーに生のメールアドレスを
// 置かないためのもの（キーは運用画面から見えうる）。
export async function hashForKey(value: string): Promise<string> {
  return (await hashToken(value)).slice(0, 32);
}

// ログイン後の戻り先。オープンリダイレクトを防ぐため、自サイト内の
// 絶対パスだけを許可する（"//evil.com" は別オリジンになるので弾く）。
export function safeNextPath(raw: string | null | undefined): string {
  if (!raw) return '/';
  if (!raw.startsWith('/') || raw.startsWith('//')) return '/';
  return raw;
}

function cookieSpec(value: string, maxAgeSeconds: number): CookieSpec {
  return {
    name: SESSION_COOKIE,
    value,
    options: {
      httpOnly: true,
      secure: useSecureCookie(),
      // OAuth のコールバックは外部ドメインからの遷移なので strict では Cookie が
      // 送られない。lax なら GET のトップレベル遷移で送られる
      sameSite: 'lax',
      path: '/',
      maxAge: maxAgeSeconds,
    },
  };
}

// ログインセッションを作り、呼び出し側で設定すべき Cookie を返す。
export async function startSession(userId: string): Promise<CookieSpec> {
  const token = newSessionToken();
  const ttlSeconds = SESSION_TTL_DAYS * 24 * 60 * 60;
  const repo = await getAuthRepo();
  await repo.createSession({
    tokenHash: await hashToken(token),
    userId,
    expiresAt: new Date(Date.now() + ttlSeconds * 1000).toISOString(),
  });
  return cookieSpec(token, ttlSeconds);
}

// ログイン成立時の共通処理。セッションを発行し、匿名で作った結果を引き継ぐ。
// 「無料で作った結果を残したいからログインする」導線になり転換率に直結する（docs/03）。
export async function establishSession(userId: string): Promise<CookieSpec> {
  const session = await startSession(userId);
  try {
    const store = await cookies();
    const anonId = store.get('pm_anon')?.value;
    if (anonId) {
      const repo = await getServerRepo();
      await repo.mergeAnonToUser(anonId, userId);
    }
  } catch (err) {
    // マージ失敗はログインを妨げない
    console.error('[auth] 匿名マージに失敗:', err);
  }
  return session;
}

// セッション行を消し、Cookie を失効させる指定を返す。
export async function endSession(): Promise<CookieSpec> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (token) {
    try {
      const repo = await getAuthRepo();
      await repo.deleteSession(await hashToken(token));
    } catch {
      // DB 側の削除に失敗しても Cookie は必ず落とす（ログアウトを失敗させない）
    }
  }
  return cookieSpec('', 0);
}

// ログイン中のユーザー。未ログイン・期限切れ・DB 不通は null（fail-closed）。
export async function getSessionUser(): Promise<SessionUser | null> {
  try {
    const store = await cookies();
    const token = store.get(SESSION_COOKIE)?.value;
    if (!token) return null;
    const repo = await getAuthRepo();
    return await repo.getSessionUser(await hashToken(token));
  } catch {
    return null;
  }
}

// ログインユーザーの ID を返す（未ログインは null）。匿名利用を前提にするため
// null を許容する（docs/03: user_id は nullable）。
export async function getUserId(): Promise<string | null> {
  return (await getSessionUser())?.userId ?? null;
}
