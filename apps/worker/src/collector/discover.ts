import type { CollectedPage } from '@premeet/shared';
import { AppError } from '../lib/errors.js';
import {
  fetchRaw,
  htmlToText,
  extractTitle,
  extractLinks,
  DEFAULT_PAGE_CHARS,
  DEFAULT_MAX_HTML_CHARS,
} from './fetch-page.js';
import { parseRobots, isAllowed, type RobotsRules } from './robots.js';

// 取得ページ数の既定上限（docs/02）。実運用では config で上書きする。
export const DEFAULT_MAX_PAGES = 10;
// 同一ドメインへのリクエストは1秒に1回まで（docs/02, docs/07）
const MIN_INTERVAL_MS = 1_000;
// 収集フェーズ全体の既定の打ち切り時間。実運用では config で上書きする。
const DEFAULT_COLLECT_BUDGET_MS = 45_000;
// トップページのリンクから拾う候補の上限。取得失敗・空ページは maxPages を
// 消費しないため、上限が無いと「候補を全部舐めるまで 1req/1s」で走り続ける。
const MAX_LINK_CANDIDATES = 16;

// 収集の原価・時間パラメータ（呼び出し側＝config から渡す）
export interface CollectOptions {
  maxPages: number;
  maxPageChars: number;
  maxHtmlChars?: number;
  budgetMs?: number;
}

export interface CollectResult {
  pages: CollectedPage[];
  sourceUrls: string[];
  // 検索クエリの当たりに使う（<title> or ドメイン）
  siteTitle: string | null;
}

// 入力URLの正規化：https 補完・末尾スラッシュ除去（docs/02 Step1）
export function normalizeUrl(input: string): URL {
  let s = input.trim();
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    throw new AppError('INVALID_INPUT', 'URL形式が不正です');
  }
  if (u.pathname !== '/' && u.pathname.endsWith('/')) {
    u.pathname = u.pathname.replace(/\/+$/, '');
  }
  return u;
}

// パスから収集種別を推定する（パスを単語に割って、各単語の前方一致で判定）。
// 求人逆算・事例は差別化の本体なので取りこぼしを減らす（docs/README, docs/08）。
//
// 単語単位で見るのが要点。パス全体への部分一致にすると誤爆が大量に出て、
// 1req/1s の収集が何十秒も伸びる（実測: 1社で候補93件＝93秒）。実際に出た誤爆:
//   /invoice/ → `voice` に一致して「導入事例」
//   /sustainability/environment/ → `ir` に一致して「ニュース」
// 逆にセグメント全体の前方一致まで絞ると /personal-business/ のような
// 正当なページを落とすので、`-` `_` で割った単語で見る。
function kindForPath(pathname: string): CollectedPage['kind'] | null {
  const words = pathname.toLowerCase().split(/[/\-_.]+/).filter(Boolean);
  if (words.length === 0) return null;
  const has = (re: RegExp) => words.some((w) => re.test(w));

  // 採用は最優先で拾う（求人からの課題逆算が価値の中核）
  if (has(/^(recruit|career|job|saiyo|saiyou|hiring|employ)/)) return 'recruit';
  // 導入事例・実績（顧客の事実源）
  if (has(/^(case|jirei|works|customer|client|example|showcase|voice)/)) return 'case';
  if (has(/^(company|about|corporate|profile|kaisya|gaiyo|outline)/)) return 'about';
  if (has(/^(service|product|solution|business)/)) return 'service';
  // `ir` は2文字で誤爆しやすいので単語として完全一致のときだけ（irodori 等を拾わない）
  if (has(/^(news|press|topics|release|information)/) || words.includes('ir'))
    return 'news';
  return null;
}

