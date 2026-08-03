# CLAUDE.md — 開発ガイド（pre-meet）

このリポジトリで作業する際の指針。作業前に必ず `docs/` を参照すること。

## プロジェクト概要

PreMeet（リポジトリ名: `pre-meet`） — 会社URLを入力すると商談前リサーチシートをAI生成するWebアプリ。
収益モデルは **サブスクではなくクレジット買い切り**。無人運用が前提。

## 最重要の設計原則

1. **原価防衛を最優先する。** 個人開発の無人運用のため、AI呼び出しの上限・
   レート制限・キャッシュ・サーキットブレーカーは機能ではなく前提条件。
   これらを省いた実装は受け入れない
2. **事実と推測を混ぜない。** Stage1（事実抽出）とStage2（仮説構築）は必ず分離する
3. **個人情報を扱わない。** 個人名・名刺情報を保存するカラムやフォームを追加しない
4. **失敗時はクレジットを返す。** 返金対応という「実作業」を発生させない

## 技術スタック

- Next.js 15 (App Router) / TypeScript / Tailwind CSS / shadcn/ui
- Cloudflare Workers + Queues + KV + R2
- Cloudflare D1 (SQLite) ※ スキーマは `d1/migrations` が単一の情報源
- 認証はメール＋パスワードの自前実装 + D1 セッション（Supabase は廃止）。
  鍵導出(PBKDF2)は**ブラウザ側**。Workers 無料プランの CPU 10ms に収めるため
- メール送信は Resend（パスワード再設定のみ。他の用途に広げない）
- Claude API（Stage1=安価モデル / Stage2=上位モデル）
- Stripe Checkout（`mode: "payment"` のみ。サブスクは実装しない）

## コーディング規約

- **コメントは日本語**で書く。なぜそうしているかを書く（何をしているかは書かない）
- 型は `packages/shared/types.ts` を単一の情報源とする。Worker と Web で重複定義しない
- AI出力は必ず zod で検証する。`as any` でのバイパス禁止
- 環境変数は必ず型付きで読む。直接 `process.env.X!` を書かない
- DB アクセスは `apps/worker/src/db/` のリポジトリに閉じる。ルートや画面に SQL を書かない
- D1 に RLS は無い。「公開 or 所有者本人」の判定はリポジトリ側で必ず行う
- エラーは `AppError(code)` に統一。docs/04 のエラーコード表に従う

## ディレクトリ

```
apps/web/      Next.js（画面・BFF・Stripe Webhook）
apps/worker/   Cloudflare Workers（収集・AI生成・Queue）
packages/shared/  型定義
d1/migrations/    DBマイグレーション（Cloudflare D1 / SQLite）
scripts/       検証用CLI
```

## 実装時の必須チェック

新しくAI呼び出しやクロール処理を追加する際は、以下を必ず確認する。

- [ ] 呼び出し回数に上限があるか
- [ ] 入力トークンにトリムがかかっているか
- [ ] キャッシュで回避できないか
- [ ] 失敗時にクレジットが返るか
- [ ] リトライは最大1回か

クレジット台帳（`credit_ledger`）に触る変更では、加えて以下を必ず確認する。
D1 には plpgsql の RPC も対話的トランザクションも無く、分けて await した瞬間に
二重消費・二重付与が起きる。

- [ ] 「読んでから書く」を単一SQL文に畳んでいるか（分けて await していないか）
- [ ] 複数文が必要なら `batch()`（1トランザクション）に入れているか
- [ ] 冪等性が DB 側の部分ユニーク索引でも二重に守られているか
- [ ] `python3 d1/check-schema.py` が通るか

認証まわりを触る変更では `npm run check:kdf`（往復とサーバーCPU実測）も通すこと。

## 禁止事項

- サブスクリプション課金の実装
- 個人情報を保存するスキーマの追加
- robots.txt を無視するクロール
- AI呼び出しの無制限リトライ
- クライアント側から DB を直接叩けるようにすること（D1 はサーバー専用）
- `RESEND_API_KEY` をクライアント側で参照すること
- パスワードを可逆な形（平文・暗号化）で保存すること
- サーバー側で重い鍵導出を回すこと（無料プランの CPU 10ms を超える）
- セッション/再設定トークンの生値を DB に保存すること（保存するのは SHA-256 だけ）
- Stripe Webhook の署名検証を省くこと

## 現在のフェーズ

**Phase 1（MVP）実装中** — Phase 0（精度検証）の CLI とパイプラインは実装済み。

実装済み:
- Phase 0: `scripts/verify.ts` / `verify-batch.ts`（収集→Stage1→Stage2→採点シート）
- Worker: 収集・2段階生成・7日キャッシュ・レート制限/サーキットブレーカー・
  BFF ハンドラ（`handleResearchRequest`）
- 生成の非同期化: Cloudflare Queues（`custom-worker.ts` の `queue()`）。
  `waitUntil` はレスポンス後30秒で切れるため、数分かかる生成には使えない
- DB: `d1/migrations`（D1 スキーマ・クレジット台帳）＋ `d1/check-schema.py`（台帳SQLの検証）
- 認証: メール＋パスワード自前実装（ブラウザ側PBKDF2 / D1 セッション / Resend で再設定）
- Web: Next.js 15（LP/結果/料金/法務、`/api/research` `/api/checkout`
  `/api/stripe/webhook`、認証・匿名マージ・計測）

未了（deploy/実サービス接続が前提）:
- Cloudflare Pages/Workers への実デプロイ、実キーでのE2E動作確認、
  10社での精度採点（Phase 0 合格判定）
- Phase 2 送り: PDF出力 / 共有リンクOGP / 自社情報保存 / 業種別テンプレ（docs/08）
