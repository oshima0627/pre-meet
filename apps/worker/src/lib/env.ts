import { readFileSync } from 'node:fs';

// 環境変数は必ず型付きで読む（CLAUDE.md）。process.env.X! を直に書かない。

export type ThinkingMode = 'disabled' | 'adaptive';

export interface ModelPricing {
  // 1トークンあたりの USD 単価
  inputPerToken: number;
  outputPerToken: number;
}

export interface WorkerConfig {
  anthropicApiKey: string;
  modelStage1: string;
  modelStage2: string;
  stage2Thinking: ThinkingMode;
  searchProvider: string;
  searchApiKey: string | null;
  // 原価防衛の実効パラメータ（すべて環境変数で調整可能にする）
  maxPages: number; // 収集ページ数の上限（docs/02 の防衛線）
  maxPageChars: number; // 1ページあたりの本文トリム
  maxHtmlChars: number; // 正規表現にかける前のHTML上限。CPU時間の実効的な天井
  maxTotalChars: number; // Stage1 へ渡す本文の総量上限（原価の真の上限）
  cacheTtlDays: number; // 会社キャッシュの有効日数（docs/02: 7日）
  // サーキットブレーカー：全ユーザー合計の1日生成上限（docs/06）。原価暴走の最後の砦
  dailyGlobalLimit: number;
  // 時間の防衛線。どれも「これを超えたら異常」の値で、無限待ちを作らないためにある
  collectBudgetMs: number; // 収集フェーズ全体の打ち切り
  aiTimeoutMs: number; // AI 1呼び出しあたりのタイムアウト
  generationDeadlineMs: number; // 収集〜Stage2 の総締め切り。超過は失敗扱い＋返金
}

// 環境変数の読み出し元。Workers の queue ハンドラでは process.env が
// 空になり得るため、呼び出し側がバインディング由来の env を渡せるようにする。
export type EnvSource = Record<string, string | undefined>;

// モデル別の価格表（$/1M トークン → $/トークン）。
// 価格は変動するため、実装時に公式ドキュメントで最新を確認すること（docs/05）。
// 原価の上振れを検知するため、未知モデルは高めの既定値でガードする。
const PRICING_PER_MTOK: Record<string, { input: number; output: number }> = {
  'claude-haiku-4-5': { input: 1, output: 5 },
  'claude-sonnet-5': { input: 3, output: 15 },
  'claude-opus-4-8': { input: 5, output: 25 },
};
const FALLBACK_PRICING = { input: 15, output: 75 };

export function getPricing(model: string): ModelPricing {
  const p = PRICING_PER_MTOK[model] ?? FALLBACK_PRICING;
  return {
    inputPerToken: p.input / 1_000_000,
    outputPerToken: p.output / 1_000_000,
  };
}

function requireEnv(source: EnvSource, key: string): string {
  const v = source[key];
  if (!v || v.trim() === '') {
    throw new Error(`環境変数 ${key} が未設定です（.env.example を参照）`);
  }
  return v.trim();
}

function optionalEnv(source: EnvSource, key: string, fallback: string): string {
  const v = source[key];
  return v && v.trim() !== '' ? v.trim() : fallback;
}

// 正の数値の環境変数を読む。未設定・不正なら fallback
function optionalNum(source: EnvSource, key: string, fallback: number): number {
  const v = source[key];
  const n = v ? Number(v) : NaN;
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

// Workers のバインディング env から文字列値（vars とシークレット）だけを取り出す。
// D1/KV/Queue のバインディングは値が文字列でないので自然に除外される。
export function textEnv(env: object): EnvSource {
  const out: EnvSource = {};
  for (const [key, value] of Object.entries(env)) {
    if (typeof value === 'string') out[key] = value;
  }
  return out;
}

export function loadConfig(source: EnvSource = process.env): WorkerConfig {
  // Stage2 は商品価値の核なので推論品質を優先し、既定を adaptive にする（docs/05）。
  // 原価を抑えたい場合は環境変数 MODEL_STAGE2_THINKING=disabled で戻せる。
  const thinking = optionalEnv(source, 'MODEL_STAGE2_THINKING', 'adaptive');
  return {
    anthropicApiKey: requireEnv(source, 'ANTHROPIC_API_KEY'),
    modelStage1: optionalEnv(source, 'MODEL_STAGE1', 'claude-haiku-4-5'),
    modelStage2: optionalEnv(source, 'MODEL_STAGE2', 'claude-sonnet-5'),
    stage2Thinking: thinking === 'adaptive' ? 'adaptive' : 'disabled',
    searchProvider: optionalEnv(source, 'SEARCH_PROVIDER', 'brave'),
    searchApiKey: source.SEARCH_API_KEY?.trim() || null,
    // 実測（Phase 0）で原価が概算の約2倍だったため、既定を控えめに調整。
    // 総量上限が原価の実効的な天井になる（Stage1=Haiku の入力を約$0.03に抑える狙い）
    maxPages: optionalNum(source, 'MAX_PAGES', 8),
    maxPageChars: optionalNum(source, 'MAX_PAGE_CHARS', 6_000),
    // 数MB級の巨大ページでCPUが暴走するのを止める安全弁。下げすぎると本文を
    // 削ってしまう（本文がHTMLの数%しかなく後方に固まっているサイトがある）
    maxHtmlChars: optionalNum(source, 'MAX_HTML_CHARS', 400_000),
    maxTotalChars: optionalNum(source, 'MAX_TOTAL_CHARS', 30_000),
    cacheTtlDays: optionalNum(source, 'CACHE_TTL_DAYS', 7),
    dailyGlobalLimit: optionalNum(source, 'DAILY_GLOBAL_LIMIT', 500),
    // 収集は 1req/1s なので、候補が全部404でも打ち切れるようにする
    collectBudgetMs: optionalNum(source, 'COLLECT_BUDGET_MS', 45_000),
    // 非ストリーミング呼び出しは SDK 既定だと max_tokens 次第で最大60分待つ。
    // 総締め切りより長い待ちは無意味なので明示的に縛る
    aiTimeoutMs: optionalNum(source, 'AI_TIMEOUT_MS', 180_000),
    // クライアントのポーリング上限（5分）より内側に置く。そうしないと
    // 「画面は諦めたのにサーバーは走り続け、返金もされない」状態が残る
    generationDeadlineMs: optionalNum(source, 'GENERATION_DEADLINE_MS', 240_000),
  };
}

// 依存を増やさない最小の .env ローダー（Phase 0 のCLI用）。
// KEY=VALUE 形式のみ。既に process.env にある値は上書きしない。
export function loadDotenv(path: string): void {
  let raw: string;
  try {
    raw = readFileSync(path, 'utf8');
  } catch {
    return; // ファイルが無ければ何もしない
  }
  // 先頭のBOMを除去（Windowsのメモ帳でUTF-8保存すると付き、
  // 1行目のキー名にBOMが混じって未設定扱いになるのを防ぐ）
  if (raw.charCodeAt(0) === 0xfeff) raw = raw.slice(1);
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    // 前後のクォートを剥がす
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (key && process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}
