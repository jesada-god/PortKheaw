'use client';

import { useCallback, useEffect, useState } from 'react';
import { reportDataError } from '@/src/components/ui/DataState';
import type { ValuationView } from '@/src/lib/valuation/types';

type State = { symbol: string; status: 'loading' | 'error'; view: null } | { symbol: string; status: 'ready'; view: ValuationView };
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
        setState({ symbol, status: 'ready', view: body.data });
      })
      .catch((cause) => {
        if (controller.signal.aborted) return;
        reportDataError('valuation', cause);
        setState({ symbol, status: 'error', view: null });
      });
    return () => controller.abort();
  }, [symbol, enabled, attempt]);

  const retry = useCallback(() => {
    setState(loading(symbol));
    setAttempt((value) => value + 1);
  }, [symbol]);

  return { state: state.symbol === symbol ? state : loading(symbol), retry };
}
