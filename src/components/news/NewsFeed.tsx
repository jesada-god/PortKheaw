'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Newspaper } from 'lucide-react';
import { useEntryState } from '@/src/hooks/useEntryState';
import { Skeleton } from '@/src/components/ui/Skeleton';
import {
  NEWS_MAX_COUNT,
  canExpandNews,
  selectLatestNews,
  visibleNewsCount,
} from '@/src/lib/news/feed';
import {
  canExpandScopedNews,
  NEWS_SCOPE_LABEL_TH,
  NEWS_SCOPES,
  selectScopedNews,
  visibleScopedCount,
  type NewsScope,
} from '@/src/lib/news/scope';
import type { NewsArticle, NewsOverview, NewsPage } from '@/src/lib/news/types';
import { NEWS_REFRESH_MS, newsErrorMessage, newsViewState } from './news-policy';
import { NewsOverviewCard } from './NewsOverviewCard';
import { NewsStoryRow } from './NewsStoryRow';
import { useStore } from '@/src/store/useStore';
import { useAppVisible } from '@/src/hooks/useAppVisible';
import { useOnlineStatus } from '@/src/hooks/useOnlineStatus';
import { formatBangkokDateTime } from '@/src/lib/presentation/datetime';
import {
  HOME_NEWS_LIST_MAX_AGE_HOURS,
  HOME_NEWS_MAX_COUNT,
  HOME_NEWS_PREVIEW_COUNT,
  MARKET_NEWS_MAX_AGE_HOURS,
  withinNewsWindow,
} from '@/src/lib/news/window';

type ApiError = { code: string; message: string; retryable?: boolean; retryAfterSeconds?: number };
type ApiResponse = { data: NewsPage | null; error: ApiError | null; meta: { timestamp: string; asOf: string | null; status: 'live' | 'cached' | 'stale' | 'unavailable' } };
const pending = new Map<string, Promise<ApiResponse>>(); const pages = new Map<string, { value: ApiResponse; savedAt: number }>();
const CACHE_MS = 5 * 60_000;
/** Ten stories for each of the three tabs that divide this feed. */
const SCOPED_FEED_LIMIT = NEWS_MAX_COUNT * 3;
const EMPTY_TOPICS: string[] = [];
const EMPTY_ARTICLES: NewsArticle[] = [];
function load(url: string, force = false) {
  const cached = pages.get(url); if (!force && cached && Date.now() - cached.savedAt < CACHE_MS) return Promise.resolve(cached.value);
  const existing = pending.get(url); if (existing) return existing;
  const request = fetch(url).then(async (response) => (await response.json()) as ApiResponse).then((value) => { if (value.data) pages.set(url, { value, savedAt: Date.now() }); return value; }).catch((error) => { if (cached) return cached.value; throw error; }).finally(() => pending.delete(url)); pending.set(url, request); return request;
}
function useDataSaver() {
  const requested = useStore((state) => state.dataSaver);
  const [networkPreference, setNetworkPreference] = useState(false);
  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) {
        setNetworkPreference(Boolean(
          (navigator as Navigator & { connection?: { saveData?: boolean } })
            .connection?.saveData,
        ));
      }
    });
    return () => { active = false; };
  }, []);
  return requested || networkPreference;
}

function NewsCardSkeleton({ home = false }: { home?: boolean }) {
  return (
    <div className={home ? 'home-card space-y-2 p-4' : 'space-y-2 rounded-xl border border-slate-800 bg-[#151B28] p-3'}>
      <Skeleton className="h-4 w-full rounded" />
      <Skeleton className="h-4 w-4/5 rounded" />
      <Skeleton className="h-3 w-2/5 rounded" />
    </div>
  );
}

/**
 * One news feed for every surface: the symbol tab on Stock Detail and the market
 * feed on the dashboard render the same cards with the same 5 → 10 behaviour.
 *
 * A single request delivers the whole feed, so "ดูเพิ่มเติม"/"แสดงน้อยลง" only changes how many of
 * the already-loaded articles are shown — expanding never touches the network.
 */
