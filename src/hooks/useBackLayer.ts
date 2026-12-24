'use client';

import { useEffect, useRef } from 'react';
import { openLayer } from '@/src/lib/navigation/history';

/**
 * While `open`, the first Back closes this instead of leaving the page. Closing
 * it any other way leaves nothing behind in history.
 */
export function useBackLayer(open: boolean, onClose: () => void) {
  const close = useRef(onClose);
  useEffect(() => { close.current = onClose; }, [onClose]);
  useEffect(() => (open ? openLayer(() => close.current()) : undefined), [open]);
}
