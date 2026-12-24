'use client';

import { useCallback, useEffect, useState } from 'react';
import { reportDataError } from '@/src/components/ui/DataState';
import type { FinancialsResult } from '@/src/lib/financials/types';

type State =
  | { symbol: string; status: 'loading' | 'error' | 'signed-out'; result: null }
  | { symbol: string; status: 'ready'; result: FinancialsResult };

const loading = (symbol: string): State => ({ symbol, status: 'loading', result: null });

export function useCompanyFinancials(symbol: string, enabled: boolean) {
  const [state, setState] = useState<State>(() => loading(symbol));
  const [attempt, setAttempt] = useState(0);
  // During render, so one company's accounts never paint under another's name.
  if (state.symbol !== symbol) setState(loading(symbol));

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    void fetch(`/api/analytics/financials/${encodeURIComponent(symbol)}`, { signal: controller.signal })
      .then(async (response) => {
        // The stock page is public; the accounts behind this tab are not.
        if (response.status === 401) return setState({ symbol, status: 'signed-out', result: null });
        if (!response.ok) throw new Error(`financials responded ${response.status}`);
        const body = await response.json() as { data?: FinancialsResult };
        if (!body.data) throw new Error('financials response has no data');
        setState({ symbol, status: 'ready', result: body.data });
      })
      .catch((cause) => {
        if (controller.signal.aborted) return;
        reportDataError('financials', cause);
        setState({ symbol, status: 'error', result: null });
      });
    return () => controller.abort();
  }, [symbol, enabled, attempt]);

  const retry = useCallback(() => {
    setState(loading(symbol));
    setAttempt((value) => value + 1);
  }, [symbol]);

  return { state: state.symbol === symbol ? state : loading(symbol), retry };
}
