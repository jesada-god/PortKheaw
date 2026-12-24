'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { DetailPopover } from '@/src/components/ui/DetailPopover';
import { GLOSSARY, type GlossaryTermId } from '@/src/lib/analytics/glossary';
import { InfoHint } from '@/src/components/ui/InfoHint';
import { useEntitlement } from '@/src/components/subscription/EntitlementProvider';
import { LockedNotice } from '@/src/components/subscription/EntitlementGate';
import { formatMarketDataAsOf } from '@/src/lib/presentation/datetime';
import type { OptionsLevel, OptionsSrResult } from '@/src/lib/analytics/options-sr';
import type { OptionContract, OptionsChain } from '@/src/lib/market-data/options/contracts';
import {
  OPTIONS_EMPTY_MESSAGE,
  OPTIONS_FAILURE_MESSAGE,
  presentOptionsProvenance,
  presentOptionsStatus,
} from '@/src/lib/stock-detail/options-presentation';
import { CALL_COLOR, OPTIONS_MAX_DISTANCE_PCT, PUT_COLOR, distancePct } from './chart-levels';
import { distanceText, money } from './price-scale';

interface OptionsLevelsPanelProps {
  chain: OptionsChain | null;
  result: OptionsSrResult | null;
  loading: boolean;
  expirations: readonly string[];
  selectedExpiration: string | null;
  retryAt: number | null;
  currency: string;
  /** The page's own price; the chain's snapshot stands in until there is one. */
  acceptedPrice: number | null;
  onExpirationChange(expiration: string): void;
  onRetry(): void;
}

interface StrikeRow {
  strike: number;
  call: OptionContract | null;
  put: OptionContract | null;
}

function value(input: number | null | undefined, digits = 4): string {
  return input == null || !Number.isFinite(input)
    ? '—'
    : input.toLocaleString('en-US', { maximumFractionDigits: digits });
}

