// 実装そのものを import して、往復とサーバー側CPUコストを確認する。
import {
  deriveClientKey,
  normalizeEmail,
  KDF_VERSION,
  isValidClientKey,
} from '../apps/web/lib/password-kdf.js';
import {
  hashClientKey,
  verifyClientKey,
  readClientKeyInput,
  storedKdfVersion,
} from '../apps/web/lib/password.js';

function ms(t: bigint): number {
  return Number(t) / 1e6;
}

async function main() {
  const email = '  Oshima@Example.COM ';
  const password = 'correct horse battery staple';

  // --- 正規化がクライアント/サーバーで一致するか（ズレるとログイン不能になる） ---
  const normalized = normalizeEmail(email);
  console.log('正規化:', JSON.stringify(normalized));
  if (normalized !== 'oshima@example.com') throw new Error('NG: 正規化が想定と違う');

  // --- クライアント側の導出コスト（利用者の端末で1回だけ払う） ---
  let t = process.hrtime.bigint();
  const key = await deriveClientKey(email, password);
  const deriveMs = ms(process.hrtime.bigint() - t);
  console.log(`クライアント導出(600k): ${deriveMs.toFixed(0)}ms`);
  if (!isValidClientKey(key)) throw new Error('NG: 鍵の形式が不正');

  // 大文字/前後空白の違いで同じ鍵になること（＝同じソルトを再現できている）
  const key2 = await deriveClientKey('oshima@example.com', password);
  if (key !== key2) throw new Error('NG: メール表記ゆれで鍵が変わった');
  console.log('OK: メールの表記ゆれを吸収して同じ鍵になる');

  // --- サーバー側のコスト（Workers 無料枠 10ms に収まるか） ---
  t = process.hrtime.bigint();
  const stored = await hashClientKey(key, KDF_VERSION);
  const hashMs = ms(process.hrtime.bigint() - t);

  t = process.hrtime.bigint();
  const ok = await verifyClientKey(key, stored);
  const verifyMs = ms(process.hrtime.bigint() - t);

  console.log(`サーバー保存: ${hashMs.toFixed(3)}ms / サーバー照合: ${verifyMs.toFixed(3)}ms`);
  console.log('保存形式:', stored.slice(0, 24) + '…');
  if (!ok) throw new Error('NG: 正しい鍵で照合できない');
  if (verifyMs > 5) throw new Error(`NG: サーバー照合が重すぎる (${verifyMs}ms)`);
  console.log('OK: サーバー側は無料枠(10ms)に十分収まる');

  // --- 誤ったパスワードを弾くか ---
  const wrongKey = await deriveClientKey(email, 'wrong password');
  if (await verifyClientKey(wrongKey, stored)) throw new Error('NG: 誤パスワードが通った');
  console.log('OK: 誤ったパスワードは不一致');

  // --- 別ユーザーは同じパスワードでも別の鍵（ソルトが効いている） ---
  const otherKey = await deriveClientKey('other@example.com', password);
  if (otherKey === key) throw new Error('NG: 別アドレスで鍵が衝突した');
  if (await verifyClientKey(otherKey, stored)) throw new Error('NG: 別ユーザーの鍵が通った');
  console.log('OK: 同じパスワードでもアドレスが違えば別の鍵');

  // --- 移行用ダミーハッシュは必ず不一致（d1/README の手順が成立するか） ---
  if (await verifyClientKey(key, 'migrated')) throw new Error('NG: ダミーハッシュが通った');
  console.log('OK: 移行用ダミーハッシュ("migrated")では絶対にログインできない');

  // --- 版の記録（将来の反復回数引き上げに備える） ---
  if (storedKdfVersion(stored) !== KDF_VERSION) throw new Error('NG: 版が記録されていない');
  console.log('OK: 保存値に鍵導出の版が入っている');

  // --- リクエストボディの検証 ---
  if (readClientKeyInput({ kdfVersion: KDF_VERSION, key }) === null) {
    throw new Error('NG: 正当な入力が拒否された');
  }
  for (const bad of [
    { kdfVersion: 99, key },
    { kdfVersion: KDF_VERSION, key: 'short' },
    { kdfVersion: KDF_VERSION, key: 'a'.repeat(43) + '!' },
    { kdfVersion: KDF_VERSION },
    {},
  ]) {
    if (readClientKeyInput(bad as never) !== null) {
      throw new Error(`NG: 不正な入力が通った ${JSON.stringify(bad).slice(0, 40)}`);
    }
  }
  console.log('OK: 不正な kdfVersion / 鍵形式を拒否');

  // --- 参考: 旧方式（サーバーで210k回）だとどれだけ CPU を食うか ---
  const raw = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits'],
  );
  t = process.hrtime.bigint();
  await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: new Uint8Array(16), iterations: 210_000 },
    raw, 256,
  );
  const oldMs = ms(process.hrtime.bigint() - t);
  console.log(`\n参考: 旧方式（サーバーで210k回）= ${oldMs.toFixed(0)}ms → 無料枠10msを大幅超過`);
  console.log(`     新方式のサーバー負荷 = ${verifyMs.toFixed(3)}ms（約 ${(oldMs / verifyMs).toFixed(0)} 分の1）`);

  console.log('\n全チェック通過');
}

main().catch((e) => {
  console.error(e.message ?? e);
  process.exit(1);
});
