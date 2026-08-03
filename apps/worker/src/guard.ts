// ============================================================
// レート制限＋サーキットブレーカー（docs/04, docs/06）
//   無人運用で原価が暴走しないための最後の砦。純ロジック＋KV抽象で
//   テスト可能にする（Cloudflare KV バインディングを差し替えられる）。
// ============================================================

// Cloudflare Workers KV バインディング相当の最小インターフェース。
// （KV に原子的インクリメントは無いため get→put で近似する。docs/02 の想定どおり）
export interface KvStore {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, opts?: { expirationTtl?: number }): Promise<void>;
}

// レート制限の定数（docs/04）
export const FREE_ANON_DAILY_LIMIT = 2; // 匿名：1日2回
export const FREE_USER_DAILY_LIMIT = 3; // ログイン済み無料：1日3回
export const IP_DAILY_LIMIT = 10; // IP単位：1日10回（Cookie削除による回避を防ぐ）
export const RL_TTL_SECONDS = 48 * 60 * 60; // 48時間で自動失効（docs/04）

async function readCount(kv: KvStore, key: string): Promise<number> {
  const v = await kv.get(key);
  const n = v ? Number(v) : 0;
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

async function bump(kv: KvStore, key: string, current: number): Promise<void> {
  await kv.put(key, String(current + 1), { expirationTtl: RL_TTL_SECONDS });
}

export type GuardResult =
  | { allowed: true }
  // reason は運用ログ用。ユーザーには一律 RATE_LIMITED を返す（docs/04）
  | { allowed: false; reason: 'ip' | 'identity' | 'global' };

export interface FreeLimitInput {
  identityKey: string; // 例: `anon:${anonId}` または `user:${userId}`
  identityLimit: number; // 匿名=2 / ログイン済み無料=3
  ipHash: string; // ハッシュ済みIP（生IPは保存しない）
  date: string; // YYYYMMDD（呼び出し側でUTC等を確定して渡す）
}

// 無料層のレート制限。本人上限とIP上限の両方を見る。
// 超過時は加算しない（拒否）。許可時のみ本人＋IPを +1 する。
export async function checkFreeRateLimit(
  kv: KvStore,
  input: FreeLimitInput,
): Promise<GuardResult> {
  const idKey = `rl:${input.identityKey}:${input.date}`;
  const ipKey = `rl:ip:${input.ipHash}:${input.date}`;
  const [idCount, ipCount] = await Promise.all([
    readCount(kv, idKey),
    readCount(kv, ipKey),
  ]);

  // IPを先に見る（Cookie削除・匿名IDリセットでの回避を塞ぐのが主目的）
  if (ipCount >= IP_DAILY_LIMIT) return { allowed: false, reason: 'ip' };
  if (idCount >= input.identityLimit) return { allowed: false, reason: 'identity' };

  await Promise.all([bump(kv, idKey, idCount), bump(kv, ipKey, ipCount)]);
  return { allowed: true };
}

// サーキットブレーカー：全体の1日生成数が上限に達したら無料を止める（有料は通す）。
// 生成する分だけグローバルカウンタを加算する。
export async function checkCircuitBreaker(
  kv: KvStore,
  tier: 'free' | 'paid',
  date: string,
  dailyGlobalLimit: number,
): Promise<GuardResult> {
  const key = `global:${date}`;
  const count = await readCount(kv, key);

  // 想定外トラフィック/攻撃で原価が暴走するのを止める最後の砦（docs/06）
  if (tier === 'free' && count >= dailyGlobalLimit) {
    return { allowed: false, reason: 'global' };
  }
  await bump(kv, key, count);
  return { allowed: true };
}

export interface GuardInput {
  tier: 'free' | 'paid';
  identityKey: string;
  identityLimit: number;
  ipHash: string;
  date: string;
  dailyGlobalLimit: number;
}

// 生成前の総合ゲート。無料は「本人/IP上限 → 全体上限」の順で判定する。
// レート制限に引っかかった無料はグローバルを加算しない（無駄な加算を避ける）。
export async function guardGeneration(
  kv: KvStore,
  input: GuardInput,
): Promise<GuardResult> {
  if (input.tier === 'free') {
    const rl = await checkFreeRateLimit(kv, {
      identityKey: input.identityKey,
      identityLimit: input.identityLimit,
      ipHash: input.ipHash,
      date: input.date,
    });
    if (!rl.allowed) return rl;
  }
  return checkCircuitBreaker(kv, input.tier, input.date, input.dailyGlobalLimit);
}

// ============================================================
// 認証まわりの試行制限（総当たり・メール爆撃対策）
//   生成のレート制限とは目的が違う（原価防衛ではなくアカウント保護）ので、
//   キー空間も窓も分ける。KV に原子的インクリメントは無いため、厳密な
//   カウントではなく「おおよその上限」として機能させる。
// ============================================================

export const LOGIN_EMAIL_ATTEMPT_LIMIT = 10; // 同一アカウント宛の連続失敗
export const LOGIN_IP_ATTEMPT_LIMIT = 40; // 同一IPからの連続失敗（共有IPを考慮して緩め）
export const LOGIN_WINDOW_SECONDS = 15 * 60;

// パスワード再設定メールは Resend の送信枠を消費する。踏み台にされないよう
// ログインより厳しくする。
export const RESET_EMAIL_REQUEST_LIMIT = 3;
export const RESET_IP_REQUEST_LIMIT = 10;
export const RESET_WINDOW_SECONDS = 60 * 60;

export interface AuthAttemptInput {
  // メールアドレスそのものではなくハッシュを渡すこと（KVキーに生PIIを置かない）
  emailHash: string;
  ipHash: string;
}

// ログイン試行の可否。失敗のみを数えるので、ここでは加算しない
// （成功したら clearLoginAttempts、失敗したら bumpLoginAttempt を呼ぶ）。
export async function checkLoginAttempt(
  kv: KvStore,
  input: AuthAttemptInput,
): Promise<GuardResult> {
  const [emailCount, ipCount] = await Promise.all([
    readCount(kv, `auth:login:email:${input.emailHash}`),
    readCount(kv, `auth:login:ip:${input.ipHash}`),
  ]);
  if (ipCount >= LOGIN_IP_ATTEMPT_LIMIT) return { allowed: false, reason: 'ip' };
  if (emailCount >= LOGIN_EMAIL_ATTEMPT_LIMIT) {
    return { allowed: false, reason: 'identity' };
  }
  return { allowed: true };
}

export async function bumpLoginAttempt(
  kv: KvStore,
  input: AuthAttemptInput,
): Promise<void> {
  const emailKey = `auth:login:email:${input.emailHash}`;
  const ipKey = `auth:login:ip:${input.ipHash}`;
  const [emailCount, ipCount] = await Promise.all([
    readCount(kv, emailKey),
    readCount(kv, ipKey),
  ]);
  await Promise.all([
    kv.put(emailKey, String(emailCount + 1), { expirationTtl: LOGIN_WINDOW_SECONDS }),
    kv.put(ipKey, String(ipCount + 1), { expirationTtl: LOGIN_WINDOW_SECONDS }),
  ]);
}

// ログイン成功で本人側の失敗カウントを戻す。IP側は戻さない
// （1アカウントに成功しただけで、他アカウントへの総当たり枠を回復させない）。
export async function clearLoginAttempts(
  kv: KvStore,
  emailHash: string,
): Promise<void> {
  await kv.put(`auth:login:email:${emailHash}`, '0', { expirationTtl: 60 });
}

// 再設定メールの送信可否。ここは「試行」ではなく「送信」を数えるので、
// 許可した時点で加算する（メールアドレスの存在有無に関わらず消費させ、
// 応答時間や回数の差でアカウントの有無を推測されないようにする）。
export async function checkResetRequest(
  kv: KvStore,
  input: AuthAttemptInput,
): Promise<GuardResult> {
  const emailKey = `auth:reset:email:${input.emailHash}`;
  const ipKey = `auth:reset:ip:${input.ipHash}`;
  const [emailCount, ipCount] = await Promise.all([
    readCount(kv, emailKey),
    readCount(kv, ipKey),
  ]);
  if (ipCount >= RESET_IP_REQUEST_LIMIT) return { allowed: false, reason: 'ip' };
  if (emailCount >= RESET_EMAIL_REQUEST_LIMIT) {
    return { allowed: false, reason: 'identity' };
  }
  await Promise.all([
    kv.put(emailKey, String(emailCount + 1), { expirationTtl: RESET_WINDOW_SECONDS }),
    kv.put(ipKey, String(ipCount + 1), { expirationTtl: RESET_WINDOW_SECONDS }),
  ]);
  return { allowed: true };
}

// 新規登録は初回ボーナス3クレジットが付く＝原価が動く操作なので、IP単位で絞る。
// メール確認を挟んでいない現状では、これがボーナス荒稼ぎに対する主な防波堤になる
// （本来の解はメール確認。docs/06 に既知の弱点として記載）。
export const SIGNUP_IP_DAILY_LIMIT = 3;

export async function checkSignupAttempt(
  kv: KvStore,
  ipHash: string,
  date: string,
): Promise<GuardResult> {
  const key = `auth:signup:ip:${ipHash}:${date}`;
  const count = await readCount(kv, key);
  if (count >= SIGNUP_IP_DAILY_LIMIT) return { allowed: false, reason: 'ip' };
  await bump(kv, key, count);
  return { allowed: true };
}
