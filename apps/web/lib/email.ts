import { appUrl, resendConfig } from './env';

// メール送信（Resend）。SDK を足さず REST を直接叩く。
// Workers 上で動かすのに Node 依存を持ち込みたくないのと、
// 使うエンドポイントが1つだけで依存を増やす価値がないため。

const RESEND_ENDPOINT = 'https://api.resend.com/emails';

interface SendMailInput {
  to: string;
  subject: string;
  text: string;
}

async function sendMail({ to, subject, text }: SendMailInput): Promise<void> {
  const { apiKey, from } = resendConfig();
  const res = await fetch(RESEND_ENDPOINT, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${apiKey}`,
      'content-type': 'application/json',
    },
    // HTML を送らないのは、リンクだけの短い本文でありデザインが不要なため。
    // テキストのみの方が迷惑メール判定にも強い
    body: JSON.stringify({ from, to, subject, text }),
  });
  if (!res.ok) {
    // 本文にはメールアドレスが載りうるので、そのまま外へ出さない
    throw new Error(`Resend への送信に失敗しました (${res.status})`);
  }
}

// パスワード再設定リンク。有効期限は呼び出し側と揃えて文面に出す。
export async function sendPasswordResetMail(
  to: string,
  token: string,
  expiresInMinutes: number,
): Promise<void> {
  const link = `${appUrl()}/reset-password?token=${encodeURIComponent(token)}`;
  await sendMail({
    to,
    subject: '【PreMeet】パスワード再設定のご案内',
    text: [
      'PreMeet のパスワード再設定をリクエストされました。',
      '',
      '以下のリンクを開いて新しいパスワードを設定してください。',
      link,
      '',
      `このリンクは ${expiresInMinutes} 分で無効になり、1回だけ使えます。`,
      '再設定するとログイン中の端末はすべてログアウトされます。',
      '',
      'このメールに心当たりがない場合は、何もせず破棄してください。',
      'パスワードは変更されません。',
    ].join('\n'),
  });
}