function expirationLabel(expiration: string): string {
  const date = new Date(`${expiration}T00:00:00.000Z`);
  return Number.isNaN(date.getTime())
    ? expiration
    : date.toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

const newYorkDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' });

/** Contracts expire on New York's date, whatever the reader's is. */
export function expiresToday(expiration: string, nowMs = Date.now()): boolean {
  const parts = Object.fromEntries(newYorkDate.formatToParts(new Date(nowMs)).map((part) => [part.type, part.value]));
  return expiration === `${parts.year}-${parts.month}-${parts.day}`;
}

/** `$145`, `$132.50`: a strike has no cents to show unless it has some. */
function strikePrice(price: number, currency: string): string {
  return Number.isInteger(price) ? `${currency}${price.toLocaleString('en-US')}` : money(price, currency);
}

function daysToExpiration(expiration: string, nowMs = Date.now()): string {
  const expiryMs = Date.parse(`${expiration}T23:59:59.999Z`);
  if (!Number.isFinite(expiryMs)) return '—';
  return String(Math.max(0, Math.ceil((expiryMs - nowMs) / 86_400_000)));
}

function contractMoneyness(contract: OptionContract, spot: number): 'ITM' | 'ATM' | 'OTM' {
  if (Math.abs(contract.strike - spot) / spot <= 0.005) return 'ATM';
  const inTheMoney = contract.inTheMoney
    ?? (contract.type === 'call' ? spot > contract.strike : spot < contract.strike);
  return inTheMoney ? 'ITM' : 'OTM';
}

function valuationSource(contract: OptionContract): string {
  if (contract.valuationSource === 'nexora-derived') return 'คำนวณโดย PortKheaw';
  if (contract.valuationSource === 'provider') return 'ข้อมูลตลาด';
  return 'Unavailable';
}

/** The strikes closest to the price, highest first like the chart — never the whole chain. */
function rowsNearPrice(chain: OptionsChain, price: number): StrikeRow[] {
  const byStrike = new Map<number, StrikeRow>();
  for (const contract of [...chain.calls, ...chain.puts]) {
    const row = byStrike.get(contract.strike) ?? { strike: contract.strike, call: null, put: null };
    row[contract.type] = contract;
    byStrike.set(contract.strike, row);
  }
  return [...byStrike.values()]
    .sort((left, right) => Math.abs(left.strike - price) - Math.abs(right.strike - price) || left.strike - right.strike)
    .slice(0, 9)
    .sort((left, right) => right.strike - left.strike);
}

/**
 * The options tab: which strikes hold the most open contracts.
 *
 * Call Wall, Put Wall and Max Pain are computed from the provider's real open
 * interest only; a field the provider does not supply (IV, Greeks) shows "—" and
 * is never calculated here. Snapshot time and delay stay behind ⓘ, and a status
 * is written only when there is something to wait for or something went wrong.
 */
export function OptionsLevelsPanel({
  chain,
  result,
  loading,
  expirations,
  selectedExpiration,
  retryAt,
  currency,
  acceptedPrice,
  onExpirationChange,
  onRetry,
}: OptionsLevelsPanelProps) {
  const { can } = useEntitlement();
  const chainEntitled = can('options.chain.basic');
  const wallsEntitled = can('options.analytics.walls');
  const greeksEntitled = can('options.greeks.full');
  const [openStrike, setOpenStrike] = useState<number | null>(null);
  /*
    THE CLOCK, OR NULL BECAUSE IT HAS NOT BEEN READ YET.

    It was `useState(0)`, and zero is a legal timestamp — so the countdown two
    dozen lines down computed `ceil((retryAt - 0) / 1000)` on the first render
    and printed the Unix epoch in seconds: "ลองใหม่ใน 1788431446s", a ten-digit
    number on a control a reader is looking at precisely because something has
    already gone wrong. In a browser it was one frame; in any renderer that does
    not run effects it was the final answer, which is where it was caught.

    `null` is what makes that unrepresentable. There is no arithmetic that
    silently succeeds on it, so "the clock has not been read" can no longer
    masquerade as "it is 1 January 1970".
  */
  const [now, setNow] = useState<number | null>(null);
  const price = acceptedPrice ?? chain?.spot ?? null;
  const rows = useMemo(() => (chain && price != null ? rowsNearPrice(chain, price) : []), [chain, price]);
  // One scale for both sides, so a longer bar is always more contracts.
  const largest = Math.max(1, ...rows.flatMap((row) => [row.call?.openInterest ?? 0, row.put?.openInterest ?? 0]));
  // One width for the strike column, so every bar starts from the same line.
  const strikeWidth = `calc(${Math.max(5, ...rows.map((row) => strikePrice(row.strike, currency).length))}ch + 8px)`;
  // The rows run downwards in price; the price sits above the first strike not over it.
  const priceSlot = price == null ? -1 : rows.findIndex((row) => row.strike <= price);
  /*
    Seconds left, or null while either half of the subtraction is unknown.

    `coolingDown` deliberately reads null as NOT cooling rather than as cooling.
    The opposite looks safer and is worse: `retryAt` in the past with the clock
    unread would then disable the button permanently, which is the second defect
    the old expression had — it printed a garbage countdown AND, because the
    effect returned early on an expired `retryAt`, never replaced it.

    The one frame before the effect runs therefore shows an enabled "ลองใหม่".
    Nothing can be lost to it: `refresh` in `useOptionsSupportResistance`
    re-checks `Date.now() < retryAt` and returns, so a click that beat the
    effect is refused by the owner of the cooldown rather than by its label.
  */
  const cooldown = retryAt !== null && now !== null
    ? Math.max(0, Math.ceil((retryAt - now) / 1_000))
    : null;
  const coolingDown = cooldown !== null && cooldown > 0;
  const status = presentOptionsStatus({ expanded: true, loading, chain, result });
  const provenance = presentOptionsProvenance(chain, result);
  const levels = result?.status === 'available' ? result : null;

  useEffect(() => {
    if (retryAt === null) return;
    /*
      Read once for ANY `retryAt`, expired or not. The old version skipped an
      expired one entirely, so whatever the first render had computed stayed on
      screen — which was the epoch. Reading it here is also what keeps a
      countdown honest when `retryAt` is set long after mount: the value from
      the previous cooldown would otherwise be stale by that whole gap.

      Synchronously, not in a `setTimeout(…, 0)`. The old one deferred the read
      into a timer, which is why the wrong number survived every `act()` in the
      test file: React flushes effects, not timers.
    */
    const tick = () => setNow(Date.now());
    /*
      A MICROTASK, not `setTimeout(…, 0)`. Both defer the read out of the effect
      body; only the microtask runs before the browser paints, so there is no
      frame where the cooldown is unknown, and only the microtask is flushed by
      `act()`, so the test file can see the number the reader sees. The old
      timer was invisible to both.
    */
    queueMicrotask(tick);
    if (retryAt <= Date.now()) return; // Nothing left to tick down.
    const timer = window.setInterval(tick, 1_000);
    return () => window.clearInterval(timer);
  }, [retryAt]);

  if (!chainEntitled) {
    // No chain request is issued and no contract reaches this branch.
    return (
      <div className="space-y-3" data-testid="options-locked">
        <p className="text-sm leading-relaxed text-[var(--text-secondary)]">สัญญาออปชันจริง ทั้ง strike, วันหมดอายุ, Bid/Ask, Volume และ Open Interest</p>
        <LockedNotice capability="options.chain.basic" source="chart.options-panel" />
      </div>
    );
  }

  const priceMark = price != null && (
    <div className="flex items-center gap-2.5 py-1.5 text-[13px] font-semibold text-[var(--accent)]" data-testid="options-price-mark">
      <span aria-hidden="true" className="flex-1 border-t border-dashed border-current" />
      <span className="tabular-nums">ราคา {money(price, currency)}</span>
      <span aria-hidden="true" className="flex-1 border-t border-dashed border-current" />
    </div>
  );

  return (
    <div className="space-y-[18px]" data-testid="options-levels">
      <div className="flex items-center justify-between gap-3">
        <span className="flex items-center gap-1.5 text-[var(--text-secondary)]">
          วันหมดอายุ
          <DetailPopover triggerLabel="ดูรายละเอียดข้อมูลออปชัน" title="รายละเอียดข้อมูลออปชัน" testId="options-provenance-trigger" align="start">
            <p className="mt-2 text-[13px] leading-relaxed text-[var(--text-secondary)]">{GLOSSARY.optionsSection.what}</p>
            <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[13px]" data-testid="options-provenance-detail">
              <dt className="text-[var(--text-muted)]">สถานะข้อมูล</dt><dd className="text-right">{provenance.dataStatus}</dd>
              <dt className="text-[var(--text-muted)]">ข้อมูล ณ</dt><dd className="text-right">{provenance.asOf ? formatMarketDataAsOf(provenance.asOf) : '—'}</dd>
              <dt className="text-[var(--text-muted)]">Open Interest</dt><dd className="text-right">{provenance.openInterest}</dd>
              {/* Withheld fields have no provenance to report; saying the provider sent none would be false. */}
              {greeksEntitled && <><dt className="text-[var(--text-muted)]">IV / Greeks</dt><dd className="text-right">{provenance.greeks}</dd></>}
            </dl>
            {provenance.failure && (
              <p className="mt-2 text-[13px] leading-relaxed text-[var(--text-secondary)]" data-testid="options-failure-detail">{provenance.failure}</p>
            )}
          </DetailPopover>
        </span>
        {expirations.length > 0 && (
          <select
            aria-label="วันหมดอายุออปชัน"
            value={selectedExpiration ?? ''}
            onChange={(event) => { setOpenStrike(null); onExpirationChange(event.target.value); }}
            disabled={loading}
            className="min-h-11 min-w-0 rounded-[10px] bg-[var(--surface-elevated)] px-3 text-sm text-[var(--text)] disabled:opacity-60"
          >
            <option value="" disabled>เลือกวันหมดอายุ</option>
            {expirations.map((expiration) => (
              <option key={expiration} value={expiration}>{expirationLabel(expiration)}{expiresToday(expiration) ? ' · วันนี้' : ''}</option>
            ))}
          </select>
        )}
      </div>

      {status.state !== 'success' && (
        <div className="flex flex-wrap items-center justify-between gap-3" data-testid={status.state === 'loading' ? undefined : 'options-failure'}>
          <p role="status" className="min-w-0 flex-1 text-sm text-[var(--text-secondary)]" data-testid="options-status">
            {status.state === 'loading' ? status.label : status.state === 'empty' ? OPTIONS_EMPTY_MESSAGE : OPTIONS_FAILURE_MESSAGE}
          </p>
          {status.state === 'error' && (
            <button
              type="button"
              disabled={loading || coolingDown}
              onClick={onRetry}
              data-testid="options-retry"
              className="min-h-11 rounded-[10px] bg-[var(--surface-elevated)] px-4 text-sm disabled:cursor-not-allowed disabled:opacity-50"
            >
              {coolingDown ? `ลองใหม่ใน ${cooldown}s` : 'ลองใหม่'}
            </button>
          )}
        </div>
      )}

      {chain && status.state !== 'error' && (wallsEntitled ? (
        <div className="grid grid-cols-3 gap-3" data-testid="options-key-levels">
          <KeyLevel title="Call Wall" term="callWall" helper="จุดที่ Call OI กระจุกตัวมาก" level={levels?.callWall ?? null} price={price} currency={currency} showOi align="start" />
          <KeyLevel title="Max Pain" term="maxPain" helper="ค่าคำนวณจาก OI ของวันหมดอายุที่เลือก" level={levels?.maxPain ?? null} price={price} currency={currency} />
          <KeyLevel title="Put Wall" term="putWall" helper="จุดที่ Put OI กระจุกตัวมาก" level={levels?.putWall ?? null} price={price} currency={currency} showOi />
        </div>
      ) : (
        <div className="space-y-2" data-testid="options-key-levels">
          <p className="text-sm text-[var(--text-secondary)]">Call Wall, Max Pain, Put Wall</p>
          <LockedNotice capability="options.analytics.walls" source="chart.options-walls" />
        </div>
      ))}

      {chain && rows.length > 0 && (
        <div>
          <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] px-2 pb-1 text-[13px]" data-testid="options-table-head">
            <span className="text-[color-mix(in_srgb,#4a9fd1_70%,var(--text))]">Call ค้าง</span>
            <span className="text-[var(--text-secondary)]">Strike</span>
            <span className="text-right text-[color-mix(in_srgb,#d9952f_70%,var(--text))]">Put ค้าง</span>
          </div>
          <ul className="space-y-[3px]">
            {rows.map((row, index) => (
              <li key={row.strike}>
                {index === priceSlot && priceMark}
                <StrikeButton row={row} largest={largest} strikeWidth={strikeWidth} currency={currency} open={openStrike === row.strike} onToggle={() => setOpenStrike(openStrike === row.strike ? null : row.strike)} />
                {openStrike === row.strike && <ContractDetail row={row} spot={price ?? chain.spot} currency={currency} greeksEntitled={greeksEntitled} />}
              </li>
            ))}
            {priceSlot === -1 && <li>{priceMark}</li>}
          </ul>
          <div className="mt-4 flex items-center gap-1.5 text-[13px] text-[var(--text-secondary)]">
            แถบยาวคือสัญญาค้างเยอะ แตะแถวเพื่อดูสัญญา <InfoHint term="openInterest" align="end" />
          </div>
        </div>
      )}
    </div>
  );
}

