'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ChevronRight, History } from 'lucide-react';
import { useEntitlement } from '@/src/components/subscription/EntitlementProvider';
import { DRAFT_CHANGED_EVENT, DRAFT_STORAGE_KEY } from '@/src/lib/options-simulator/draft';
import { marketClock, positionLife } from '@/src/lib/options-simulator/reopen';
import { formatThaiDateOnly } from '@/src/lib/presentation/datetime';

const SHOWN = 3;
interface Resumable { id: string; title: string; detail: string; href: string }

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function expired(legs: unknown): boolean {
  if (!Array.isArray(legs)) return false;
  const dated = legs.filter(record).flatMap((leg) => typeof leg.expiration === 'string' ? [{ expiration: leg.expiration }] : []);
  return positionLife(dated, marketClock()) === 'expired';
}

/** The unsaved draft this browser kept, or nothing when it cannot be opened. */
function readDraft(): Resumable | null {
  try {
    const draft: unknown = JSON.parse(localStorage.getItem(DRAFT_STORAGE_KEY) ?? 'null');
    if (!record(draft) || typeof draft.symbol !== 'string' || !draft.symbol || !Array.isArray(draft.legs)) return null;
    const leg: unknown = draft.legs[0];
    if (!record(leg) || typeof leg.strike !== 'number' || !(leg.strike > 0) || typeof leg.expiration !== 'string') return null;
    // The simulator only restores a draft it can calculate; offering any other would open an empty page.
    if (!(Number(leg.impliedVolatility) > 0) || !(Number(leg.entryPremium) > 0)) return null;
    // A saved simulation that was opened again is already in the list below.
    if (typeof draft.id === 'string') return null;
    return {
      id: 'draft',
      title: `${draft.symbol} ${leg.kind === 'put' ? 'Put' : 'Call'} $${leg.strike}`,
      detail: expired(draft.legs) ? 'ยังไม่บันทึก · หมดอายุแล้ว' : `ยังไม่บันทึก · หมดอายุ ${formatThaiDateOnly(leg.expiration)}`,
      href: '/tools/what-if',
    };
  } catch { return null; }
}

/** Picks up where the reader stopped. Shows nothing at all when there is nothing to pick up. */
export function ResumeSimulation() {
  const { can } = useEntitlement();
  const allowed = can('simulator.what_if');
  const fullAccess = can('simulator.monte_carlo');
  const [items, setItems] = useState<Resumable[]>([]);
  const [draftVersion, setDraftVersion] = useState(0);

  useEffect(() => {
    const again = () => setDraftVersion((version) => version + 1);
    window.addEventListener(DRAFT_CHANGED_EVENT, again);
    return () => window.removeEventListener(DRAFT_CHANGED_EVENT, again);
  }, []);

  useEffect(() => {
    if (!allowed) return;
    const controller = new AbortController();
    void (async () => {
      const draft = readDraft();
      let saved: Resumable[] = [];
      try {
        const response = await fetch(`/api/option-simulations?page=1&pageSize=${SHOWN}`, { signal: controller.signal });
        const payload = await response.json() as { data?: { items?: unknown } };
        if (response.ok && Array.isArray(payload.data?.items)) saved = payload.data.items.filter(record).slice(0, SHOWN).map((item) => ({
          id: String(item.id),
          title: String(item.name),
          detail: `บันทึกไว้ · ${String(item.symbol)}${expired(item.legs) ? ' · หมดอายุแล้ว' : ''}`,
          href: `/tools/${item.simulationType === 'monte-carlo' && fullAccess ? 'monte-carlo' : 'what-if'}?saved=${encodeURIComponent(String(item.id))}`,
        }));
      } catch { /* The draft alone is still worth offering. */ }
      if (!controller.signal.aborted) setItems([...(draft ? [draft] : []), ...saved].slice(0, SHOWN));
    })();
    return () => controller.abort();
  }, [allowed, fullAccess, draftVersion]);

  if (!allowed || items.length === 0) return null;
  return <section className="min-w-0" data-testid="resume-simulation">
    <h2 className="section-eyebrow">ทำต่อจากเดิม</h2>
    <ul className="min-w-0 divide-y divide-[var(--hairline)] rounded-[var(--radius-panel)] border border-[var(--border)] bg-[var(--surface)]">
      {items.map((item) => <li key={item.id}><Link href={item.href} className="flex min-h-14 min-w-0 items-center gap-3 px-4 py-2 hover:bg-[var(--surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--focus-ring)]">
        <History aria-hidden="true" size={18} className="shrink-0 text-[var(--text-muted)]" />
        <span className="min-w-0 flex-1"><strong className="block truncate text-sm text-[var(--text)]">{item.title}</strong><span className="block truncate text-xs text-[var(--text-muted)]">{item.detail}</span></span>
        <ChevronRight aria-hidden="true" size={18} className="shrink-0 text-[var(--text-muted)]" />
      </Link></li>)}
    </ul>
  </section>;
}
