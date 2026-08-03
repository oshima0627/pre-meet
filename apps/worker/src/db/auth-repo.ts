import { nowIso, type D1Like } from './d1.js';

// ログイン中のユーザー。氏名・アイコンは保持しない（個人情報を扱わない。CLAUDE.md）。
export interface SessionUser {
  userId: string;
  email: string | null;
}

// 認証の永続化。Supabase Auth を廃止した代替なので、ここが唯一の
// 「誰がログインしているか」の情報源になる。
export interface AuthRepo {
  // Google の sub でユーザーを確保し、初回だけボーナスを付与して user_id を返す。
  upsertUserWithSignupBonus(input: {
    googleSub: string;
    email: string | null;
    bonusCredits: number;
    bonusExpiresAt: string;
  }): Promise<string>;
  createSession(input: {
    tokenHash: string;
    userId: string;
    expiresAt: string;
  }): Promise<void>;
  // 期限切れは null を返し、行も消す。
  getSessionUser(tokenHash: string): Promise<SessionUser | null>;
  deleteSession(tokenHash: string): Promise<void>;
}

export function createD1AuthRepo(db: D1Like): AuthRepo {
  return {
    async upsertUserWithSignupBonus({
      googleSub,
      email,
      bonusCredits,
      bonusExpiresAt,
    }) {
      const now = nowIso();
      // ユーザー作成と初回ボーナスは1トランザクションで行う。分けると、
      // 作成直後に落ちた場合に「ボーナスを一生もらえないユーザー」ができる。
      //
      // ボーナス側が users を join し直しているのは、同時ログインの競合で
      // insert or ignore が空振りしても（＝既存行が勝っても）正しい user_id に
      // 1回だけ付くようにするため。1人1回は credit_ledger の部分ユニーク索引
      // （reason='bonus'）でも二重に守っている。
      await db.batch([
        db
          .prepare(
            'insert or ignore into users (id, google_sub, email, created_at) values (?, ?, ?, ?)',
          )
          .bind(crypto.randomUUID(), googleSub, email, now),
        // メールは Google 側で変更されうるので、ログインのたびに最新へ揃える
        db
          .prepare(
            'update users set email = ? where google_sub = ? and (email is null or email <> ?)',
          )
          .bind(email, googleSub, email),
        db
          .prepare(
            `insert or ignore into credit_ledger (id, user_id, amount, reason, expires_at, created_at)
             select ?, u.id, ?, 'bonus', ?, ?
               from users u where u.google_sub = ?`,
          )
          .bind(crypto.randomUUID(), bonusCredits, bonusExpiresAt, now, googleSub),
      ]);

      const row = await db
        .prepare('select id from users where google_sub = ?')
        .bind(googleSub)
        .first<{ id: string }>();
      if (!row?.id) throw new Error('ユーザーの確保に失敗しました');
      return row.id;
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
        .first<{ user_id: string; expires_at: string; email: string | null }>();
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
  };
}
