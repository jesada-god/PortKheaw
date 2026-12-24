'use client';

import { useCallback, useLayoutEffect, useRef } from 'react';
import { useBackLayer } from '@/src/hooks/useBackLayer';
import { useEntryState } from '@/src/hooks/useEntryState';

/**
 * The options page, laid over the stock page it was opened from.
 *
 * A separate route would load the quote, the signal and the live price again.
 * As a back layer the first Back returns to the analysis, and as entry state a
 * refresh, or coming back from the simulator, finds the options page again.
 */
export function useOptionsView(available: boolean) {
  const [wanted, setWanted] = useEntryState('stock-options-page', false);
  const open = wanted && available;
  const returnTo = useRef(0);
  const wasOpen = useRef(false);

  const close = useCallback(() => setWanted(false), [setWanted]);
  useBackLayer(open, close);

  useLayoutEffect(() => {
    if (open === wasOpen.current) return;
    wasOpen.current = open;
    window.scrollTo(0, open ? 0 : returnTo.current);
  }, [open]);

  const show = useCallback(() => {
    returnTo.current = window.scrollY;
    setWanted(true);
  }, [setWanted]);

  return { open, show, close };
}
