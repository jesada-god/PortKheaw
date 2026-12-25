'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, Plus, Search, X } from 'lucide-react';
import { InstrumentLogo } from '@/src/components/instruments/InstrumentLogo';
import { reportDataError } from '@/src/components/ui/DataState';
import type { MarketDataEnvelope, SymbolSearchResult } from '@/src/lib/market-data/types';

type Found = { query: string; results: SymbolSearchResult[]; failed: boolean };

/** Type a name, tap a result, and it is in the open list. */
export function WatchlistAddBox({ inList, isPending, onAdd }: {
  inList: (symbol: string) => boolean;
  isPending: (symbol: string) => boolean;
  onAdd: (symbol: string) => Promise<boolean>;
}) {
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<Found | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const wanted = query.trim();
  // Results for an earlier query stay up while the next one loads.
  const searching = wanted !== '' && found?.query !== wanted;

  useEffect(() => {
    if (!wanted) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch(`/api/market/search?q=${encodeURIComponent(wanted)}&limit=15`, { signal: controller.signal });
        const payload = await response.json() as MarketDataEnvelope<SymbolSearchResult[]>;
        if (!response.ok || !payload.data) throw new Error(payload.error?.message ?? 'search failed');
        setFound({ query: wanted, results: payload.data, failed: false });
      } catch (cause) {
        if (controller.signal.aborted) return;
        reportDataError('watchlist-search', cause);
        setFound({ query: wanted, results: [], failed: true });
      }
    }, 250);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [wanted]);

  async function add(symbol: string) {
    if (await onAdd(symbol)) { setQuery(''); setFound(null); }
  }

  const results = wanted ? found?.results ?? [] : [];
  return (
    <div>
      <div className="relative">
        <Search aria-hidden="true" size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
        <input
          ref={input}
          id="watchlist-add"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          aria-label="เพิ่มหุ้นในรายการนี้"
          placeholder="พิมพ์ชื่อหุ้นเพื่อเพิ่ม"
          autoComplete="off"
          className="min-h-12 w-full rounded-[var(--radius-control)] border border-[var(--border-strong)] bg-[var(--input-bg)] pl-10 pr-12 text-base text-[var(--text)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
        />
        {query && (
          <button
            type="button"
            aria-label="ล้างคำค้น"
            onClick={() => { setQuery(''); setFound(null); input.current?.focus(); }}
            className="absolute right-1 top-1/2 flex min-h-11 min-w-11 -translate-y-1/2 items-center justify-center text-[var(--text-muted)] hover:text-[var(--text)]"
          >
            <X size={18} />
          </button>
        )}
      </div>
      {wanted && (
        <div className="panel mt-2 max-h-80 overflow-y-auto" data-testid="watchlist-add-results" aria-busy={searching}>
          {results.length === 0 && (
            <p role="status" className="p-4 text-sm text-[var(--text-muted)]">
              {searching ? 'กำลังค้นหา…' : found?.failed ? 'ค้นหาไม่สำเร็จ ลองพิมพ์อีกครั้ง' : 'ไม่พบหุ้นที่ค้นหา'}
            </p>
          )}
          <ul className="divide-y divide-[var(--hairline)]">
            {results.map((result) => {
              const added = inList(result.symbol);
              return (
                <li key={`${result.symbol}-${result.exchange ?? ''}`}>
                  <button
                    type="button"
                    disabled={added || isPending(result.symbol)}
                    onClick={() => void add(result.symbol)}
                    data-testid={`watchlist-add-${result.symbol}`}
                    className="press-row flex min-h-14 w-full min-w-0 items-center gap-3 px-3.5 py-2 text-left hover:bg-[var(--surface-hover)]"
                  >
                    <InstrumentLogo symbol={result.symbol} companyName={result.name} logoUrl={result.logoUrl ?? null} size={32} appearance="plain" />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-bold text-[var(--text)]">{result.symbol}</span>
                      <span className="block truncate text-xs text-[var(--text-muted)]">{result.name}</span>
                    </span>
                    <span className={`flex shrink-0 items-center gap-1 text-xs font-semibold ${added ? 'text-[var(--text-muted)]' : 'text-[var(--accent)]'}`}>
                      {added ? <><Check size={16} aria-hidden="true" /> เพิ่มแล้ว</> : <><Plus size={16} aria-hidden="true" /> เพิ่ม</>}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
