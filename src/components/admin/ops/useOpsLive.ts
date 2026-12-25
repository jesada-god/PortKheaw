'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { OpsLiveView } from '@/src/lib/ops/live';
import type { OpsEventRow } from '@/src/lib/ops/types';
import { mergeOpsView } from '@/src/lib/ops/view';

/*
 * Asks for what is new every five seconds, and only while the tab is looked at.
 *
 * When asking fails the last picture stays, and `lost` says since when and what
 * kind of trouble it is. A picture that cannot be refreshed is never shown as
 * current.
 */

const EVERY_MS = 5_000;
const RETRY_MS = 15_000;
/** Past this the ten minutes a follow-up carries would leave a hole. */
const FOLLOW_WITHIN_MS = 8 * 60_000;

export type OpsTrouble = 'verify' | 'closed' | 'database' | 'unreachable' | 'unknown';
export interface OpsLost { since: number; why: OpsTrouble }

/** The console's address differs per deployment, so it is read from the page being looked at. */
const liveUrl = (after: number | null) =>
  `/${window.location.pathname.split('/')[1] ?? ''}/live${after === null ? '' : `?after=${after}`}`;

async function diagnose(): Promise<OpsTrouble> {
  try {
    const response = await fetch('/api/health', { cache: 'no-store', signal: AbortSignal.timeout(6_000) });
    return response.ok ? 'unknown' : 'database';
  } catch {
    return 'unreachable';
  }
}

export function useOpsLive(first: OpsLiveView | null, onEvents: (events: OpsEventRow[], view: OpsLiveView) => void) {
  const [view, setView] = useState(first);
  const [lost, setLost] = useState<OpsLost | null>(null);
  const held = useRef(first);
  const seenAt = useRef(0);
  const tell = useRef(onEvents);
  const now = useRef<() => void>(() => undefined);
  useEffect(() => { tell.current = onEvents; });

  useEffect(() => {
    let stopped = false;
    let busy = false;
    let timer = 0;
    if (first) seenAt.current = Date.now();
    const later = (ms: number) => {
      window.clearTimeout(timer);
      if (!stopped && !document.hidden) timer = window.setTimeout(ask, ms);
    };
    const fail = (why: OpsTrouble) => setLost((before) => ({ since: before?.since ?? (seenAt.current || Date.now()), why }));
    async function ask(): Promise<void> {
      if (busy || stopped || document.hidden) return;
      busy = true;
      let wait = EVERY_MS;
      try {
        const followUp = held.current?.store === 'ready' && Date.now() - seenAt.current < FOLLOW_WITHIN_MS;
        const response = await fetch(liveUrl(followUp ? held.current!.lastId : null), {
          cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(12_000),
        });
        if (stopped) return;
        if (response.status === 429) wait = Math.max(EVERY_MS, Number(response.headers.get('retry-after') ?? 15) * 1_000);
        else if (response.status === 403) { fail('verify'); wait = 60_000; }
        else if (response.status === 404) { fail('closed'); wait = 60_000; }
        else if (!response.ok) throw new Error(String(response.status));
        else {
          const next = await response.json() as OpsLiveView;
          if (stopped) return;
          held.current = mergeOpsView(held.current, next, followUp);
          seenAt.current = Date.now();
          setView(held.current);
          setLost(null);
          // A first look is an hour of history, not something happening now.
          if (followUp && next.events.length) tell.current(next.events, held.current);
        }
      } catch {
        if (!stopped) fail(await diagnose());
        wait = RETRY_MS;
      } finally {
        busy = false;
        later(wait);
      }
    }
    const look = () => { if (document.hidden) window.clearTimeout(timer); else later(0); };
    now.current = () => later(0);
    later(first ? EVERY_MS : 0);
    document.addEventListener('visibilitychange', look);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', look);
    };
    // The first look is only a starting point; a later render must not restart the clock.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const refresh = useCallback(() => now.current(), []);
  return { view, lost, refresh };
}

export const TROUBLE_TEXT: Readonly<Record<OpsTrouble, string>> = {
  verify: 'ต้องยืนยันตัวตนใหม่ก่อน เปิดหน้าความปลอดภัยแล้วกลับมา',
  closed: 'บัญชีนี้ดูหน้านี้ไม่ได้แล้ว ลองเข้าสู่ระบบใหม่',
  database: 'เว็บยังตอบ แต่ฐานข้อมูลไม่ตอบ',
  unreachable: 'ติดต่อเว็บไม่ได้ อาจเป็นเน็ตเครื่องนี้หรือเว็บล่ม',
  unknown: 'เว็บและฐานข้อมูลยังตอบ แต่อ่านข้อมูลหน้านี้ไม่ได้',
};
