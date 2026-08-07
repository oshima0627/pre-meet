import { hasEffectiveOwnContext, type ResearchReport } from '@premeet/shared';
import { LockedSection } from './locked-section';

// 確信度の enum を日本語ラベル＋配色に変換する（UIに英語の生値を出さない）。
// 高＝緑・中＝琥珀・低＝灰で、ひと目で確度が伝わるようにする。
const CONFIDENCE: Record<string, { label: string; cls: string }> = {
  high: { label: '確度 高', cls: 'bg-emerald-50 text-emerald-800 ring-emerald-200' },
  medium: { label: '確度 中', cls: 'bg-amber-50 text-amber-800 ring-amber-200' },
  low: { label: '確度 低', cls: 'bg-slate-100 text-slate-600 ring-slate-300' },
};

// 用途（売り手商材）の表示ラベル。「商材を加味」バナーで使う。
const USE_CASE_LABEL: Record<string, string> = {
  ai_dx: 'AIコンサル・DX支援',
  recruiting: '人材紹介・採用支援',
  web_marketing: 'Web制作・マーケティング支援',
  saas_system: '業務システム・SaaS',
  advertising: '広告運用・代理店',
  consulting: '経営・業務コンサル',
};

// 出典URLはAIの出力＝信頼できない入力なので、http(s) 以外は絶対にリンクにしない
// （javascript: 等を href に通すと生成物経由でスクリプトを差し込める）。
function safeHttpUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null;
  } catch {
    return null;
  }
}

// 各事実の出典。「事実と推測を混ぜない」を掲げる以上、どの記述がどのページ由来かを
// 辿れるようにする（データは元から持っているので表示だけの問題だった）。
function Source({ url, label = '出典' }: { url: string | null | undefined; label?: string }) {
  const href = safeHttpUrl(url);
  if (!href) return null;
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer nofollow"
      className="ml-1 whitespace-nowrap text-xs font-medium text-indigo-700 hover:underline"
    >
      {label}↗
    </a>
  );
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="card p-5">
      <h2 className="mb-3 flex items-center gap-2 font-semibold text-slate-900">
        <span className="h-4 w-1 rounded-full bg-gradient-to-b from-indigo-500 to-violet-500" />
        {title}
      </h2>
      {children}
    </section>
  );
}

