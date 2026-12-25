'use client';

/**
 * Choosing a contract by tapping: stock, expiry, Call or Put, strike.
 *
 * Every number shown comes from the same quote and chain routes the stock page
 * uses; nothing is filled in when a source has no value. The picker owns its own
 * choices and changes the simulation only when a contract is actually chosen,
 * so opening it to look around never costs the reader their work.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { LoaderCircle, Search } from 'lucide-react';
import { Button } from '@/src/components/ui/Button';
import { Input } from '@/src/components/ui/Input';
import { gatedOptionsChainSchema, normalizeGatedOptionsChain, optionsExpirationsSchema, type OptionsChain } from '@/src/lib/market-data/options/contracts';
import type { MarketDataEnvelope, Quote, SymbolSearchResult } from '@/src/lib/market-data/types';
import { selectProviderPremium } from '@/src/lib/options-simulator/contract-import';
import type { DataStatus, OptionLeg } from '@/src/lib/options-simulator/types';
import { formatThaiDateOnly } from '@/src/lib/presentation/datetime';
import { chip, chipOff, chipOn, panel, Segmented } from './SimulatorParts';
import { calendarDaysBetween, formatResultMoney, formatTimestamp } from './simulator-ux';

export type PickedAsset = Pick<SymbolSearchResult, 'symbol' | 'name' | 'exchange'> & { currency?: string | null };
export interface PickedQuote { price: number | null; status: DataStatus; asOf: string | null; provider: string | null }

export const dataStatusLabels: Record<string, string> = {
  live: 'ข้อมูลเรียลไทม์',
  delayed: 'ข้อมูลล่าช้า',
  stale: 'ข้อมูลเก่า',
  manual: 'กรอกเอง',
  unavailable: 'ไม่มีข้อมูล',
};

const CLOSEST_EACH_SIDE = 4;
/** Far enough out that the first contract offered is not about to expire. */
const COMFORTABLE_DAYS = 25;

function outcomeLine(kind: OptionLeg['kind'], side: OptionLeg['side']): string {
  if (side === 'buy') return kind === 'call' ? 'ได้กำไรเมื่อหุ้นขึ้นมากพอ เสียได้มากสุดเท่าที่จ่าย' : 'ได้กำไรเมื่อหุ้นลงมากพอ เสียได้มากสุดเท่าที่จ่าย';
  return kind === 'call' ? 'ได้กำไรเมื่อหุ้นไม่ขึ้น แต่ขาดทุนได้ไม่จำกัดถ้าหุ้นขึ้น' : 'ได้กำไรเมื่อหุ้นไม่ลง แต่ขาดทุนหนักได้ถ้าหุ้นร่วง';
}

