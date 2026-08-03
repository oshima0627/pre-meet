// Cloudflare Worker のエントリ。OpenNext が生成する fetch ハンドラをそのまま使い、
// リサーチ生成用の Queue コンシューマだけを足す（@opennextjs/cloudflare の
// custom worker 方式）。
//
// なぜ Queue が要るか: Cloudflare の ctx.waitUntil() はレスポンス送信後
// 「最大30秒」しか実行を延長しない。収集＋Stage1＋Stage2 は実測で数分かかるため、
// waitUntil に載せると必ず途中で殺され、レポートが queued のまま残る
// （画面はポーリングし続けて何も出ない）。Queue コンシューマはリクエストの
// ライフサイクルから独立して走るので、この制限を受けない。

// @ts-ignore `.open-next/worker.js` はビルド時に生成される
import { default as handler } from './.open-next/worker.js';
import { handleResearchJob, isResearchJob } from '@premeet/worker';

// Queue バインディングの構造的な型。@cloudflare/workers-types への依存を
// 増やさないため、使う形だけをここで宣言する（worker 側 db/d1.ts と同じ方針）。
interface QueueMessage {
  id: string;
  body: unknown;
  ack(): void;
  retry(): void;
}
interface QueueBatch {
  messages: QueueMessage[];
}

export default {
  fetch: handler.fetch,

  async queue(batch: QueueBatch, env: CloudflareEnv): Promise<void> {
    for (const message of batch.messages) {
      if (!isResearchJob(message.body)) {
        // 形が違うメッセージはリトライしても直らないので捨てる
        console.error('[queue] 不正なメッセージを破棄しました:', message.id);
        message.ack();
        continue;
      }
      try {
        await handleResearchJob(message.body, env);
        message.ack();
      } catch (err) {
        // handleResearchJob が投げるのは環境不備（バインディング/シークレット未設定）
        // のときだけ。生成そのものの失敗は finishResearch 内で failed マーク＋
        // 返金まで済ませて正常終了するので、ここには来ない。
        // 環境不備は AI を1回も呼ぶ前に落ちるため、再実行しても原価は増えない。
        console.error('[queue] ジョブの実行に失敗しました:', err);
        message.retry();
      }
    }
  },
};
