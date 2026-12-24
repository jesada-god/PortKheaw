'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

const MARK = 'portkheawFullStatements';

const marked = (state: unknown) =>
  Boolean(state && typeof state === 'object' && (state as Record<string, unknown>)[MARK]);

/**
 * A full-screen layer the browser's Back button closes.
 *
 * The page's tab lives in memory, so a separate route would come back to
 * ภาพรวม. One history entry for the same address keeps the tab, and the router's
 * own state is carried along so that it treats the step back as the same page.
 */
export function useBackDismiss() {
  const [open, setOpen] = useState(false);
  const leaving = useRef(false);

  useEffect(() => {
    const onPop = (event: PopStateEvent) => {
      leaving.current = false;
      setOpen(marked(event.state));
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const show = useCallback(() => {
    window.history.pushState({ ...window.history.state, [MARK]: true }, '');
    setOpen(true);
  }, []);

  const close = useCallback(() => {
    // A second press before the first step back lands would leave the page.
    if (leaving.current) return;
    if (!marked(window.history.state)) return setOpen(false);
    leaving.current = true;
    window.history.back();
  }, []);

  return { open, show, close };
}