// よく使われる会社概要・採用・事例等のパスを直接プローブする候補
const PROBE_PATHS = [
  '/company',
  '/about',
  '/corporate',
  '/company/profile',
  '/service',
  '/services',
  '/products',
  '/recruit',
  '/recruit/',
  '/careers',
  '/saiyo',
  '/case',
  '/cases',
  '/works',
  '/jirei',
  '/case-study',
  '/customers',
  '/news',
];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// 同一ドメインを 1req/1s で丁寧に巡回する Collector。
// トップページは必須（取得不可なら中断）。他は取得できたものだけ使う。
export async function collectSite(
  start: URL,
  opts: CollectOptions = { maxPages: DEFAULT_MAX_PAGES, maxPageChars: DEFAULT_PAGE_CHARS },
): Promise<CollectResult> {
  const origin = start.origin;
  const maxHtmlChars = opts.maxHtmlChars ?? DEFAULT_MAX_HTML_CHARS;
  const startedAt = Date.now();
  const budgetMs = opts.budgetMs ?? DEFAULT_COLLECT_BUDGET_MS;

  // robots.txt を先に取得（取得できなければ制限なしとして扱う）
  let robots: RobotsRules = { disallow: [] };
  try {
    const r = await fetchRaw(`${origin}/robots.txt`, 5_000, maxHtmlChars);
    if (r.status >= 200 && r.status < 300) robots = parseRobots(r.html);
  } catch {
    // robots.txt が無い/取れないのは通常運転
  }

  // トップページのパスが robots で禁止されていたら中断（クレジット消費なし）
  if (!isAllowed(robots, start.pathname || '/')) {
    throw new AppError('ROBOTS_BLOCKED', start.pathname);
  }

  const pages: CollectedPage[] = [];
  const visited = new Set<string>();
  let lastRequestAt = 0;

  // レート制限を守って1ページ取得するヘルパー
  async function fetchPolite(target: URL): Promise<string | null> {
    const wait = MIN_INTERVAL_MS - (Date.now() - lastRequestAt);
    if (wait > 0) await sleep(wait);
    lastRequestAt = Date.now();
    try {
      const res = await fetchRaw(target.toString(), 10_000, maxHtmlChars);
      if (res.status < 200 || res.status >= 300) return null;
      return res.html;
    } catch {
      return null;
    }
  }

  // 1) トップページ（必須）
  const topHtml = await fetchPolite(start);
  if (topHtml === null) {
    throw new AppError('FETCH_FAILED', start.toString());
  }
  visited.add(start.toString());
  pages.push({ url: start.toString(), text: htmlToText(topHtml, opts.maxPageChars), kind: 'top' });
  const siteTitle = extractTitle(topHtml);

  // 2) 収集候補を集める：トップのリンク（種別が判るもの）＋固定プローブ
  const candidates: URL[] = [];
  const seenCandidate = new Set<string>([start.toString()]);

  const pushCandidate = (u: URL) => {
    u.hash = '';
    const key = u.toString();
    if (seenCandidate.has(key)) return;
    if (u.host !== start.host) return;
    seenCandidate.add(key);
    candidates.push(u);
  };

  // リンク由来は件数を絞る。固定プローブは常に試したいので、
  // 絞ったリンク候補の後ろに必ず積む（リンクだけで枠を食い潰させない）
  let linkCandidates = 0;
  for (const link of extractLinks(topHtml, start.toString())) {
    if (linkCandidates >= MAX_LINK_CANDIDATES) break;
    try {
      const u = new URL(link);
      if (!kindForPath(u.pathname)) continue;
      pushCandidate(u);
      linkCandidates += 1;
    } catch {
      /* skip */
    }
  }
  for (const path of PROBE_PATHS) {
    pushCandidate(new URL(path, origin));
  }

  // 3) 上限まで取得する（トップを含めて opts.maxPages）
  for (const target of candidates) {
    if (pages.length >= opts.maxPages) break;
    // 404 続きでも 1req/1s で候補を舐め続けないよう、時間でも打ち切る。
    // ここで止めても集まった分で生成は続行できる（トップは必ず入っている）
    if (Date.now() - startedAt >= budgetMs) break;
    if (visited.has(target.toString())) continue;
    if (!isAllowed(robots, target.pathname)) continue; // robots 禁止はスキップ
    visited.add(target.toString());

    const html = await fetchPolite(target);
    if (html === null) continue;
    const text = htmlToText(html, opts.maxPageChars);
    if (text.length < 40) continue; // 中身がほぼ無いページは捨てる
    pages.push({
      url: target.toString(),
      text,
      kind: kindForPath(target.pathname) ?? 'other',
    });
  }

  return {
    pages,
    sourceUrls: pages.map((p) => p.url),
    siteTitle,
  };
}