export function ReportView({ report }: { report: ResearchReport }) {
  const f = report.facts;
  const h = report.hypothesis;
  const own = report.ownContext;
  // 商材が実際に加味されたか（'other' は汎用出力なので加味していない扱い）。
  const ownUsed = hasEffectiveOwnContext(own);

  return (
    <div className="space-y-5">
      {/* 免責（docs/07：常時表示） */}
      <p className="flex gap-2 rounded-xl border border-amber-200/70 bg-amber-50 p-3 text-xs leading-relaxed text-amber-900">
        <span aria-hidden className="shrink-0">
          ⚠️
        </span>
        <span>
          本レポートは公開情報をもとにAIが自動生成したものであり、事実と異なる内容を含む可能性があります。
          特に「想定課題」「想定反論」等の推測部分は実際と一致することを保証しません。ご利用に際しては必ずご自身でご確認ください。
        </span>
      </p>

      {/* 商材を加味した場合はそれを明示（何が反映されたか分かるように） */}
      {ownUsed && own?.useCase && (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl border border-indigo-100 bg-indigo-50/60 px-3 py-2 text-xs text-indigo-800">
          <span aria-hidden>🎯</span>
          <span className="font-semibold">
            商材「{USE_CASE_LABEL[own.useCase] ?? own.useCase}」を加味しています
          </span>
        </div>
      )}

      {f && (
        <>
          {/* 1. 企業サマリー */}
          <Card title="企業サマリー">
            <p className="text-sm leading-relaxed text-slate-700">{f.summary}</p>
            {f.businessModel && (
              <p className="mt-2 text-xs text-slate-700">
                <span className="font-medium text-slate-600">事業モデル:</span>{' '}
                {f.businessModel}
              </p>
            )}
            <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-slate-700">
              {f.basicInfo.founded && <div>設立: {f.basicInfo.founded}</div>}
              {f.basicInfo.employees && <div>従業員: {f.basicInfo.employees}</div>}
              {f.basicInfo.capital && <div>資本金: {f.basicInfo.capital}</div>}
              {f.basicInfo.representative && <div>代表: {f.basicInfo.representative}</div>}
              {f.basicInfo.listed && <div>上場区分: {f.basicInfo.listed}</div>}
              {f.basicInfo.locations.length > 0 && (
                <div className="col-span-2">拠点: {f.basicInfo.locations.join('、')}</div>
              )}
            </dl>
            {f.techStack.length > 0 && (
              <p className="mt-2 text-xs text-slate-700">
                <span className="font-medium text-slate-600">技術・ツール:</span>{' '}
                {f.techStack.join('、')}
              </p>
            )}
          </Card>

          {/* 2. 提供サービス・主要顧客 */}
          <Card title="提供サービス・主要顧客">
            <ul className="list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-slate-700">
              {f.services.map((s, i) => (
                <li key={i}>
                  <span className="font-medium">{s.name}</span>：{s.description}
                  <Source url={s.source} />
                </li>
              ))}
            </ul>
            {f.customers.segments.length > 0 && (
              <p className="mt-2 text-xs text-slate-700">
                主要顧客層: {f.customers.segments.join('、')}
                <Source url={f.customers.source} />
              </p>
            )}
            {f.customers.namedClients.length > 0 && (
              <p className="mt-1 text-xs text-slate-700">
                導入事例: {f.customers.namedClients.join('、')}
              </p>
            )}
          </Card>

          {/* 3. 直近の動き */}
          <Card title="直近の動き（ニュース・リリース）">
            {f.recentNews.length > 0 ? (
              <ul className="space-y-1.5 text-sm text-slate-700">
                {f.recentNews.map((n, i) => (
                  <li key={i}>
                    {n.date && (
                      <span className="mr-1 text-xs text-slate-600">{n.date}</span>
                    )}
                    <span className="font-medium">{n.title}</span>
                    {n.summary && (
                      <span className="text-slate-700">：{n.summary}</span>
                    )}
                    <Source url={n.source} />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-slate-600">目立った直近の動きは取得できませんでした。</p>
            )}
          </Card>

          {/* 4. 採用状況から見た注力領域 */}
          <Card title="採用状況から見た注力領域">
            {f.hiring.openPositions.length > 0 ? (
              <>
                <ul className="list-disc space-y-1 pl-5 text-sm text-slate-700">
                  {f.hiring.openPositions.map((p, i) => (
                    <li key={i}>
                      <span className="font-medium">{p.title}</span>
                      {p.department ? `（${p.department}）` : ''}
                      {p.note && <span className="text-xs text-slate-600">｜{p.note}</span>}
                    </li>
                  ))}
                </ul>
                {safeHttpUrl(f.hiring.source) && (
                  <p className="mt-2 text-xs">
                    <Source url={f.hiring.source} label="求人ページ" />
                  </p>
                )}
              </>
            ) : (
              <p className="text-sm text-slate-600">公開求人は取得できませんでした。</p>
            )}
          </Card>
        </>
      )}

      {/* 5-9. 仮説（有料）。無ければぼかし表示で課金導線 */}
      {h ? (
        <>
          {/* 商談の進め方（最も実行に近い要点。目立つ枠で先頭に置く）。
              グラデを indigo-600 始まりにしているのは、indigo-500 だと
              白文字とのコントラストが 4.47:1 で AA(4.5:1) にわずかに届かないため。 */}
          {h.meetingStrategy && (
            <section className="print-plain rounded-2xl bg-gradient-to-br from-indigo-600 to-violet-700 p-5 text-white shadow-lift">
              <h2 className="mb-3 font-semibold">この商談の進め方</h2>
              <div className="space-y-2.5 text-sm leading-relaxed">
                <p>
                  <span className="font-semibold text-white">伝える核:</span>{' '}
                  {h.meetingStrategy.keyMessage}
                </p>
                <p>
                  <span className="font-semibold text-white">着地ゴール:</span>{' '}
                  {h.meetingStrategy.goal}
                </p>
                <p>
                  <span className="font-semibold text-white">次の一手:</span>{' '}
                  {h.meetingStrategy.nextAction}
                </p>
              </div>
            </section>
          )}

          <Card title="想定課題 仮説">
            <ul className="space-y-3">
              {h.hypotheses.map((x, i) => {
                const c = CONFIDENCE[x.confidence];
                return (
                  <li
                    key={i}
                    className="rounded-xl border border-slate-100 bg-slate-50/50 p-3 text-sm"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${
                          c?.cls ?? 'bg-slate-100 text-slate-600 ring-slate-300'
                        }`}
                      >
                        {c?.label ?? x.confidence}
                      </span>
                      <span className="font-semibold text-slate-900">{x.title}</span>
                    </div>
                    <p className="mt-1.5 leading-relaxed text-slate-700">{x.detail}</p>
                    <p className="mt-1 text-xs text-slate-600">根拠: {x.evidence}</p>
                  </li>
                );
              })}
            </ul>
          </Card>

          <Card title="刺さる切り口">
            <ul className="space-y-3 text-sm">
              {h.angles.map((a, i) => (
                <li
                  key={i}
                  className="rounded-xl border border-slate-100 bg-slate-50/50 p-3"
                >
                  <span className="font-semibold text-slate-900">{a.title}</span>
                  <p className="mt-1 leading-relaxed text-slate-700">「{a.opening}」</p>
                  <p className="mt-1.5 text-xs text-slate-600">狙い: {a.why}</p>
                  <p className="mt-0.5 text-xs text-slate-600">外れる条件: {a.risk}</p>
                </li>
              ))}
            </ul>
          </Card>

          <Card title="ヒアリング質問">
            <ol className="space-y-2 text-sm text-slate-700">
              {h.questions.map((q, i) => (
                <li key={i} className="flex gap-2">
                  <span className="mt-0.5 shrink-0 font-semibold text-indigo-700">
                    {i + 1}.
                  </span>
                  <span>
                    {q.question}
                    {q.category && (
                      <span className="ml-1 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600">
                        {q.category}
                      </span>
                    )}
                  </span>
                </li>
              ))}
            </ol>
          </Card>

          <Card title="想定反論と返し">
            <ul className="space-y-3 text-sm">
              {h.objections.map((o, i) => (
                <li
                  key={i}
                  className="rounded-xl border border-slate-100 bg-slate-50/50 p-3"
                >
                  <p className="font-semibold text-slate-900">「{o.objection}」</p>
                  {o.realMeaning && (
                    <p className="mt-1 text-xs text-slate-600">本音: {o.realMeaning}</p>
                  )}
                  <p className="mt-1.5 leading-relaxed text-slate-700">→ {o.response}</p>
                  {o.avoid && (
                    <p className="mt-1 text-xs font-medium text-rose-700">NG: {o.avoid}</p>
                  )}
                </li>
              ))}
            </ul>
          </Card>

          {/* アプローチ先の部門。Stage2 が生成していたのに画面に無く、
              出力トークンを丸ごと捨てていた（CLAUDE.md 原則1）。推測なので
              caution を必ず併記して、事実と混ざらないようにする。 */}
          {h.orgGuess && h.orgGuess.likelyDepartments.length > 0 && (
            <Card title="アプローチすべき部門（推定）">
              <ul className="flex flex-wrap gap-2">
                {h.orgGuess.likelyDepartments.map((d, i) => (
                  <li
                    key={i}
                    className="rounded-full bg-indigo-50 px-3 py-1 text-sm font-medium text-indigo-800 ring-1 ring-inset ring-indigo-100"
                  >
                    {d}
                  </li>
                ))}
              </ul>
              {h.orgGuess.reasoning && (
                <p className="mt-3 text-xs leading-relaxed text-slate-600">
                  根拠: {h.orgGuess.reasoning}
                </p>
              )}
              {h.orgGuess.caution && (
                <p className="mt-1 text-xs leading-relaxed text-slate-600">
                  注意: {h.orgGuess.caution}
                </p>
              )}
            </Card>
          )}
        </>
      ) : (
        <>
          <LockedSection title="この商談の進め方（核メッセージ・ゴール・次アクション）" />
          <LockedSection title="想定課題 仮説 3つ（根拠付き）" />
          <LockedSection title="刺さる切り口 3案 / ヒアリング質問 12問 / 想定反論 6組" />
        </>
      )}

      {report.sourceUrls.length > 0 && (
        <p className="break-all px-1 text-xs text-slate-600">
          <span className="font-medium text-slate-700">収集元:</span>{' '}
          {report.sourceUrls.slice(0, 8).join(' / ')}
        </p>
      )}
    </div>
  );
}
