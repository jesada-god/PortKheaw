'use client';
import { useCallback, useEffect, useState } from 'react';
import { ChevronDown, ChevronUp, Newspaper, Star } from 'lucide-react';
import { useEntryState } from '@/src/hooks/useEntryState';
import { Skeleton } from '@/src/components/ui/Skeleton';
import { canExpandNews, NEWS_PREVIEW_COUNT } from '@/src/lib/news/feed';
import type { NewsArticle } from '@/src/lib/news/types';
import { useAppVisible } from '@/src/hooks/useAppVisible';
import { useOnlineStatus } from '@/src/hooks/useOnlineStatus';
import { useStore } from '@/src/store/useStore';
import { useEntitlement } from '@/src/components/subscription/EntitlementProvider';
import { NEWS_REFRESH_MS, newsErrorMessage } from './news-policy';
import { NewsBriefCard } from './NewsBriefCard';
import { NewsStoryRow } from './NewsStoryRow';
import { useSymbolBrief, type SymbolBriefSource } from './useSymbolBrief';

const FOCUS_RING = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400';

type ApiError = { code: string; message: string; retryable?: boolean; retryAfterSeconds?: number };
type SymbolNewsResponse = SymbolBriefSource & { symbol: string | null; news: NewsArticle[]; error: ApiError | null };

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

function NewsCardSkeleton() {
  return (
    <div className="space-y-2 rounded-xl border border-slate-800 bg-[#151B28] p-3">
      <Skeleton className="h-4 w-full rounded" />
      <Skeleton className="h-4 w-4/5 rounded" />
      <Skeleton className="h-3 w-2/5 rounded" />
    </div>
  );
}

/**
 * The Stock Detail News tab: the stored stories about one ticker, newest first,
 * five and then the rest.
 *
 * News is collected for the tickers people follow. For any other the tab says
 * there is none yet and offers the page's own Watchlist control, which is what
 * makes the next run collect it.
 */
export function NewsTab({
  symbol,
  watched,
  watchPending = false,
  onToggleWatch,
}: {
  symbol: string;
  watched: boolean;
  watchPending?: boolean;
  onToggleWatch: () => void;
}) {
  /*
   * Both the payload and the failure carry the symbol they belong to, and both
   * are read back through it. A reader who taps from AAPL to MSFT while AAPL's
   * request is still open must not see AAPL's articles or AAPL's error message
   * under the MSFT header, and deriving the answer is what guarantees that —
   * an effect that cleared them would render the wrong pair once first.
   */
  const [payload, setPayload] = useState<{ symbol: string; response: SymbolNewsResponse }>();
  const [loading, setLoading] = useState(false);
  const [failure, setFailure] = useState<{ symbol: string; error: ApiError }>();
  const [expandedFor, setExpandedFor] = useEntryState<string | null>('stock-news-expanded', null);
  const { authenticated } = useEntitlement();
  const saveData = useDataSaver();
  const visible = useAppVisible();
  const isOnline = useOnlineStatus();

  const response = payload?.symbol === symbol ? payload.response : undefined;
  const error = failure?.symbol === symbol ? failure.error : undefined;
  const expanded = expandedFor === symbol;

  const fetchNews = useCallback(async () => {
    if (!visible || !isOnline) return;
    setLoading(true);
    try {
      const result = await fetch(`/api/news/summary/${encodeURIComponent(symbol)}`);
      const body = await result.json() as SymbolNewsResponse;
      if (body.error) {
        setFailure({ symbol, error: body.error });
      } else {
        setPayload({ symbol, response: body });
        setFailure(undefined);
      }
    } catch {
      setFailure({
        symbol,
        error: { code: 'NEWS_PROVIDER_UPSTREAM_FAILURE', message: 'News unavailable', retryable: true },
      });
    } finally {
      setLoading(false);
    }
  }, [symbol, visible, isOnline]);

  // Deferred rather than called in the effect body: the fetch sets `loading`
  // before it awaits, and doing that synchronously inside an effect is the
  // cascading-render pattern the lint rule rejects.
  useEffect(() => { queueMicrotask(() => void fetchNews()); }, [fetchNews]);
  useEffect(() => {
    if (!visible || !isOnline) return;
    const timer = window.setInterval(() => void fetchNews(), NEWS_REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [visible, isOnline, fetchNews]);

  const { brief, writing } = useSymbolBrief(symbol, response, authenticated);

  const articles = response?.news ?? [];
  const shown = expanded ? articles : articles.slice(0, NEWS_PREVIEW_COUNT);

  if (loading && !response) {
    return (
      <div className="space-y-4" role="status" aria-label="กำลังโหลดข่าว" aria-busy="true">
        <div className="space-y-3">{[1, 2, 3].map((index) => <NewsCardSkeleton key={index} />)}</div>
      </div>
    );
  }

  if (!articles.length) {
    if (error) {
      return (
        <div className="rounded-xl border border-slate-800 bg-slate-900/30 p-6 text-center">
          <Newspaper aria-hidden="true" className="mx-auto mb-2 text-slate-500" />
          <p className="text-sm text-slate-300">{newsErrorMessage(error.code)}</p>
          <button
            type="button"
            onClick={() => void fetchNews()}
            className={`mt-3 min-h-11 rounded-lg border border-slate-700 px-3 py-2 text-xs text-white ${FOCUS_RING}`}
          >
            ลองใหม่
          </button>
        </div>
      );
    }
    return (
      <div className="rounded-xl border border-slate-800 p-6 text-center" data-testid="news-symbol-empty">
        <p className="text-sm text-slate-300">ยังไม่มีข่าวของหุ้นนี้</p>
        <button
          type="button"
          disabled={watchPending}
          aria-pressed={watched}
          onClick={onToggleWatch}
          className={`mt-3 inline-flex min-h-11 items-center gap-2 rounded-lg border border-slate-700 px-4 py-2 text-sm text-white disabled:opacity-50 ${FOCUS_RING}`}
        >
          <Star aria-hidden="true" size={16} fill={watched ? 'currentColor' : 'none'} />
          {watched ? 'อยู่ในรายการติดตามแล้ว' : 'เพิ่มในรายการติดตาม'}
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <NewsBriefCard symbol={symbol} brief={brief} writing={writing} />
      <div className="space-y-3">
        <h3 className="text-sm font-semibold text-slate-300">ข่าวล่าสุด</h3>
        {shown.map((article, index) => (
          <NewsStoryRow key={article.id} article={article} saveData={saveData} priority={index === 0} variant="card" />
        ))}
      </div>

      {canExpandNews(articles.length) && (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpandedFor(expanded ? null : symbol)}
          className={`flex min-h-11 w-full items-center justify-center gap-1 rounded-xl border border-slate-700 bg-slate-800/50 px-4 py-2 text-sm text-white ${FOCUS_RING}`}
        >
          {expanded
            ? <>แสดงน้อยลง <ChevronUp aria-hidden="true" size={16} /></>
            : <>ดูเพิ่มเติม <ChevronDown aria-hidden="true" size={16} /></>}
        </button>
      )}
    </div>
  );
}