export function ContractPicker({ initialAsset, today, onPick, onManual, onCancel }: {
  initialAsset: PickedAsset | null;
  today: string;
  onPick: (choice: { asset: PickedAsset; chain: OptionsChain; contractSymbol: string; side: OptionLeg['side'] }) => void;
  onManual: (asset: PickedAsset, quote: PickedQuote | null) => void;
  onCancel?: () => void;
}) {
  const [query, setQuery] = useState('');
  const [matches, setMatches] = useState<SymbolSearchResult[] | null>(null);
  const [searchFailed, setSearchFailed] = useState(false);
  const [asset, setAsset] = useState<PickedAsset | null>(initialAsset);
  const [quote, setQuote] = useState<PickedQuote | null>(null);
  const [expirations, setExpirations] = useState<string[]>([]);
  const [expiration, setExpiration] = useState('');
  const [chain, setChain] = useState<OptionsChain | null>(null);
  const [kind, setKind] = useState<OptionLeg['kind']>('call');
  const [side, setSide] = useState<OptionLeg['side']>('buy');
  const [showAll, setShowAll] = useState(false);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState<'expirations' | 'chain' | 'none' | null>(null);
  const request = useRef<AbortController | null>(null);

  useEffect(() => () => request.current?.abort(), []);

  const loadChain = useCallback(async (symbol: string, date: string, controller: AbortController) => {
    setExpiration(date); setChain(null); setFailed(null); setLoading(true); setShowAll(false);
    try {
      const response = await fetch(`/api/market/options/chain?${new URLSearchParams({ symbol, expiration: date }).toString()}`, { signal: controller.signal, headers: { Accept: 'application/json' } });
      const payload = await response.json() as { data?: unknown };
      const parsed = gatedOptionsChainSchema.safeParse(payload.data);
      if (controller.signal.aborted) return;
      if (!response.ok || !parsed.success) setFailed('chain');
      else setChain(normalizeGatedOptionsChain(parsed.data));
    } catch { if (!controller.signal.aborted) setFailed('chain'); }
    finally { if (!controller.signal.aborted) setLoading(false); }
  }, []);

  const chooseAsset = useCallback(async (next: PickedAsset) => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setAsset(next); setQuery(''); setMatches(null); setQuote(null); setExpirations([]); setExpiration(''); setChain(null); setFailed(null); setLoading(true);
    void fetch(`/api/market/quote/${encodeURIComponent(next.symbol)}`, { signal: controller.signal })
      .then((response) => response.json() as Promise<MarketDataEnvelope<Quote>>)
      .then((envelope) => {
        const price = envelope.data?.price ?? null;
        const freshness = envelope.meta?.freshness?.status;
        if (!controller.signal.aborted) setQuote({
          price,
          status: !price ? 'unavailable' : freshness === 'realtime' ? 'live' : freshness === 'stale' ? 'stale' : 'delayed',
          asOf: envelope.meta?.freshness?.asOf ?? envelope.meta?.timestamp ?? null,
          provider: envelope.meta?.provider ?? null,
        });
      })
      .catch(() => { if (!controller.signal.aborted) setQuote({ price: null, status: 'unavailable', asOf: null, provider: null }); });
    try {
      const response = await fetch(`/api/market/options/expirations?symbol=${encodeURIComponent(next.symbol)}`, { signal: controller.signal, headers: { Accept: 'application/json' } });
      const payload = await response.json() as { data?: unknown };
      const parsed = optionsExpirationsSchema.safeParse(payload.data);
      if (controller.signal.aborted) return;
      if (!response.ok || !parsed.success) { setFailed('expirations'); setLoading(false); return; }
      const open = parsed.data.expirations.filter((date) => !today || date > today).sort();
      setExpirations(open);
      if (open.length === 0) { setFailed('none'); setLoading(false); return; }
      await loadChain(next.symbol, open.find((date) => calendarDaysBetween(today, date) >= COMFORTABLE_DAYS) ?? open[0], controller);
    } catch { if (!controller.signal.aborted) { setFailed('expirations'); setLoading(false); } }
  }, [loadChain, today]);

  const startWith = useRef(initialAsset);
  useEffect(() => {
    const first = startWith.current;
    if (!first) return;
    const timer = window.setTimeout(() => { startWith.current = null; void chooseAsset(first); }, 0);
    return () => window.clearTimeout(timer);
  }, [chooseAsset]);

  useEffect(() => {
    if (!query.trim()) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch(`/api/market/search?q=${encodeURIComponent(query)}&limit=8`, { signal: controller.signal });
        const payload = await response.json() as MarketDataEnvelope<SymbolSearchResult[]>;
        setSearchFailed(!response.ok);
        setMatches((payload.data ?? []).filter((item) => item.status === 'active' && ['Stock', 'ETF'].includes(item.assetType)));
      } catch { if (!controller.signal.aborted) { setSearchFailed(true); setMatches([]); } }
    }, 250);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [query]);

  function chooseExpiration(date: string) {
    if (!asset || date === expiration) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    void loadChain(asset.symbol, date, controller);
  }

  const spot = chain?.spot ?? quote?.price ?? null;
  const contracts = [...(chain ? kind === 'call' ? chain.calls : chain.puts : [])].sort((left, right) => left.strike - right.strike);
  const nearest = spot === null || contracts.length === 0 ? 0 : contracts.reduce((best, item, index) => Math.abs(item.strike - spot) < Math.abs(contracts[best].strike - spot) ? index : best, 0);
  const shown = showAll ? contracts : contracts.slice(Math.max(0, nearest - CLOSEST_EACH_SIDE), nearest + CLOSEST_EACH_SIDE + 1);

  return <section className={panel} data-testid="contract-picker">
    <div className="flex min-w-0 items-center justify-between gap-3">
      <h2 className="text-lg font-bold text-[var(--text)]">{asset ? 'เลือกสัญญา' : 'อยากลองกับหุ้นตัวไหน'}</h2>
      {onCancel && <Button variant="ghost" size="sm" className="min-h-11" onClick={onCancel}>ยกเลิก</Button>}
    </div>

    <div className="relative mt-3 w-full min-w-0 max-w-xl">
      <Search aria-hidden="true" size={16} className="absolute left-3 top-3.5 text-[var(--text-muted)]" />
      <Input className="pl-9 text-base" value={query} data-validation-path="symbol" aria-label="เลือกหุ้นหรือ ETF" placeholder={asset ? 'เปลี่ยนเป็นหุ้นตัวอื่น' : 'พิมพ์ชื่อหุ้นหรือ ETF เช่น NVDA'} autoComplete="off" onChange={(event) => { setQuery(event.target.value); if (!event.target.value.trim()) { setMatches(null); setSearchFailed(false); } }} />
      {matches !== null && <div className="absolute z-20 mt-1 max-h-80 w-full overflow-y-auto rounded-[var(--radius-control)] border border-[var(--border-strong)] bg-[var(--surface-elevated)] shadow-2xl">
        {matches.map((item) => <button key={item.symbol} type="button" onClick={() => void chooseAsset(item)} className="flex min-h-12 w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-[var(--surface-hover)]"><span className="min-w-0"><strong className="text-sm text-[var(--text)]">{item.symbol}</strong> <span className="text-xs text-[var(--text-secondary)]">{item.name}</span></span><small className="shrink-0 text-xs text-[var(--text-muted)]">{item.exchange}</small></button>)}
        {matches.length === 0 && <p role="status" className="p-3 text-sm text-[var(--text-muted)]">{searchFailed ? 'ค้นหาไม่สำเร็จ ลองพิมพ์ใหม่อีกครั้ง' : 'ไม่พบหุ้นที่ตรงกับคำค้น'}</p>}
      </div>}
    </div>

    {!asset && <p className="mt-3 text-sm leading-relaxed text-[var(--text-muted)]">เลือกหุ้น แล้วแตะวันหมดอายุกับราคาใช้สิทธิ ระบบเติมราคาจากตลาดให้ ถ้าถือออปชันอยู่แล้ว เปิด<Link href="/portfolio" className="mx-1 font-semibold text-[var(--accent)] underline-offset-2 hover:underline">พอร์ตของคุณ</Link>แล้วกด “จำลองสถานการณ์” ที่สัญญานั้น</p>}

    {asset && <>
      <div className="mt-4 flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <strong className="text-base text-[var(--text)]">{asset.symbol}</strong>
        {spot !== null && <span className="text-base font-bold tabular-nums text-[var(--text)]">${spot.toFixed(2)}</span>}
        <span className="text-xs text-[var(--text-muted)]">{quote ? dataStatusLabels[quote.status] : 'กำลังโหลดราคา…'}</span>
        {quote?.asOf && <span className="text-xs text-[var(--text-muted)]">{formatTimestamp(quote.asOf)}</span>}
      </div>

      {expirations.length > 0 && <div className="mt-4 min-w-0">
        <h3 className="text-xs font-medium text-[var(--text-secondary)]">วันหมดอายุ</h3>
        <div className="-mx-4 mt-2 flex gap-2 overflow-x-auto px-4 pb-1 scrollbar-hide md:-mx-5 md:px-5" data-testid="picker-expirations">
          {expirations.map((date) => <button key={date} type="button" aria-pressed={date === expiration} onClick={() => chooseExpiration(date)} className={`${chip} flex-col !rounded-[var(--radius-control)] py-1.5 ${date === expiration ? chipOn : chipOff}`}><span>{formatThaiDateOnly(date)}</span><span className="font-normal opacity-80">อีก {calendarDaysBetween(today, date)} วัน</span></button>)}
        </div>
      </div>}

      {(chain || loading) && <div className="mt-4 grid min-w-0 gap-2 sm:grid-cols-2">
        <Segmented label="ประเภทสัญญา" value={kind} options={[{ value: 'call', label: 'Call' }, { value: 'put', label: 'Put' }]} onChange={setKind} />
        <Segmented label="ฝั่งซื้อหรือขาย" value={side} options={[{ value: 'buy', label: 'ซื้อ' }, { value: 'sell', label: 'ขาย' }]} onChange={setSide} />
        <p className="text-xs leading-relaxed text-[var(--text-muted)] sm:col-span-2">{outcomeLine(kind, side)}</p>
      </div>}

      {loading && <p role="status" className="mt-4 flex items-center gap-2 text-sm text-[var(--text-muted)]"><LoaderCircle aria-hidden="true" size={16} className="animate-spin motion-reduce:animate-none" />กำลังโหลดสัญญา…</p>}
      {failed && <div role="alert" className="mt-4 rounded-[var(--radius-control)] bg-[var(--surface-elevated)] p-3 text-sm text-[var(--text-secondary)]">
        <p>{failed === 'none' ? 'หุ้นตัวนี้ไม่มีออปชันที่ยังไม่หมดอายุ' : 'โหลดรายการสัญญาไม่สำเร็จ ลองใหม่ หรือกรอกตัวเลขเองก็ได้'}</p>
        {failed !== 'none' && <Button size="sm" variant="outline" className="mt-2 min-h-11" onClick={() => {
          if (failed === 'expirations' || !expiration) { void chooseAsset(asset); return; }
          const controller = new AbortController();
          request.current?.abort(); request.current = controller;
          void loadChain(asset.symbol, expiration, controller);
        }}>ลองใหม่</Button>}
      </div>}

      {chain && (contracts.length === 0
        ? <p className="mt-4 text-sm text-[var(--text-muted)]">วันนี้ไม่มีสัญญาฝั่งนี้ ลองเลือกวันหมดอายุอื่น</p>
        : <div className="mt-4 min-w-0">
          <h3 className="text-xs font-medium text-[var(--text-secondary)]">ราคาใช้สิทธิ (Strike)</h3>
          <ul className="mt-1 min-w-0" data-testid="picker-strikes">
            {shown.map((contract) => {
              const premium = selectProviderPremium(contract, side);
              const distance = spot ? (contract.strike / spot - 1) * 100 : null;
              return <li key={contract.contractSymbol} className="border-b border-[var(--hairline)] last:border-b-0">
                <button type="button" onClick={() => onPick({ asset, chain, contractSymbol: contract.contractSymbol, side })} className="press flex min-h-14 w-full min-w-0 items-center justify-between gap-3 rounded-[var(--radius-control)] px-2 py-2 text-left hover:bg-[var(--surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--focus-ring)]">
                  <span className="min-w-0"><strong className="block text-base tabular-nums text-[var(--text)]">${contract.strike}</strong><span className="text-xs text-[var(--text-muted)]">{distance === null ? '' : contracts[nearest] === contract ? 'ใกล้ราคาตอนนี้ที่สุด' : distance > 0 ? `สูงกว่าราคาตอนนี้ ${distance.toFixed(1)}%` : `ต่ำกว่าราคาตอนนี้ ${Math.abs(distance).toFixed(1)}%`}</span></span>
                  <span className="shrink-0 text-right">{premium
                    ? <><strong className="block text-sm tabular-nums text-[var(--text)]">{side === 'buy' ? 'จ่าย' : 'รับ'} {formatResultMoney(premium.value * contract.multiplier, 'USD', null)}</strong><span className="text-xs tabular-nums text-[var(--text-muted)]">${premium.value.toFixed(2)} ต่อหุ้น</span></>
                    : <span className="text-xs text-[var(--text-muted)]">ไม่มีราคา</span>}</span>
                </button>
              </li>;
            })}
          </ul>
          {contracts.length > shown.length && <Button variant="outline" className="mt-2 min-h-11 w-full" onClick={() => setShowAll(true)}>ดูทั้งหมด {contracts.length} ราคา</Button>}
        </div>)}

      <Button variant="ghost" className="mt-3 min-h-11 w-full" data-testid="manual-entry" onClick={() => onManual(asset, quote)}>กรอกตัวเลขเอง</Button>
    </>}
  </section>;
}