/** One level: its name, its price and how far away it is. The rest is behind ⓘ. */
function KeyLevel({ title, term, helper, level, price, currency, showOi = false, align = 'end' }: {
  title: string;
  term: 'callWall' | 'putWall' | 'maxPain';
  helper: string;
  level: OptionsLevel | null;
  price: number | null;
  currency: string;
  showOi?: boolean;
  align?: 'start' | 'end';
}) {
  const away = level && price ? distancePct(level.price, price) : null;
  const shown = level ? strikePrice(level.price, currency) : '—';
  return (
    <div className="min-w-0" data-testid={`options-level-${title.toLowerCase().replace(' ', '-')}`}>
      <div className="flex items-center gap-1 whitespace-nowrap text-sm text-[var(--text-secondary)]">
        {title}
        <DetailPopover triggerLabel={`ดูคำอธิบาย ${title}`} title={title} align={align}>
          <div className="mt-2 space-y-2 whitespace-normal text-[13px] leading-relaxed text-[var(--text-secondary)]">
            <p>{GLOSSARY[term].what}</p>
            <p>{helper}</p>
            {showOi && <p>OI {value(level?.rawOI, 0)}</p>}
            {away != null && Math.abs(away) > OPTIONS_MAX_DISTANCE_PCT && <p>อยู่ห่างราคาเกิน {OPTIONS_MAX_DISTANCE_PCT}% จึงไม่ขีดเส้นบนกราฟ</p>}
          </div>
        </DetailPopover>
      </div>
      <div className={`font-semibold leading-snug tabular-nums ${shown.length > 7 ? 'text-lg' : 'text-2xl'}`}>{shown}</div>
      {away != null && (
        <div className="text-[13px] text-[var(--text-muted)]">
          {Math.abs(away) < 0.05 ? 'เท่าราคา' : `${away > 0 ? 'สูงกว่า' : 'ต่ำกว่า'} ${distanceText(away)}`}
        </div>
      )}
    </div>
  );
}

