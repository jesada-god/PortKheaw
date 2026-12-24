'use client';

import { useEffect, useState } from 'react';
import { z } from 'zod';
import { newsArticleSchema, type NewsArticle } from '@/src/lib/news/types';

const responseSchema = z.object({ news: z.array(newsArticleSchema) });

/** Waits before asking again. Nothing on screen offers a retry, so the hook does it. */
export const NEWS_RETRY_DELAYS_MS = [2_000, 8_000] as const;

const NONE: readonly NewsArticle[] = [];

/**
 * The stored stories of one stock, for the pins. The same shared cache every
 * reader gets. Empty while loading, when there are none and when loading failed:
 * the chart is complete without them.
 */
export function useChartNews(symbol: string, enabled: boolean): readonly NewsArticle[] {
  const [loaded, setLoaded] = useState<{ symbol: string; articles: readonly NewsArticle[] } | null>(null);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async (attempt: number) => {
      let articles: readonly NewsArticle[] | null = null;
      try {
        const response = await fetch(`/api/news/summary/${encodeURIComponent(symbol)}?view=chart`, { signal: controller.signal });
        if (response.ok) articles = responseSchema.parse(await response.json()).news;
      } catch { /* tried again below */ }
      if (controller.signal.aborted) return;
      if (articles) setLoaded({ symbol, articles });
      else if (attempt < NEWS_RETRY_DELAYS_MS.length) timer = setTimeout(() => void load(attempt + 1), NEWS_RETRY_DELAYS_MS[attempt]);
    };
    void load(0);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [enabled, symbol]);
  return loaded?.symbol === symbol ? loaded.articles : NONE;
}
