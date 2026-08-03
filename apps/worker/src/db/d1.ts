// D1 バインディングの構造的な型。@cloudflare/workers-types への依存を
// Worker パッケージに持ち込まないため、必要な形だけをここで宣言する
// （guard.ts の KvStore と同じ方針）。実際の D1Database はこの形に適合する。

export interface D1Meta {
  // 書き込みが実際に何行に効いたか。条件つき INSERT の成否判定に使う
  changes: number;
}

export interface D1Result<T = unknown> {
  results: T[];
  success: boolean;
  meta: D1Meta;
}

export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = unknown>(): Promise<T | null>;
  all<T = unknown>(): Promise<D1Result<T>>;
  run(): Promise<D1Result>;
}

export interface D1Like {
  prepare(query: string): D1PreparedStatement;
  // batch は1トランザクションで実行される。D1 には対話的トランザクションが
  // 無いため、複数文の原子性が要る箇所（決済・マージ）は必ずこれを使う
  batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]>;
}

// 全テーブルの時刻カラムをこの書式に統一する。SQLite の
// strftime('%Y-%m-%dT%H:%M:%fZ','now') と同一書式なので、
// DB 既定値とアプリ発番の値が辞書順で正しく比較できる。
export function nowIso(): string {
  return new Date().toISOString();
}

// jsonb カラム相当。null は null のまま入れる（'null' 文字列にしない）
export function toJsonColumn(value: unknown): string | null {
  return value == null ? null : JSON.stringify(value);
}

// jsonb カラムの読み出し。壊れた JSON は「無かったこと」にする
// （呼び出し側で zod 検証にかけるため、ここでは型を主張しない）。
export function fromJsonColumn(raw: unknown): unknown {
  if (typeof raw !== 'string' || raw === '') return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

// SQLite に boolean 型は無いので 0/1 で往復させる
export function toBoolColumn(value: boolean): number {
  return value ? 1 : 0;
}

export function fromBoolColumn(raw: unknown): boolean {
  return raw === 1 || raw === true;
}
