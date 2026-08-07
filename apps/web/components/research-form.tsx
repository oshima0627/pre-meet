'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { SellerUseCase } from '@premeet/shared';

// 売り手の用途の選択肢（表示ラベル）。既定は「その他/未指定」＝汎用。
const USE_CASE_OPTIONS: { value: SellerUseCase; label: string }[] = [
  { value: 'other', label: '未選択（汎用）' },
  { value: 'ai_dx', label: 'AIコンサル・DX支援' },
  { value: 'recruiting', label: '人材紹介・採用支援' },
  { value: 'web_marketing', label: 'Web制作・マーケティング支援' },
  { value: 'saas_system', label: '業務システム・SaaS' },
  { value: 'advertising', label: '広告運用・代理店' },
  { value: 'consulting', label: '経営・業務コンサル' },
];

// URLか企業名かを簡易判定（http始まり or ドットを含む → URL）
function guessType(v: string): 'url' | 'name' {
  const s = v.trim();
  if (/^https?:\/\//i.test(s)) return 'url';
  if (/\.[a-z]{2,}/i.test(s) && !/\s/.test(s)) return 'url';
  return 'name';
}

// 生成の段階。サーバーのパイプライン（収集→Stage1→Stage2）に対応させた表示。
// 実測の目安秒数で進めるが、レスポンス到着時に「完了」へ飛ばす（嘘をつかない）。
interface Step {
  label: string;
  // この段階に入るおおよその経過秒（あくまで表示上の目安）
  atSec: number;
}
const STEPS_FREE: Step[] = [
  { label: 'サイトを収集しています', atSec: 0 },
  { label: '事実を抽出しています', atSec: 6 },
  { label: '仕上げています', atSec: 14 },
];
const STEPS_PAID: Step[] = [
  { label: 'サイトを収集しています', atSec: 0 },
  { label: '事実を抽出しています', atSec: 6 },
  { label: '仮説・切り口・質問・反論を構築しています', atSec: 16 },
  { label: '仕上げています', atSec: 55 },
];

// 生成完了までのポーリング上限（背景生成が長引いても永遠に待たない）。
const POLL_MAX_MS = 5 * 60 * 1000;
const POLL_INTERVAL_MS = 2500;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function ResearchForm({ loggedIn = false }: { loggedIn?: boolean }) {
  const [input, setInput] = useState('');
  // 未ログインは完全版を選べない（下の選択UIでロック）。既定は無料。
  const [tier, setTier] = useState<'free' | 'paid'>('free');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState(0); // 経過秒
  // 商材タイプ（任意）。完全版(paid)の切り口・質問・反論を依頼主の商材に寄せる。
  // 無料版は Stage2 を実行しないため送らない。
  const [useCase, setUseCase] = useState<SellerUseCase>('other');
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const router = useRouter();

  const steps = tier === 'paid' ? STEPS_PAID : STEPS_FREE;
  // 経過秒から現在の段階を決める（最後の段階で頭打ち＝完了前に「完了」と言わない）
  const currentStep = steps.reduce(
    (acc, s, i) => (elapsed >= s.atSec ? i : acc),
    0,
  );

  useEffect(() => {
    // ローディング中だけ経過秒を刻む
    if (loading) {
      setElapsed(0);
      timerRef.current = setInterval(() => setElapsed((e) => e + 1), 1000);
    } else if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [loading]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!input.trim()) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/research', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          input,
          inputType: guessType(input),
          tier,
          // 完全版のときだけ送る（無料版では使われず、キャッシュも外れるため）。
          // 用途が未選択なら送らない（送ると出力は汎用のままキャッシュだけ外れる）
          ownContext:
            tier === 'paid' && useCase !== 'other'
              ? { useCase }
              : null,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json?.error?.message ?? '生成に失敗しました');
        return;
      }
      // キャッシュヒットは即完了。それ以外は背景生成なので状態をポーリングする。
      if (json.status === 'done') {
        router.push(`/r/${json.slug}`);
        return;
      }
      const finished = await pollUntilDone(json.slug);
      if (finished.ok) router.push(`/r/${json.slug}`);
      else setError(finished.message);
    } catch {
      setError('通信に失敗しました。しばらくして再度お試しください。');
    } finally {
      setLoading(false);
    }
  }

  // 背景生成の完了を /api/status/[slug] で待つ（done→成功 / failed→失敗 / 時間切れ）。
  async function pollUntilDone(
    slug: string,
  ): Promise<{ ok: true } | { ok: false; message: string }> {
    const started = Date.now();
    while (Date.now() - started < POLL_MAX_MS) {
      await sleep(POLL_INTERVAL_MS);
      try {
        const r = await fetch(`/api/status/${slug}`, { cache: 'no-store' });
        if (r.ok) {
          const j = await r.json();
          if (j.status === 'done') return { ok: true };
          if (j.status === 'failed') {
            return {
              ok: false,
              message:
                j.report?.errorCode === 'THIN_CONTENT'
                  ? '公開情報が少なく、十分なリサーチができませんでした。'
                  : '生成に失敗しました。クレジットは返還されます。',
            };
          }
        }
      } catch {
        // 一時的な通信エラーは無視して次のポーリングへ
      }
    }
    return {
      ok: false,
      message:
        '生成に時間がかかっています。しばらくしてから「リサーチ一覧」でご確認ください。',
    };
  }

  // プラン選択カード（選択中はブランドのリングで強調）。
  const tierCardCls = (selected: boolean) =>
    `flex-1 cursor-pointer rounded-xl border p-3 text-sm transition ${
      selected
        ? 'border-indigo-500 bg-indigo-50/60 ring-2 ring-indigo-500/20'
        : 'border-slate-200 bg-white hover:border-slate-300'
    } ${loading ? 'pointer-events-none opacity-60' : ''}`;

  return (
    <form onSubmit={submit} className="space-y-4">
      <div>
        {/* サービスの中心となる唯一の入力欄。プレースホルダだけだと、
            入力を始めた時点で何を入れる欄か分からなくなる（支援技術でも同じ）。 */}
        <label
          htmlFor="research-input"
          className="mb-1.5 block text-sm font-medium text-slate-700"
        >
          調べたい会社のURL、または企業名
        </label>
        <div className="relative">
          {/* 入力欄の先頭にリンクアイコンを添えて用途を一目で伝える */}
          <svg
            viewBox="0 0 24 24"
            className="pointer-events-none absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-500"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden
          >
            <path d="M10 13a5 5 0 0 0 7.07 0l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71M14 11a5 5 0 0 0-7.07 0l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
          </svg>
          <input
            id="research-input"
            name="research-input"
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="https://example.co.jp または 企業名"
            className="field pl-11"
            disabled={loading}
            autoComplete="off"
          />
        </div>
      </div>

      {/* スマホでは縦積み（横並びだと長いラベルが窮屈に折り返すため）。
          fieldset で括るのは、2択が1つの選択肢群だと支援技術に伝えるため。 */}
      <fieldset className="flex flex-col gap-2 sm:flex-row">
        <legend className="sr-only">出力するリサーチの種類</legend>
        <label className={tierCardCls(tier === 'free')}>
          <span className="flex items-center gap-2">
            <input
              type="radio"
              // name を揃えないとブラウザ上は別々のラジオになり、
              // 矢印キーでの移動も「2つのうち1つ目」の読み上げも効かない
              name="tier"
              value="free"
              className="accent-indigo-600"
              checked={tier === 'free'}
              onChange={() => setTier('free')}
              disabled={loading}
            />
            <span className="font-semibold text-slate-900">無料</span>
          </span>
          <span className="mt-1 block pl-6 text-xs text-slate-600">
            事実の要約まで
          </span>
        </label>
        {loggedIn ? (
          <label className={tierCardCls(tier === 'paid')}>
            <span className="flex items-center gap-2">
              <input
                type="radio"
                name="tier"
                value="paid"
                className="accent-indigo-600"
                checked={tier === 'paid'}
                onChange={() => setTier('paid')}
                disabled={loading}
              />
              <span className="font-semibold text-slate-900">完全版</span>
              <span className="rounded-full bg-gradient-to-r from-indigo-600 to-violet-600 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                1クレジット
              </span>
            </span>
            <span className="mt-1 block pl-6 text-xs text-slate-600">
              仮説・切り口・質問・反論
            </span>
          </label>
        ) : (
          // 未ログインは完全版を選べない。モダンに「ロック→登録で解放」を見せる。
          // 遷移先を /signup にしているのは、ここで止まっているのは新規の人が
          // 大半で、初回3クレジット無料が解放の動機になるため（docs/03）。
          // aria-disabled は付けない。実際には押せて遷移するリンクに「無効」と
          // 宣言すると、支援技術の利用者だけが解放導線を見失う。
          <a
            href="/signup"
            className="group relative flex-1 overflow-hidden rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-sm transition hover:border-indigo-300 hover:bg-indigo-50/40"
          >
            <span className="flex items-center gap-2">
              <span aria-hidden className="text-slate-500">
                🔒
              </span>
              <span className="font-semibold text-slate-700">
                完全版<span className="sr-only">（登録すると選べます）</span>
              </span>
              <span className="rounded-full bg-slate-200 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700">
                1クレジット
              </span>
            </span>
            <span className="mt-1 block pl-6 text-xs text-slate-600">
              仮説・切り口・質問・反論
            </span>
            <span className="mt-2 flex items-center gap-1 pl-6 text-xs font-semibold text-indigo-700 group-hover:underline">
              ログインで解放 →
            </span>
          </a>
        )}
      </fieldset>

      {/* 用途（任意）。完全版のときだけ表示・送信し、切り口を商材領域に寄せる。 */}
      {tier === 'paid' && (
        <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-4">
          <label
            htmlFor="use-case"
            className="block text-sm font-semibold text-slate-800"
          >
            あなたの商材 <span className="font-normal text-slate-600">（任意）</span>
          </label>
          <p className="mt-0.5 text-xs leading-relaxed text-slate-600">
            選ぶと、完全版の切り口・ヒアリング質問・想定反論をその商材に合わせて最適化します。
          </p>
          <select
            id="use-case"
            value={useCase}
            onChange={(e) => setUseCase(e.target.value as SellerUseCase)}
            className="field mt-3 py-2.5 text-sm"
            disabled={loading}
          >
            {USE_CASE_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </div>
      )}

      <button
        type="submit"
        disabled={loading}
        className="btn-primary w-full py-3 text-base"
      >
        {loading ? '生成中…' : 'リサーチシートを作成'}
      </button>

      {/* 生成中の進捗パネル。段階と経過秒を出し「固まって見える」のを防ぐ。
          数分かかる処理なので、画面が見えない人にも段階の変化を伝える必要がある
          （aria-live。経過秒まで読み上げると煩いので、読ませるのは段階名だけ）。 */}
      {loading && (
        <div className="rounded-xl border border-indigo-100 bg-indigo-50/50 p-4">
          <ul className="space-y-2" aria-live="polite" aria-atomic="false">
            {steps.map((s, i) => {
              const done = i < currentStep;
              const active = i === currentStep;
              return (
                <li
                  key={s.label}
                  className={`flex items-center gap-2 text-sm ${
                    done
                      ? 'text-slate-600'
                      : active
                        ? 'font-semibold text-indigo-800'
                        : 'text-slate-600'
                  }`}
                >
                  <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center">
                    {done ? (
                      <span aria-hidden className="text-green-700">
                        ✓
                      </span>
                    ) : active ? (
                      // くるくる回るスピナー
                      <span
                        aria-hidden
                        className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-indigo-300 border-t-indigo-600"
                      />
                    ) : (
                      <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-slate-400" />
                    )}
                  </span>
                  {s.label}
                  {done && <span className="sr-only">（完了）</span>}
                </li>
              );
            })}
          </ul>
          <p className="mt-3 text-xs text-slate-600">経過 {elapsed} 秒</p>
        </div>
      )}

      {/* エラーは即座に読み上げる（alert）。見えていないと押し直しが起きる */}
      {error && (
        <p role="alert" className="text-sm font-medium text-red-700">
          {error}
        </p>
      )}
      <p className="text-xs text-slate-600">
        公開情報のみを収集します。生成結果はAIによる推測を含み、正確性を保証しません。
      </p>
    </form>
  );
}
