'use client';

import { useCallback, useEffect, useState } from 'react';
import { z } from 'zod';
import { newsArticleSchema, type NewsArticle } from '@/src/lib/news/types';

const responseSchema = z.object({ news: z.array(newsArticleSchema) });

export interface ChartNews { status: 'loading' | 'ready' | 'error'; articles: readonly NewsArticle[]; retry(): void }

const NONE: readonly NewsArticle[] = [];

/** The stored stories of one stock, for the pins. The same shared cache every reader gets. */
export function useChartNews(symbol: string, enabled: boolean): ChartNews {
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<{ key: string; articles: readonly NewsArticle[] | null } | null>(null);
  const key = `${symbol}:${attempt}`;
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    void (async () => {
      let articles: readonly NewsArticle[] | null = null;
      try {
        const response = await fetch(`/api/news/summary/${encodeURIComponent(symbol)}?view=chart`, { signal: controller.signal });
        if (response.ok) articles = responseSchema.parse(await response.json()).news;
      } catch { /* reported as an error below */ }
      if (!controller.signal.aborted) setLoaded({ key, articles });
    })();
    return () => controller.abort();
  }, [enabled, key, symbol]);
  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  const current = loaded?.key === key ? loaded : null;
  return { status: !current ? 'loading' : current.articles ? 'ready' : 'error', articles: current?.articles ?? NONE, retry };
}