function StrikeButton({ row, largest, strikeWidth, currency, open, onToggle }: {
  row: StrikeRow;
  largest: number;
  strikeWidth: string;
  currency: string;
  open: boolean;
  onToggle(): void;
}) {
  const bar = (contract: OptionContract | null, color: string) => (
    <span
      aria-hidden="true"
      className="h-4 rounded-[3px]"
      style={{ width: contract?.openInterest ? `${Math.max(3, (contract.openInterest / largest) * 100)}%` : 0, backgroundColor: color }}
    />
  );
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-label={`strike ${row.strike} · Call ${value(row.call?.openInterest, 0)} · Put ${value(row.put?.openInterest, 0)}`}
      onClick={onToggle}
      data-testid={`options-strike-${row.strike}`}
      className={`grid h-11 w-full grid-cols-[58px_minmax(0,1fr)_auto_minmax(0,1fr)_58px] items-center rounded-md px-2 text-sm tabular-nums focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)] lg:h-[34px] lg:min-h-0 ${open ? 'bg-[var(--surface-selected)]' : 'bg-[var(--surface-elevated)] hover:bg-[var(--surface-hover)]'}`}
    >
      <span className="text-left">{contracts(row.call)}</span>
      <span className="flex justify-end">{bar(row.call, CALL_COLOR)}</span>
      <span className="text-center font-semibold" style={{ width: strikeWidth }}>{strikePrice(row.strike, currency)}</span>
      <span className="flex">{bar(row.put, PUT_COLOR)}</span>
      <span className="text-right">{contracts(row.put)}</span>
    </button>
  );
}

