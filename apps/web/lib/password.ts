// パスワードのハッシュ化。Workers では bcrypt/argon2（ネイティブ拡張）が使えないため、
// WebCrypto の PBKDF2-HMAC-SHA256 を使う。
//
// 反復回数について: OWASP の推奨は 600,000 だが、Workers の CPU 時間を食うため
// 210,000 にしている（ログイン試行にはレート制限をかけている。guard.ts）。
// 上げたくなったら定数を変えるだけでよい。反復回数はハッシュ文字列に埋め込んで
// いるので、既存ユーザーのハッシュは古い回数のまま検証でき、壊れない。
//
// ※ 無料プランの Workers は1リクエストあたり CPU 10ms なので、この処理は
//    どの反復回数でも超過する。パスワード認証を使うなら Workers 有料プランが前提。
const ITERATIONS = 210_000;
const SALT_BYTES = 16;
const KEY_BITS = 256;
const ALGORITHM = 'pbkdf2-sha256';

// パスワードの長さ制限。下限は最低限の強度、上限は無駄に長い入力での
// メモリ確保を避けるためのガード（PBKDF2 の計算量は長さに比例しない）。
export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 200;

function toBase64Url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(value: string): Uint8Array {
  const b64 = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
  const bin = atob(padded);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

async function derive(
  password: string,
  salt: Uint8Array,
  iterations: number,
): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations },
    key,
    KEY_BITS,
  );
  return new Uint8Array(bits);
}

// 比較の所要時間を入力に依存させない（一致位置から桁数を推測されないため）
function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!;
  return diff === 0;
}

// 保存形式: pbkdf2-sha256$<iterations>$<salt_b64url>$<hash_b64url>
export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const hash = await derive(password, salt, ITERATIONS);
  return `${ALGORITHM}$${ITERATIONS}$${toBase64Url(salt)}$${toBase64Url(hash)}`;
}

export async function verifyPassword(
  password: string,
  stored: string,
): Promise<boolean> {
  try {
    const [algorithm, iterationsRaw, saltRaw, hashRaw] = stored.split('$');
    if (algorithm !== ALGORITHM || !iterationsRaw || !saltRaw || !hashRaw) return false;
    const iterations = Number(iterationsRaw);
    if (!Number.isInteger(iterations) || iterations <= 0) return false;

    const expected = fromBase64Url(hashRaw);
    const actual = await derive(password, fromBase64Url(saltRaw), iterations);
    return timingSafeEqual(actual, expected);
  } catch {
    // 壊れたハッシュ文字列は「不一致」として扱う（例外でログインを落とさない）
    return false;
  }
}

// 入力の正規化と検証。メールは大文字小文字の違いで別アカウントにならないよう
// 必ずここを通してから DB に渡す。
export function normalizeEmail(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const email = raw.trim().toLowerCase();
  // 厳密な RFC 準拠は狙わない（最終的な到達性はメール送信で決まる）
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  return email;
}

export function validatePassword(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  if (raw.length < PASSWORD_MIN_LENGTH || raw.length > PASSWORD_MAX_LENGTH) return null;
  return raw;
}
