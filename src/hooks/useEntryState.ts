'use client';

import { useEffect, useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { rememberState, rememberedState } from '@/src/lib/navigation/entry-memory';
import { currentEntryKey } from '@/src/lib/navigation/history';

/**
 * `useState` for a filter, a sort or a sub-tab: coming Back to the page, or
 * refreshing it, finds the choice as it was. A fresh visit starts at `initial`.
 *
 * Restored in a layout effect because the server never knows the value, and
 * because a new page's history entry only exists once it has committed.
 */
export function useEntryState<T>(name: string, initial: T | (() => T)): [T, Dispatch<SetStateAction<T>>] {
  const [value, setValue] = useState<T>(initial);
  const entry = useRef<string | null>(null);
  const mounted = useRef(false);

  useLayoutEffect(() => {
    entry.current = currentEntryKey();
    if (!entry.current) return;
    const stored = rememberedState(entry.current, name);
    if (stored !== undefined) setValue(stored as T);
  }, [name]);

  useEffect(() => {
    // The first run still holds `initial`; saving it could replace what is stored.
    if (!mounted.current) { mounted.current = true; return; }
    if (entry.current) rememberState(entry.current, name, value);
  }, [name, value]);

  return [value, setValue];
}