const millions = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 });

function contracts(contract: OptionContract | null): string {
  const open = contract?.openInterest;
  return open != null && open >= 1_000_000 ? millions.format(open) : value(open, 0);
}

/** Both contracts of one strike, side by side, under the row that opened them. */
function ContractDetail({ row, spot, currency, greeksEntitled }: { row: StrikeRow; spot: number; currency: string; greeksEntitled: boolean }) {
  const any = row.call ?? row.put;
  if (!any) return null;
  const cost = (input: number | null) => (input == null ? '—' : `${currency}${value(input, 2)}`);
  const line = (label: string, read: (contract: OptionContract) => string, term?: GlossaryTermId, testId = label.toLowerCase()): ReactNode => (
    <tr data-testid={`option-metric-${testId}`}>
      <th scope="row" className="py-1 text-left font-normal text-[var(--text-secondary)]">
        <span className="inline-flex items-center gap-1">{label}{term && <InfoHint term={term} />}</span>
      </th>
      {[row.call, row.put].map((contract, index) => (
        <td key={index} className="py-1 pl-2 text-right tabular-nums">{contract ? read(contract) : '—'}</td>
      ))}
    </tr>
  );
  return (
    <div className="px-2 pb-4 pt-2 text-[13px]" data-testid="options-contract-detail" role="region" aria-label={`รายละเอียดสัญญาออปชัน strike ${row.strike}`}>
      <p className="text-[var(--text-secondary)]">หมดอายุ {expirationLabel(any.expiration)} · DTE {daysToExpiration(any.expiration)}</p>
      <table className="mt-1 w-full table-fixed">
        <thead>
          <tr className="text-right">
            <td />
            <th scope="col" className="py-1 font-semibold">Call</th>
            <th scope="col" className="py-1 font-semibold">Put</th>
          </tr>
        </thead>
        <tbody>
          {line('Bid', (contract) => cost(contract.bid))}
          {line('Ask', (contract) => cost(contract.ask))}
          {line('Last', (contract) => cost(contract.last))}
          {line('Mark', (contract) => cost(contract.mark))}
          {line('Spread', (contract) => (contract.bid == null || contract.ask == null ? '—' : cost(contract.ask - contract.bid)))}
          {line('Volume', (contract) => value(contract.volume, 0))}
          {line('OI', (contract) => value(contract.openInterest, 0), 'openInterest')}
          {/* Stripped on the server for a reader without them, so "—" would wrongly blame the provider. */}
          {greeksEntitled && <>
            {line('IV', (contract) => (contract.impliedVolatility == null ? '—' : `${value(contract.impliedVolatility * 100, 2)}%`), 'impliedVolatility')}
            {line('Delta', (contract) => value(contract.delta), 'delta')}
            {line('Gamma', (contract) => value(contract.gamma), 'gamma')}
            {line('Theta', (contract) => value(contract.theta), 'theta')}
            {line('Vega', (contract) => value(contract.vega), 'vega')}
            {line('ที่มา IV/Greeks', valuationSource, undefined, 'valuation')}
          </>}
          {line('สถานะ', (contract) => contractMoneyness(contract, spot), undefined, 'moneyness')}
          {line('OI ณ วันที่', (contract) => contract.oiAsOf ?? '—', undefined, 'oi-as-of')}
        </tbody>
      </table>
      {!greeksEntitled && <LockedNotice capability="options.greeks.full" source="chart.options-contract" variant="row" className="mt-2" />}
      <p className="mt-2 text-[var(--text-muted)]">ข้อมูล ณ {formatMarketDataAsOf(any.asOf)}</p>
    </div>
  );
}

export default OptionsLevelsPanel;
