'use client';

import { useEffect, useRef, useState } from 'react';
import { ChevronRight, LoaderCircle } from 'lucide-react';
import { Button } from '@/src/components/ui/Button';
import { gatedOptionsChainSchema, normalizeGatedOptionsChain, type OptionsChain } from '@/src/lib/market-data/options/contracts';
import { heldOptionSchema, type HeldOption } from '@/src/lib/options-simulator/held-options';
import { formatThaiDateOnly } from '@/src/lib/presentation/datetime';
import { panel } from './SimulatorParts';
import { calendarDaysBetween } from './simulator-ux';

const SHOWN = 4;

/**
 * The contracts the reader already owns, one tap from being simulated at the
 * price they paid. Market prices are loaded only for the contract they choose.
 * With nothing held, or when the list cannot be read, the section is simply
 * absent: searching for a stock works either way.
 */
export function HeldOptions({ today, onPick }: { today: string; onPick: (held: HeldOption, chain: OptionsChain | null) => void }) {
  const [items, setItems] = useState<HeldOption[]>([]);
  const [showAll, setShowAll] = useState(false);
  const [opening, setOpening] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch('/api/option-simulations/positions', { signal: controller.signal, headers: { Accept: 'application/json' } });
        const payload = await response.json() as { data?: { items?: unknown } };
        const parsed = heldOptionSchema.array().safeParse(payload.data?.items);
        if (!controller.signal.aborted && response.ok && parsed.success) setItems(parsed.data);
      } catch { /* The search above still works without the list. */ }
    })();
    return () => { controller.abort(); request.current?.abort(); };
  }, []);

  async function open(held: HeldOption) {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setOpening(held.id);
    let chain: OptionsChain | null = null;
    try {
      const response = await fetch(`/api/market/options/chain?${new URLSearchParams({ symbol: held.symbol, expiration: held.expiration }).toString()}`, { signal: controller.signal, headers: { Accept: 'application/json' } });
      const parsed = gatedOptionsChainSchema.safeParse((await response.json() as { data?: unknown }).data);
      if (response.ok && parsed.success) chain = normalizeGatedOptionsChain(parsed.data);
    } catch { /* Opened without prices; the simulator asks for what is missing. */ }
    if (controller.signal.aborted) return;
    setOpening(null);
    onPick(held, chain);
  }

  if (items.length === 0) return null;
  const severalPortfolios = new Set(items.map((item) => item.portfolioName)).size > 1;
  return <section className={panel} data-testid="held-options">
    <h2 className="text-base font-bold text-[var(--text)]">ออปชันที่คุณถืออยู่</h2>
    <p className="mt-1 text-xs leading-relaxed text-[var(--text-muted)]">แตะเพื่อลองด้วยต้นทุนจริงของคุณ</p>
    <ul className="mt-2 min-w-0">
      {(showAll ? items : items.slice(0, SHOWN)).map((held) => <li key={held.id} className="border-b border-[var(--hairline)] last:border-b-0">
        <button type="button" disabled={opening !== null} aria-busy={opening === held.id} onClick={() => void open(held)} className="press flex min-h-14 w-full min-w-0 items-center gap-3 rounded-[var(--radius-control)] px-2 py-2 text-left hover:bg-[var(--surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--focus-ring)]">
          <span className="min-w-0 flex-1">
            <strong className="block break-words text-sm text-[var(--text)]">{`${held.symbol} ${held.optionKind === 'call' ? 'Call' : 'Put'} $${held.strike}`}{held.side === 'short' ? <span className="ml-1.5 text-xs font-semibold text-[var(--text-muted)]">ฝั่งขาย</span> : null}</strong>
            <span className="block break-words text-xs tabular-nums text-[var(--text-muted)]">{held.expiration < today ? `หมดอายุแล้วเมื่อ ${formatThaiDateOnly(held.expiration)}` : held.expiration === today ? 'หมดอายุวันนี้' : `หมดอายุ ${formatThaiDateOnly(held.expiration)} · อีก ${calendarDaysBetween(today, held.expiration)} วัน`}</span>
            {severalPortfolios && <span className="block truncate text-xs text-[var(--text-muted)]">{held.portfolioName}</span>}
          </span>
          <span className="shrink-0 text-right text-xs tabular-nums text-[var(--text-muted)]"><strong className="block text-sm text-[var(--text)]">{held.contracts} สัญญา</strong>{`ทุน $${held.premium.toFixed(2)}`}</span>
          {opening === held.id ? <LoaderCircle aria-hidden="true" size={18} className="shrink-0 animate-spin text-[var(--text-muted)] motion-reduce:animate-none" /> : <ChevronRight aria-hidden="true" size={18} className="shrink-0 text-[var(--text-muted)]" />}
        </button>
      </li>)}
    </ul>
    {items.length > SHOWN && !showAll && <Button variant="outline" className="mt-2 min-h-11 w-full" onClick={() => setShowAll(true)}>{`ดูทั้งหมด ${items.length} รายการ`}</Button>}
  </section>;
}