export function NewsFeed({
  symbol,
  portfolioSymbols = EMPTY_TOPICS,
  watchlistSymbols = EMPTY_TOPICS,
  industryNames = EMPTY_TOPICS,
  marketWide = false,
  withScopeFilter = false,
  defaultScope = 'all',
  home = false,
}: {
  symbol?: string;
  portfolioSymbols?: string[];
  watchlistSymbols?: string[];
  industryNames?: string[];
  marketWide?: boolean;
  /**
   * Which tab opens first, when the tabs are shown at all.
   *
   * `'all'` everywhere it is not passed, so every existing surface is
   * unchanged. The overview passes `'portfolio'`: a reader who owns something
   * opens the app asking about what they own, and making them tap once to get
   * there on every visit is a tap the product can spend for them.
   *
   * A reader with nothing in their portfolio lands on an empty tab, and that is
   * the intended behaviour rather than an oversight — the tabs stay drawn in
   * the empty state precisely so they are the way back out of one, and a
   * default that silently moved would leave two readers looking at differently
   * scoped feeds with the same tab lit.
   */
  defaultScope?: NewsScope;
  /**
   * Show the ทั้งหมด / พอร์ต / Watchlist / ตลาด tabs over this feed.
   *
   * Off everywhere by default, so the symbol tab on Stock Detail and the
   * market feed both render exactly as they did. When it is on, the feed is
   * the PERSONALIZED one — the same request `portfolioSymbols` and
   * `watchlistSymbols` already produce — because those are the parameters that
   * make the tagger attach the reader's own symbols to an article. Filtering a
   * market-wide payload instead would leave the พอร์ต and Watchlist tabs
   * permanently empty, since market-wide stories carry no symbols by design.
   */
  withScopeFilter?: boolean;
  /**
   * The Home block: stories from the last two weeks, holdings first, in flat
   * rows instead of bordered cards. Off everywhere else.
   */
  home?: boolean;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  // Articles and the expansion carry the feed they belong to, so switching symbol
  // can never show the previous symbol's news or keep its "expanded" state — both
  // fall back by derivation instead of an effect that would re-render twice.
  const personalizedKey = [
    portfolioSymbols.join(','),
    watchlistSymbols.join(','),
    industryNames.join(','),
  ].join('|');
  const feedKey = symbol ?? (marketWide ? 'market-wide' : (personalizedKey || 'market'));
  const [feed, setFeed] = useState<{ key: string; articles: NewsArticle[]; loadedAt?: number; overview?: NewsOverview | null }>({ key: '', articles: [] });
  const [expandedFor, setExpandedFor] = useEntryState<string | null>('news-expanded', null);
  /*
   * The selected tab, carried with the feed it belongs to for the same reason
   * the expansion is: switching feed must not leave the previous feed's tab
   * selected over a list that no longer has anything in it.
   */
  const [scopeFor, setScopeFor] = useEntryState<{ key: string; scope: NewsScope }>('news-scope', { key: '', scope: defaultScope });
  /*
    Memoised because the fallback is a fresh `[]` on every render, which would
    make the scoped-selection memo below recompute the filter and the
    de-duplication on every keystroke of unrelated state.
  */
  /*
    The age cut is taken against the time the feed arrived, not the render
    clock, so a re-render can never change which stories are listed.
  */
  const items = useMemo(() => {
    if (feed.key !== feedKey) return EMPTY_ARTICLES;
    return home && feed.loadedAt
      ? withinNewsWindow(feed.articles, new Date(feed.loadedAt), HOME_NEWS_LIST_MAX_AGE_HOURS)
      : feed.articles;
  }, [feed, feedKey, home]);
  const hasFreshNews = useMemo(
    () => !home || !feed.loadedAt || withinNewsWindow(items, new Date(feed.loadedAt)).length > 0,
    [home, items, feed.loadedAt],
  );
  const expanded = expandedFor === feedKey;
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<ApiError>();
  const [timestamp, setTimestamp] = useState<string>();
  /*
    THE SAME COUNTDOWN SHAPE AS `OptionsLevelsPanel`, AND IT IS SAFE HERE ONLY
    BECAUSE OF A PAIRING.

    `cooldown` below is `ceil((retryAt - now) / 1000)`, and both start at 0, so
    a render with `retryAt` set and `now` still 0 would print the Unix epoch in
    seconds — which is exactly what that panel shipped. It cannot happen here
    because every `setRetryAt` in this file is immediately preceded by
    `setNow(currentTime)` from the same `Date.now()`, in the same handler and
    therefore the same batch. There are two such places and they both do it.

    Keep them together. Splitting the pair, or setting `retryAt` from anywhere
    that does not also set `now`, reintroduces the defect silently — the number
    is well-formed, the button is disabled either way, and nothing fails.
  */
  const [retryAt, setRetryAt] = useState(0);
  const [now, setNow] = useState(0);
  const saveData = useDataSaver();
  // Visibility, not focus: a reader who clicks another window while the tab stays
  // on screen must not have the feed silently stop loading.
  const visible = useAppVisible();
  const isOnline = useOnlineStatus();

  useEffect(() => { const node = root.current; if (!node || typeof IntersectionObserver === 'undefined') { queueMicrotask(() => setReady(true)); return; } const observer = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) { setReady(true); observer.disconnect(); } }, { rootMargin: '200px' }); observer.observe(node); return () => observer.disconnect(); }, []);

  const fetchPage = useCallback(async (force = false) => {
    if (!visible || !isOnline || Date.now() < retryAt) return;
    setLoading(true);
    const params = new URLSearchParams();
    if (symbol) params.set('symbol', symbol);
    else if (marketWide) params.set('scope', 'market-wide');
    else {
      if (portfolioSymbols.length) params.set('portfolio', portfolioSymbols.join(','));
      if (watchlistSymbols.length) params.set('watchlist', watchlistSymbols.join(','));
      if (industryNames.length) params.set('industries', industryNames.join(','));
    }
    try {
      const result = await load(`/api/news?${params}`, force);
      if (result.error || !result.data) {
        const nextError = result.error ?? { code: 'NEWS_PROVIDER_UPSTREAM_FAILURE', message: 'News unavailable', retryable: true };
        setError(nextError);
        if (nextError.retryable) { const currentTime = Date.now(); setNow(currentTime); setRetryAt(currentTime + (nextError.retryAfterSeconds ?? 30) * 1000); }
      } else {
        // Newest first, one card per story, at most NEWS_MAX_COUNT — re-applied
        // here so a cached or partially ordered payload cannot reach the reader
        // out of order.
        setFeed({
          key: feedKey,
          articles: selectLatestNews(result.data.articles, withScopeFilter ? SCOPED_FEED_LIMIT : NEWS_MAX_COUNT),
          loadedAt: Date.now(),
          overview: result.data.overview,
        });
        setTimestamp(result.meta.asOf ?? result.meta.timestamp);
        setError(undefined);
      }
    } catch {
      const currentTime = Date.now(); setNow(currentTime);
      setError({ code: 'NEWS_PROVIDER_UPSTREAM_FAILURE', message: 'News unavailable', retryable: true });
      setRetryAt(currentTime + 30_000);
    } finally { setLoading(false); }
  }, [
    visible,
    isOnline,
    retryAt,
    symbol,
    feedKey,
    portfolioSymbols,
    watchlistSymbols,
    industryNames,
    marketWide,
    withScopeFilter,
  ]);

  useEffect(() => { if (ready && visible && isOnline) queueMicrotask(() => void fetchPage()); }, [ready, visible, isOnline, fetchPage]);
  useEffect(() => {
    if (!ready || !visible || !isOnline) return;
    const timer = window.setInterval(() => void fetchPage(true), NEWS_REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [ready, visible, isOnline, fetchPage]);
  useEffect(() => { if (!retryAt || !visible) return; const timer = window.setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, [visible, retryAt]);

  const cooldown = Math.max(0, Math.ceil((retryAt - now) / 1000));
  const state = newsViewState(items.length, loading || !ready, error?.code);
  const scope = scopeFor.key === feedKey ? scopeFor.scope : defaultScope;
  const scopeContext = useMemo(
    () => ({ portfolioSymbols, watchlistSymbols }),
    [portfolioSymbols, watchlistSymbols],
  );
  /*
   * The scoped list, or the plain one. `selectScopedNews` re-runs the feed's
   * own de-duplication after filtering, so a story republished by a second
   * outlet cannot take two of the eight rows a tab has.
   */
  const scopedItems = useMemo(
    () => (withScopeFilter
      ? selectScopedNews(items, scope, scopeContext, items.length)
      : items),
    [withScopeFilter, items, scope, scopeContext],
  );
  /*
    On Home, stories about the reader's holdings move to the top first, so they
    are among the five shown.
  */
  const pool = withScopeFilter ? scopedItems : items;
  const ordered = home
    ? [...pool].sort((left, right) =>
      Number(right.symbols.some((symbol) => portfolioSymbols.includes(symbol)))
      - Number(left.symbols.some((symbol) => portfolioSymbols.includes(symbol))))
    : pool;
  const shownCount = home
    ? Math.min(ordered.length, expanded ? HOME_NEWS_MAX_COUNT : HOME_NEWS_PREVIEW_COUNT)
    : withScopeFilter
      ? visibleScopedCount(ordered.length, expanded)
      : visibleNewsCount(ordered.length, expanded);
  const listedItems = ordered.slice(0, shownCount);
  const canExpand = home
    ? Math.min(ordered.length, HOME_NEWS_MAX_COUNT) > HOME_NEWS_PREVIEW_COUNT
    : withScopeFilter
      ? canExpandScopedNews(ordered.length)
      : canExpandNews(ordered.length);

  let content: React.ReactNode;
  if (state === 'loading') {
    // role="status": a bare <div> is role="generic", which prohibits both
    // aria-label and aria-busy, so axe rejected them and AT read nothing.
    content = <div className="space-y-3" role="status" aria-label="กำลังโหลดข่าว" aria-busy="true">{[1, 2, 3].map((index) => <NewsCardSkeleton key={index} home={home} />)}</div>;
  } else if (state !== 'ready' && state !== 'empty') {
    content = (
      <div className={home ? 'home-card p-6 text-center' : 'rounded-xl border border-slate-800 bg-slate-900/30 p-6 text-center'}>
        <Newspaper className={home ? 'mx-auto mb-2 text-[var(--text-muted)]' : 'mx-auto mb-2 text-slate-500'} />
        <p className={home ? 'text-[length:var(--text-body)] leading-[var(--leading-thai)] text-[var(--text-secondary)]' : 'text-sm text-slate-300'}>{newsErrorMessage(error?.code ?? '')}</p>
        <button type="button" disabled={cooldown > 0} onClick={() => void fetchPage(true)} className={home ? 'mt-3 min-h-11 rounded-full bg-[var(--surface-hover)] px-4 text-[length:var(--text-caption)] font-semibold text-[var(--text)] disabled:opacity-50' : 'mt-3 min-h-11 rounded-lg border border-slate-700 px-3 py-2 text-xs text-white disabled:opacity-50'}>{cooldown ? `ลองใหม่ใน ${cooldown} วินาที` : 'ลองใหม่'}</button>
      </div>
    );
  } else if (state === 'empty' && home) {
    content = (
      <p className="home-card p-4 text-center text-[length:var(--text-body)] leading-[var(--leading-thai)] text-[var(--text-secondary)]" data-testid="news-home-empty">
        ยังไม่มีข่าว
      </p>
    );
  } else if (state === 'empty') {
    content = <div className="rounded-xl border border-slate-800 p-6 text-center text-sm text-slate-400">
      {marketWide ? 'ยังไม่มีข่าวที่ผ่านเกณฑ์ผลกระทบต่อตลาดโดยรวม' : 'ยังไม่มีข่าวในขณะนี้'}
    </div>;
  } else if (withScopeFilter && scopedItems.length === 0) {
    /*
      The feed loaded and this TAB is empty — a different fact from "there is no
      news", and it says so. Without this the reader would see the market-wide
      empty copy under a Watchlist tab and conclude the whole feed had failed.
    */
    content = (
      <div
        className={home
          ? 'home-card p-4 text-center text-[length:var(--text-body)] leading-[var(--leading-thai)] text-[var(--text-secondary)]'
          : 'rounded-xl border border-slate-800 p-6 text-center text-sm text-slate-400'}
        data-testid="news-scope-empty"
      >
        {`ยังไม่มีข่าวในหมวด${NEWS_SCOPE_LABEL_TH[scope]}`}
      </div>
    );
  } else if (home) {
    content = listedItems.length === 0 ? null : (
      <div className="home-card px-4 py-1" data-testid="news-home-list">
        {!hasFreshNews && (
          <p className="home-caption pt-3" data-testid="news-home-no-fresh">
            {`ยังไม่มีข่าวใหม่ใน ${MARKET_NEWS_MAX_AGE_HOURS} ชั่วโมง · ข่าวล่าสุดที่มี`}
          </p>
        )}
        <ul className="divide-y divide-[var(--hairline)]">
          {listedItems.map((article, index) => (
            <li key={article.id}>
              <NewsStoryRow article={article} saveData={saveData} priority={index === 0} variant="home" />
            </li>
          ))}
        </ul>
        {canExpand && (
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpandedFor(expanded ? null : feedKey)}
            className="flex min-h-11 w-full items-center justify-center gap-1 border-t border-[var(--hairline)] text-[length:var(--text-caption)] font-semibold text-[var(--text-secondary)]"
          >
            {expanded ? <>แสดงน้อยลง <ChevronUp size={16} /></> : <>ดูเพิ่มเติม <ChevronDown size={16} /></>}
          </button>
        )}
      </div>
    );
  } else {
    content = (
      <div className="space-y-3">
        {timestamp && <p className="text-right text-[10px] text-slate-500">อัปเดต {formatBangkokDateTime(timestamp)}</p>}
        {listedItems.map((article, index) => (
          <NewsStoryRow key={article.id} article={article} saveData={saveData} priority={index === 0} variant="card" showTags />
        ))}
        {canExpand && (
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpandedFor(expanded ? null : feedKey)}
            className="flex min-h-11 w-full items-center justify-center gap-1 rounded-xl border border-slate-700 bg-slate-800/50 px-4 py-2 text-sm text-white"
          >
            {expanded ? <>แสดงน้อยลง <ChevronUp size={16} /></> : <>ดูเพิ่มเติม <ChevronDown size={16} /></>}
          </button>
        )}
      </div>
    );
  }
  /*
   * THE TABS, ABOVE EVERYTHING THE FEED DRAWS.
   *
   * Rendered whenever the filter is on and the feed is not in an error or
   * loading state — including when the SELECTED tab is empty, because the tabs
   * are how a reader gets back out of an empty tab. Hiding them there would
   * trap somebody on a Watchlist filter with no visible way to return to
   * ทั้งหมด.
   *
   * `aria-pressed` rather than a tablist: these filter one list in place, they
   * do not switch between panels, and announcing them as tabs would promise a
   * reader a panel change that never happens.
   */
  const tabs = withScopeFilter && (state === 'ready' || state === 'empty')
    ? (
      <div className={home ? 'flex flex-wrap gap-1' : 'flex flex-wrap gap-2'} role="group" aria-label="กรองข่าว" data-testid="news-scope-filter">
        {NEWS_SCOPES.map((option) => {
          const active = option === scope;
          return (
            <button
              key={option}
              type="button"
              aria-pressed={active}
              onClick={() => setScopeFor({ key: feedKey, scope: option })}
              data-testid={`news-scope-${option}`}
              className={home
                ? [
                  'min-h-11 rounded-full px-4 text-[length:var(--text-caption)] font-semibold',
                  active
                    ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]',
                ].join(' ')
                : [
                  'min-h-9 rounded-full border px-3 py-1.5 text-xs transition-colors',
                  active
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] font-semibold text-[var(--accent)]'
                    : 'border-slate-700 text-slate-300 hover:border-slate-600',
                ].join(' ')}
            >
              {NEWS_SCOPE_LABEL_TH[option]}
            </button>
          );
        })}
      </div>
    )
    : null;

  const overview = home && feed.key === feedKey && state === 'ready' ? feed.overview : null;

  return (
    <div ref={root} className={tabs || overview ? (home ? 'space-y-3' : 'space-y-4') : undefined}>
      {overview && <NewsOverviewCard overview={overview} />}
      {tabs}
      {content}
    </div>
  );
}
