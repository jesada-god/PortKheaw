'use client';

import { useCallback, useEffect, useState } from 'react';
import { reportDataError } from '@/src/components/ui/DataState';
import type { ValuationView } from '@/src/lib/valuation/types';

type State = { symbol: string; status: 'loading' | 'error'; view: null } | { symbol: string; status: 'ready'; view: ValuationView; seenAt: number };
/** Never sooner than this, however late the value already is. */
const SOONEST_LOOK_MS = 60_000;
const LATEST_LOOK_MS = 6 * 60 * 60_000;
const loading = (symbol: string): State => ({ symbol, status: 'loading', view: null });

export function useValuation(symbol: string, enabled: boolean) {
  const [state, setState] = useState<State>(() => loading(symbol));
  const [attempt, setAttempt] = useState(0);
  // During render, so one company's value never paints under another's name.
  if (state.symbol !== symbol) setState(loading(symbol));

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    void fetch(`/api/analytics/valuation/${encodeURIComponent(symbol)}`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(`valuation responded ${response.status}`);
        const body = await response.json() as { data?: ValuationView };
        if (!body.data) throw new Error('valuation response has no data');
        setState({ symbol, status: 'ready', view: body.data, seenAt: Date.now() });
      })
      .catch((cause) => {
        if (controller.signal.aborted) return;
        reportDataError('valuation', cause);
        // A second look that fails leaves what the reader already has.
        setState((current) => current.symbol === symbol && current.status === 'ready' ? current : { symbol, status: 'error', view: null });
      });
    return () => controller.abort();
  }, [symbol, enabled, attempt]);

  /* The value turns up by itself on a page left open: one more look when it is due. */
  const dueAt = state.symbol === symbol && state.status === 'ready' ? state.view.wait?.readyAt ?? null : null;
  const seenAt = state.status === 'ready' ? state.seenAt : 0;
  useEffect(() => {
    if (!enabled || dueAt === null) return;
    const delay = Math.max(SOONEST_LOOK_MS, Date.parse(dueAt) - seenAt);
    if (delay > LATEST_LOOK_MS) return;
    const timer = window.setTimeout(() => setAttempt((value) => value + 1), delay);
    return () => window.clearTimeout(timer);
  }, [dueAt, enabled, seenAt]);

  const retry = useCallback(() => {
    setState(loading(symbol));
    setAttempt((value) => value + 1);
  }, [symbol]);

  return { state: state.symbol === symbol ? state : loading(symbol), retry };
}
