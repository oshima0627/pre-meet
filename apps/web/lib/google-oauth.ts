import { googleOAuthConfig } from './env';

// Google OAuth 2.0 / OpenID Connect を自前で扱う（Supabase Auth の代替）。
// 依存を増やさず Workers 上で動かすため、SDK は使わず fetch と WebCrypto だけで組む。

const AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
// 取得するのは openid と email のみ。氏名・アイコンは要求しない
// （個人情報を扱わない方針。CLAUDE.md）。
const SCOPE = 'openid email';

// 認可リクエストの往復で持ち回る値を入れる Cookie（state / PKCE verifier / 戻り先）。
export const OAUTH_COOKIE = 'pm_oauth';

// 認可リクエストの往復で持ち回る値。Cookie に入れて callback で突き合わせる。
export interface OAuthHandshake {
  state: string;
  verifier: string;
  next: string;
}

export interface GoogleIdentity {
  sub: string;
  email: string | null;
}

function base64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function randomToken(byteLength = 32): string {
  return base64url(crypto.getRandomValues(new Uint8Array(byteLength)));
}

async function s256(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(verifier),
  );
  return base64url(new Uint8Array(digest));
}

// ログイン後の戻り先。オープンリダイレクトを防ぐため、自サイト内の
// 絶対パスだけを許可する（"//evil.com" は別オリジンになるので弾く）。
export function safeNextPath(raw: string | null): string {
  if (!raw) return '/';
  if (!raw.startsWith('/') || raw.startsWith('//')) return '/';
  return raw;
}

export async function buildAuthorizationRequest(
  next: string,
): Promise<{ url: string; handshake: OAuthHandshake }> {
  const { clientId, redirectUri } = googleOAuthConfig();
  const handshake: OAuthHandshake = {
    state: randomToken(),
    verifier: randomToken(),
    next: safeNextPath(next),
  };

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: SCOPE,
    state: handshake.state,
    // PKCE。認可コードを傍受されても verifier 無しでは交換できない
    code_challenge: await s256(handshake.verifier),
    code_challenge_method: 'S256',
    // 常にアカウント選択を出す（複数アカウント運用で意図しない方に入るのを防ぐ）
    prompt: 'select_account',
  });
  return { url: `${AUTH_ENDPOINT}?${params.toString()}`, handshake };
}

// id_token のペイロードを取り出す。署名検証をしていないのは、この JWT を
// Google のトークンエンドポイントから TLS + client_secret 認証で直接受け取って
// いるため（OIDC Core 3.1.3.7 の例外）。第三者経由で受け取った JWT には
// この扱いをしてはいけない。
function decodeIdTokenPayload(idToken: string): Record<string, unknown> | null {
  const part = idToken.split('.')[1];
  if (!part) return null;
  const b64 = part.replace(/-/g, '+').replace(/_/g, '/');
  const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
  try {
    const bin = atob(padded);
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    const json = JSON.parse(new TextDecoder().decode(bytes)) as unknown;
    return typeof json === 'object' && json !== null
      ? (json as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

// 認可コードを ID トークンに交換し、検証済みの識別情報を返す。
export async function exchangeCodeForIdentity(
  code: string,
  verifier: string,
): Promise<GoogleIdentity> {
  const { clientId, clientSecret, redirectUri } = googleOAuthConfig();

  const res = await fetch(TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
      code_verifier: verifier,
    }),
  });
  if (!res.ok) {
    throw new Error(`Google トークン交換に失敗しました (${res.status})`);
  }

  const body = (await res.json()) as { id_token?: string };
  if (!body.id_token) throw new Error('id_token が返りませんでした');

  const claims = decodeIdTokenPayload(body.id_token);
  if (!claims) throw new Error('id_token を解釈できませんでした');

  // 発行者・宛先・期限は必ず確認する（別アプリ向けトークンの使い回しを防ぐ）
  const iss = claims.iss;
  if (iss !== 'https://accounts.google.com' && iss !== 'accounts.google.com') {
    throw new Error('id_token の発行者が不正です');
  }
  if (claims.aud !== clientId) throw new Error('id_token の宛先が不正です');
  const exp = typeof claims.exp === 'number' ? claims.exp : 0;
  if (exp * 1000 <= Date.now()) throw new Error('id_token の有効期限が切れています');

  const sub = typeof claims.sub === 'string' ? claims.sub : '';
  if (!sub) throw new Error('id_token に sub がありません');

  // 未確認メールは本人のものと断定できないので保存しない（sub だけで識別する）
  const verified = claims.email_verified === true || claims.email_verified === 'true';
  const email =
    verified && typeof claims.email === 'string' ? claims.email : null;

  return { sub, email };
}
