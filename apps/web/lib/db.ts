import {
  createD1AuthRepo,
  createD1Repo,
  type AuthRepo,
  type D1Like,
  type ReportRepo,
} from '@premeet/worker';

// Cloudflare D1 バインディング（DB）を取り出す。
// バインディングは実行時 env にしか無いので同期では取れない（cf.ts の KV と同じ）。
// ローカルは `initOpenNextCloudflareForDev()` 経由で miniflare のローカル D1 に繋がる。
async function getD1(): Promise<D1Like> {
  // 代入で受けているのは、実体の D1Database が D1Like と構造的に一致することを
  // コンパイル時に検査させるため（as でごまかすと不一致が実行時まで出ない）
  let binding: D1Like | undefined;
  try {
    const { getCloudflareContext } = await import('@opennextjs/cloudflare');
    binding = getCloudflareContext().env.DB;
  } catch {
    throw new Error(
      'Cloudflare 実行コンテキストがありません（D1 は wrangler / next dev 経由でのみ利用できます）',
    );
  }
  if (!binding) {
    throw new Error(
      'D1 バインディング DB が未設定です（wrangler.jsonc の d1_databases を確認）',
    );
  }
  return binding;
}

// サーバー側で使うリポジトリ。D1 はバインディング直結なので、
// アクセス制御（公開 or 所有者本人）は必ずリポジトリ内で判定している。
export async function getServerRepo(): Promise<ReportRepo> {
  return createD1Repo(await getD1());
}

export async function getAuthRepo(): Promise<AuthRepo> {
  return createD1AuthRepo(await getD1());
}
