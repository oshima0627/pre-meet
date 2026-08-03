import { nowIso, type D1Like } from './d1.js';

// ログイン中のユーザー。氏名等は保持しない（個人情報を扱わない。CLAUDE.md）。
export interface SessionUser {
  userId: string;
  email: string;
}

// ログイン照合に必要な最小限。パスワードハッシュは呼び出し側で検証する。
export interface UserCredentials {
  userId: string;
  passwordHash: string;
}

// 認証の永続化。Supabase Auth を廃止した代替なので、ここが唯一の
// 「誰がログインしているか」の情報源になる。
export interface AuthRepo {
  // 新規登録。初回ボーナスまで含めて1トランザクションで確定する。
  // メールが既に使われていれば null（＝既存アカウントには一切触れない）。
  createUserWithSignupBonus(input: {
    email: string;
    passwordHash: string;
    bonusCredits: number;
    bonusExpiresAt: string;
  }): Promise<string | null>;
  // ログイン照合用。存在しなければ null。
  getUserCredentials(email: string): Promise<UserCredentials | null>;
  createSession(input: {
    tokenHash: string;
    userId: string;
    expiresAt: string;
  }): Promise<void>;
  // 期限切れは null を返し、行も消す。
  getSessionUser(tokenHash: string): Promise<SessionUser | null>;
  deleteSession(tokenHash: string): Promise<void>;

  // --- パスワードリセット ---
  // メールアドレスから user_id を引く（存在しなければ null）。
  findUserIdByEmail(email: string): Promise<string | null>;
  createPasswordReset(input: {
    tokenHash: string;
    userId: string;
    expiresAt: string;
  }): Promise<void>;
  // 再設定画面で鍵導出のソルトを再現するためにメールを引く（読み取りのみ。
  // トークンは消費しない）。無効・期限切れ・使用済みなら null。
  findPasswordResetEmail(tokenHash: string): Promise<string | null>;
  // トークンを消費してパスワードを差し替える。成功したら true。
  // 期限切れ・使用済み・存在しないトークンは false（何も変えない）。
  consumePasswordReset(input: {
    tokenHash: string;
    passwordHash: string;
  }): Promise<boolean>;
}

export function createD1AuthRepo(db: D1Like): AuthRepo {
  return {
    async createUserWithSignupBonus({
      email,
      passwordHash,
      bonusCredits,
      bonusExpiresAt,
    }) {
      const userId = crypto.randomUUID();
      const now = nowIso();

      // ユーザー作成と初回ボーナスは1トランザクションで行う。分けると、
      // 作成直後に落ちた場合に「ボーナスを一生もらえないユーザー」ができる。
      //
      // ボーナス側の条件を「いま作ろうとしている id が実在すること」にしている
      // のが要点。メール重複で users 側が握りつぶされたとき、既存の他人の
      // アカウントにボーナスが付くのを防ぐ。
      const results = await db.batch([
        db
          .prepare(
            'insert or ignore into users (id, email, password_hash, created_at) values (?, ?, ?, ?)',
          )
          .bind(userId, email, passwordHash, now),
        db
          .prepare(
            `insert or ignore into credit_ledger (id, user_id, amount, reason, expires_at, created_at)
             select ?, ?, ?, 'bonus', ?, ?
              where exists (select 1 from users where id = ? and email = ?)`,
          )
          .bind(
            crypto.randomUUID(),
            userId,
            bonusCredits,
            bonusExpiresAt,
            now,
            userId,
            email,
          ),
      ]);

      // users が増えていなければメール重複。呼び出し側でその旨を返す
      return (results[0]?.meta.changes ?? 0) > 0 ? userId : null;
    },

    async getUserCredentials(email) {
      const row = await db
        .prepare('select id, password_hash from users where email = ?')
        .bind(email)
        .first<{ id: string; password_hash: string }>();
      if (!row) return null;
      return { userId: row.id, passwordHash: row.password_hash };
    },

    async createSession({ tokenHash, userId, expiresAt }) {
      await db
        .prepare(
          'insert into sessions (id, user_id, created_at, expires_at) values (?, ?, ?, ?)',
        )
        .bind(tokenHash, userId, nowIso(), expiresAt)
        .run();
    },

    async getSessionUser(tokenHash) {
      const row = await db
        .prepare(
          `select s.user_id, s.expires_at, u.email
             from sessions s join users u on u.id = s.user_id
            where s.id = ?`,
        )
        .bind(tokenHash)
        .first<{ user_id: string; expires_at: string; email: string }>();
      if (!row) return null;

      // 期限切れは、その場で消してから未ログイン扱いにする（掃除を兼ねる）
      if (row.expires_at <= nowIso()) {
        await db.prepare('delete from sessions where id = ?').bind(tokenHash).run();
        return null;
      }
      return { userId: row.user_id, email: row.email };
    },

    async deleteSession(tokenHash) {
      await db.prepare('delete from sessions where id = ?').bind(tokenHash).run();
    },

    async findUserIdByEmail(email) {
      const row = await db
        .prepare('select id from users where email = ?')
        .bind(email)
        .first<{ id: string }>();
      return row?.id ?? null;
    },

    async createPasswordReset({ tokenHash, userId, expiresAt }) {
      const now = nowIso();
      await db.batch([
        // 同じユーザーの期限切れトークンをここで掃除しておく（行が増え続けるのを防ぐ）
        db
          .prepare('delete from password_resets where user_id = ? and expires_at <= ?')
          .bind(userId, now),
        db
          .prepare(
            'insert into password_resets (id, user_id, created_at, expires_at) values (?, ?, ?, ?)',
          )
          .bind(tokenHash, userId, now, expiresAt),
      ]);
    },

    async findPasswordResetEmail(tokenHash) {
      const row = await db
        .prepare(
          `select u.email from password_resets p join users u on u.id = p.user_id
            where p.id = ? and p.used_at is null and p.expires_at > ?`,
        )
        .bind(tokenHash, nowIso())
        .first<{ email: string }>();
      return row?.email ?? null;
    },

    async consumePasswordReset({ tokenHash, passwordHash }) {
      const now = nowIso();
      // 「有効なトークンである」ことを各文が独立に確認する形で書き、
      // 最後にトークンを使用済みへ倒す。batch は1トランザクションなので、
      // パスワードだけ変わってトークンが残る、といった中途半端な状態にならない。
      const valid =
        'select user_id from password_resets where id = ? and used_at is null and expires_at > ?';
      const results = await db.batch([
        db
          .prepare(`update users set password_hash = ? where id = (${valid})`)
          .bind(passwordHash, tokenHash, now),
        // パスワードを変えたら既存セッションは全て切る
        // （乗っ取られていた場合に相手のログインを継続させない）
        db
          .prepare(`delete from sessions where user_id = (${valid})`)
          .bind(tokenHash, now),
        // 同じユーザーの他の未使用トークンも無効化する（メールを複数回
        // 送っていた場合に、古いリンクが生き続けないようにする）
        db
          .prepare(
            `update password_resets set used_at = ?
              where used_at is null and id <> ? and user_id = (${valid})`,
          )
          .bind(now, tokenHash, tokenHash, now),
        // 使い切り。ここが実際に1行倒せたかどうかが成否の答えになる
        db
          .prepare(
            'update password_resets set used_at = ? where id = ? and used_at is null and expires_at > ?',
          )
          .bind(now, tokenHash, now),
      ]);
      return (results[3]?.meta.changes ?? 0) > 0;
    },
  };
}
