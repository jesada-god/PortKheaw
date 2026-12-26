'use client';

import React, { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowLeft, ChevronDown, RefreshCw } from 'lucide-react';
import { LockedNotice } from '@/src/components/subscription/EntitlementGate';
import { useEntitlement } from '@/src/components/subscription/EntitlementProvider';
import { LockedFeatureButton } from '@/src/components/subscription/LockedFeatureButton';
import { KheawLoadingBoundary } from '@/src/components/ui/KheawLoadingBoundary';
import { useAppVisible } from '@/src/hooks/useAppVisible';
import {
  calculateAtmIv,
  calculateExpectedMove,
  calculateOiConcentration,
  type OiConcentrationLevel,
} from '@/src/lib/market-data/options/analytics';
import type { MarketTimestampKind, OptionContract, OptionsChain, OptionsExpirations } from '@/src/lib/market-data/options/contracts';
import { MarketTracer } from '@/src/lib/market-data/realtime';
import { exchangeSessionDate, US_EQUITY_TIMEZONE } from '@/src/lib/market-data/session';
import { formatBangkokDateTime, formatThaiDateOnly } from '@/src/lib/presentation/datetime';
import type { StrikeLine } from '@/src/lib/analytics/chart-layers/strike-lines';
import { toggleDrawnLines, useDrawnLines } from '@/src/lib/stock-detail/drawn-lines';
import type { MarketDataLabel } from '@/src/lib/stock-detail/market-source';
import {
  activityMetrics,
  buildStrikeRows,
  chainNotice,
  compactCount,
  contractFigures,
  defaultExpiration,
  daysBetween,
  expirationLabel,
  formatDollars,
  formatMoney,
  formatNumber,
  formatPercent,
  greekMetrics,
  hasAnyGreek,
  isOutsideExpectedMove,
  moneyness,
  nearestStrikeRows,
  priceMetrics,
  strikeDistancePercent,
  UNAVAILABLE,
  WIDE_SPREAD_PERCENT,
  type StrikeRow,
} from '@/src/lib/stock-detail/options-chain-view';
import {
  DEFAULT_EXPIRATIONS_COOLDOWN_MS,
  OPTIONS_CHAIN_RATE_LIMIT_COOLDOWN_MS,
  optionsChainCoordinator,
  optionsExpirationsCoordinator,
} from '@/src/lib/stock-detail/options-source';
import { buildOptionPurchaseQuote, type OptionPurchaseQuoteSnapshot } from '@/src/lib/portfolio/options/purchase';
import { OptionPortfolioSheet } from './OptionPortfolioSheet';
import styles from './analysis.module.css';

const optionsTracer = new MarketTracer();

/** This date has nothing to show, as opposed to a request worth trying again. */
const hasNoContracts = (failure: { reason: string; retryable: boolean } | null) => failure !== null && !failure.retryable
  && ['chain-unavailable', 'insufficient-coverage', 'expired-expiration'].includes(failure.reason);

type Side = 'call' | 'put';
const STRIKE_RANGES = [5, 10, 20, 50] as const;
/** Strikes shown before the reader asks for more. */
const NEAR_STRIKES = 5;
/** Below this share of filled fields the chain is only a rough guide. */
const LOW_COMPLETENESS = 0.5;
/** How many expiries the page may skip by itself when one comes back empty. */
const MAX_AUTO_SKIPS = 3;

const MONEYNESS_COPY = {
  ITM: 'ITM · ใช้สิทธิตอนนี้ได้กำไรส่วนต่าง',
  ATM: 'ATM · ใกล้ราคาหุ้น',
  OTM: 'OTM · ใช้สิทธิตอนนี้ยังไม่ได้อะไร',
} as const;

const CHAIN_STATUS_COPY = {
  live: 'ข้อมูลสด',
  delayed: 'ข้อมูลล่าช้า',
  cached: 'ข้อมูลที่บันทึกไว้',
  stale: 'ข้อมูลเก่ากว่าปกติ',
} as const;

/** The stock price's own state, which is separate from the contracts'. */
const UNDERLYING_COPY: Readonly<Record<string, string>> = {
  'REAL-TIME': 'ราคาสด',
  DELAYED: 'ราคาล่าช้า',
  CACHED: 'ราคาที่บันทึกไว้',
  STALE: 'ราคาเก่ากว่าปกติ',
  'END-OF-DAY': 'ราคาปิดตลาด',
};

const TIMESTAMP_COPY = {
  exchange: 'ราคา ณ',
  provider: 'ข้อมูล ณ',
  receipt: 'รับเมื่อ',
} as const satisfies Record<MarketTimestampKind, string>;

function DataStamp({ status, delayedMinutes, asOf, timestampKind }: {
  status: OptionsChain['status'] | undefined;
  delayedMinutes: number | null | undefined;
  asOf: string | undefined;
  timestampKind: MarketTimestampKind | undefined;
}) {
  if (!status || !asOf) return null;
  const delay = status === 'delayed' && delayedMinutes ? ` ${delayedMinutes} นาที` : '';
  return <p>{CHAIN_STATUS_COPY[status]}{delay} · {TIMESTAMP_COPY[timestampKind ?? 'receipt']} {formatBangkokDateTime(asOf)}</p>;
}

/** "สูงกว่า 3.0%": where a strike stands against the stock price. */
function distanceText(strike: number, spot: number): string {
  const distance = strikeDistancePercent(strike, spot);
  if (distance === null) return UNAVAILABLE;
  if (Math.abs(distance) < 0.05) return 'เท่าราคาหุ้น';
  return `${distance > 0 ? 'สูงกว่า' : 'ต่ำกว่า'} ${Math.abs(distance).toFixed(1)}%`;
}

const SpotLine = ({ spot }: { spot: number }) => (
  <p className={styles.spot} data-testid="options-spot-line">ราคาหุ้น {formatDollars(spot)}</p>
);

interface RowActions {
  onOpen: (contract: OptionContract) => void;
  onAdd: (contract: OptionContract) => void;
  onStrike: (contract: OptionContract) => void;
  /** Ids of the lines on the chart now; pressing one again takes it off. */
  drawn: ReadonlySet<string>;
}

function StrikeRowView({ row, side, spot, outsideExpectedMove, greeksEntitled, expanded, onToggle, ...actions }: RowActions & {
  row: StrikeRow;
  side: Side;
  spot: number;
  outsideExpectedMove: boolean;
  greeksEntitled: boolean;
  expanded: boolean;
  onToggle: () => void;
}) {
  const contract = row[side];
  const place = (
    <span className="min-w-0">
      <span className="block text-[19px] font-semibold leading-6">{formatMoney(row.strike)}</span>
      <span className="block text-[13px] leading-5 text-[var(--a-ink-3)]">
        {distanceText(row.strike, spot)}{outsideExpectedMove ? ' · นอกช่วงที่ตลาดคาด' : ''}
      </span>
    </span>
  );
  return (
    <article data-testid="options-strike-row" aria-label={`Strike ${row.strike}`} className={styles.strike}>
      {contract ? (
        <button type="button" aria-expanded={expanded} onClick={onToggle} className={styles.strikeButton}>
          {place}
          <span className="flex flex-none items-center gap-2 text-lg">
            {formatDollars(contractFigures(contract).cost)}
            <ChevronDown aria-hidden="true" size={18} className={`text-[var(--a-ink-3)] ${expanded ? 'rotate-180' : ''}`} />
          </span>
        </button>
      ) : (
        <div className={styles.strikeButton} data-testid={`option-cell-${side}-empty`}>
          {place}
          <span className="pr-[26px] text-lg text-[var(--a-ink-3)]" aria-hidden="true">{UNAVAILABLE}</span>
          <span className="sr-only">{`ไม่มีสัญญา ${side === 'call' ? 'Call' : 'Put'} ที่ราคานี้`}</span>
        </div>
      )}
      {contract && expanded ? <ContractPanel contract={contract} spot={spot} greeksEntitled={greeksEntitled} {...actions} /> : null}
    </article>
  );
}

function ContractPanel({ contract, spot, greeksEntitled, onOpen, onAdd, onStrike, drawn }: RowActions & {
  contract: OptionContract;
  spot: number;
  greeksEntitled: boolean;
}) {
  const [bid, ask, ...prices] = priceMetrics(contract);
  const { breakEven, spreadPercent } = contractFigures(contract);
  const wide = spreadPercent !== null && spreadPercent > WIDE_SPREAD_PERCENT;
  const dollars = (value: string) => value === UNAVAILABLE ? value : `$${value}`;
  const deep = [...prices, ...activityMetrics(contract, spot), ...(greeksEntitled ? greekMetrics(contract) : [])];
  const isDrawn = drawn.has(`option:${contract.contractSymbol}`);
  return (
    <div className={styles.panel} data-testid={`option-cell-${contract.type}`}>
      <dl className={styles.facts}>
        <div><dt>คุ้มทุนวันหมดอายุ</dt><dd>{formatDollars(breakEven)}</dd></div>
        <div><dt>ราคาซื้อ / ขาย (Ask / Bid)</dt><dd>{dollars(ask.value)} / {dollars(bid.value)}</dd></div>
        <div>
          <dt>ส่วนต่างซื้อขาย</dt>
          <dd className={wide ? 'text-[var(--a-warn)]' : ''} data-testid="option-spread">
            {spreadPercent === null ? UNAVAILABLE : `${spreadPercent.toFixed(1)}% ${wide ? 'กว้าง' : 'ปกติ'}`}
          </dd>
        </div>
      </dl>
      <details className={styles.disclosure}>
        <summary>ค่าเชิงลึก <ChevronDown aria-hidden="true" size={18} /></summary>
        <dl className={styles.facts} data-testid="option-deep-values">
          {deep.map((metric) => <div key={metric.key}><dt>{metric.title}</dt><dd>{metric.value}</dd></div>)}
          <div><dt>สถานะ</dt><dd>{MONEYNESS_COPY[moneyness(contract, spot)]}</dd></div>
          <div><dt>รหัสสัญญา</dt><dd data-testid="option-contract-symbol" className="text-[13px]">{contract.contractSymbol}</dd></div>
        </dl>
        {greeksEntitled ? null : (
          <div data-testid="options-greeks-locked"><LockedNotice capability="options.greeks.full" source="analysis.chain-greeks" /></div>
        )}
      </details>
      <button type="button" onClick={() => onOpen(contract)} className={`${styles.primary} mt-2`}>ลองจำลองกำไร–ขาดทุน</button>
      <div className="mt-2 grid grid-cols-2 gap-2">
        <LockedFeatureButton
          capability="portfolio.options.create"
          source={`analysis.options-chain-add-${contract.type}`}
          onActivate={() => onAdd(contract)}
          className={styles.quiet}
          data-testid={`option-add-to-portfolio-${contract.type}`}
        >
          เพิ่มเข้าพอร์ต
        </LockedFeatureButton>
        <button type="button" onClick={() => onStrike(contract)} className={styles.quiet}>
          <span aria-live="polite">{isDrawn ? 'ตีเส้นแล้ว ✓' : 'ตีเส้นในกราฟ'}</span>
        </button>
      </div>
      {isDrawn ? <DrawnNote /> : null}
    </div>
  );
}

/** One strike per row, cheapest strike first, with the stock price between its neighbours. */
function StrikeList({ rows, side, spot, expectedMove, greeksEntitled, ...actions }: RowActions & {
  rows: StrikeRow[];
  side: Side;
  spot: number;
  expectedMove?: { lower: number | null; upper: number | null };
  greeksEntitled: boolean;
}) {
  const [openStrike, setOpenStrike] = useState<number | null>(null);
  const above = rows.findIndex((row) => row.strike > spot);
  return (
    <div data-testid="options-strike-list">
      {rows.map((row, index) => (
        <Fragment key={row.strike}>
          {index === above ? <SpotLine spot={spot} /> : null}
          <StrikeRowView
            row={row}
            side={side}
            spot={spot}
            outsideExpectedMove={isOutsideExpectedMove(row.strike, expectedMove)}
            greeksEntitled={greeksEntitled}
            expanded={openStrike === row.strike}
            onToggle={() => setOpenStrike((current) => current === row.strike ? null : row.strike)}
            {...actions}
          />
        </Fragment>
      ))}
      {above === -1 ? <SpotLine spot={spot} /> : null}
    </div>
  );
}

/** Call and Put open interest on one scale, highest price on top. */
function DrawnNote() {
  return <p className={`${styles.small} mt-2`}>ดูเส้นได้ที่แท็บกราฟ › ออปชัน · แตะซ้ำเพื่อเอาออก</p>;
}

function OiConcentration({ levels, spot, drawn, onLine }: {
  levels: OiConcentrationLevel[];
  spot: number;
  drawn: ReadonlySet<string>;
  onLine: (level: OiConcentrationLevel) => void;
}) {
  const [openSymbol, setOpenSymbol] = useState<string | null>(null);
  const sorted = [...levels].sort((left, right) => right.strike - left.strike || left.type.localeCompare(right.type));
  const most = Math.max(0, ...sorted.map((level) => level.openInterest ?? 0));
  const below = sorted.findIndex((level) => level.strike < spot);
  return (
    <div className="mt-3" data-testid="options-oi">
      {sorted.map((level, index) => {
        const open = openSymbol === level.contractSymbol;
        const side = level.type === 'call' ? 'Call' : 'Put';
        return (
          <Fragment key={level.contractSymbol}>
            {index === below ? <SpotLine spot={spot} /> : null}
            <button
              type="button"
              aria-expanded={open}
              aria-label={`${side} ที่ ${formatMoney(level.strike)} คงค้าง ${formatNumber(level.openInterest, 0)} สัญญา`}
              onClick={() => setOpenSymbol(open ? null : level.contractSymbol)}
              className={styles.oiRow}
            >
              <span className="text-[var(--a-ink-2)]">{sorted[index - 1]?.strike === level.strike ? '' : formatMoney(level.strike)}</span>
              <span
                className={styles.oiBar}
                style={{
                  width: `${most > 0 ? ((level.openInterest ?? 0) / most) * 100 : 0}%`,
                  background: level.type === 'call' ? 'var(--a-main)' : 'var(--a-put)',
                }}
              />
              <span className="text-right text-[var(--a-ink-2)]">{compactCount(level.openInterest)}</span>
            </button>
            {open ? (
              <div className={styles.panel}>
                <dl className={styles.facts}>
                  <div><dt>{side} คงค้าง (OI)</dt><dd>{formatNumber(level.openInterest, 0)}</dd></div>
                  <div><dt>ซื้อขายวันนี้ (Volume)</dt><dd>{formatNumber(level.volume, 0)}</dd></div>
                  <div><dt>ห่างจากราคาหุ้น</dt><dd>{formatDollars(level.distance)}</dd></div>
                  <div><dt>คะแนนความกระจุก (Score)</dt><dd>{formatNumber(level.score)}</dd></div>
                </dl>
                <button type="button" onClick={() => onLine(level)} className={styles.quiet}>
                  <span aria-live="polite">{drawn.has(`oi:${level.contractSymbol}`) ? 'เพิ่มลงกราฟแล้ว ✓' : 'เพิ่มลงกราฟ'}</span>
                </button>
                {drawn.has(`oi:${level.contractSymbol}`) ? <DrawnNote /> : null}
              </div>
            ) : null}
          </Fragment>
        );
      })}
      {below === -1 ? <SpotLine spot={spot} /> : null}
    </div>
  );
}

/** The stock has no option dates at all: an answer, not a failure. */
const NO_OPTIONS = 'no-expirations';
/** Asking again cannot change these. */
const FINAL_ERRORS: ReadonlySet<string> = new Set([NO_OPTIONS, 'forbidden', 'entitlement-required', 'subscription-required', 'unsupported', 'provider-not-configured']);

/**
 * An entitlement refusal is a permanent, account-level fact and must never be
 * phrased as a transient hiccup — the user would keep retrying something that
 * cannot succeed. It stays free of plan/API detail: production copy states the
 * limitation, not the vendor's pricing tier.
 */
const ENTITLEMENT_LABEL = 'ผู้ให้บริการปัจจุบันไม่รองรับข้อมูลออปชันสำหรับบัญชีนี้';

function errorLabel(code: string | undefined): string {
  if (code === 'forbidden' || code === 'entitlement-required') return ENTITLEMENT_LABEL;
  if (code === 'rate-limited') return 'ข้อมูลออปชันถูกจำกัดชั่วคราว กรุณาลองใหม่ภายหลัง';
  if (code === 'provider-not-configured') return 'ยังไม่ได้ตั้งค่าผู้ให้บริการ Options';
  if (code === 'unsupported') return ENTITLEMENT_LABEL;
  if (code === 'offline') return 'ออฟไลน์อยู่ ต่ออินเทอร์เน็ตแล้วลองใหม่';
  return 'โหลดข้อมูลออปชันไม่สำเร็จ';
}

export function optionsPanelErrorLabel(code: string | undefined, cooldownSeconds: number): string {
  if (code === 'rate-limited') {
    return cooldownSeconds > 0
      ? `ข้อมูลออปชันถูกจำกัดชั่วคราว · ลองใหม่ใน ${cooldownSeconds} วินาที`
      : 'ข้อมูลออปชันถูกจำกัดชั่วคราว · ลองใหม่อีกครั้ง';
  }
  if (code === NO_OPTIONS) return 'หุ้นนี้ไม่มีออปชันให้ดู';
  return errorLabel(code);
}

export function optionsPanelRetrySeconds(
  code: string | undefined,
  retryAfterSeconds: number | null | undefined,
  fallbackCooldownMs: number,
): number {
  if (retryAfterSeconds !== null && retryAfterSeconds !== undefined && retryAfterSeconds > 0) {
    return retryAfterSeconds;
  }
  return code === 'rate-limited' ? Math.ceil(fallbackCooldownMs / 1_000) : 0;
}

export function OptionsChainPanel({ symbol, acceptedPrice, underlyingLabel, now: pageNow, marketClosed = false, onBack }: {
  symbol: string;
  acceptedPrice: number | null;
  underlyingLabel: MarketDataLabel | null;
  /** The page's exchange clock, for counting days to each expiry. */
  now: string;
  marketClosed?: boolean;
  onBack: () => void;
}) {
  const router = useRouter();
  // Visible is enough: a page beside another window is being read without holding focus.
  const appVisible = useAppVisible();
  const { can } = useEntitlement();
  /*
   * Reading the ledger at all is a Pro capability, and the three analytics on
   * top of it are Elite. `chainEntitled` gates the LOADER, so a Basic reader
   * issues no expirations request, no chain request and holds no contract.
   */
  const chainEntitled = can('options.chain.basic');
  const advancedEntitled = can('options.chain.advanced');
  const greeksEntitled = can('options.greeks.full');
  const expectedMoveEntitled = can('options.expected_move');
  const [expirations, setExpirations] = useState<OptionsExpirations | null>(null);
  const [expiration, setExpiration] = useState('');
  const [chain, setChain] = useState<OptionsChain | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<{ code?: string; message: string } | null>(null);
  const [strikeRange, setStrikeRange] = useState(20);
  const [showMore, setShowMore] = useState(false);
  const [side, setSide] = useState<Side>('call');
  const drawnLines = useDrawnLines(symbol, pageNow);
  const drawn = useMemo<ReadonlySet<string>>(() => new Set(drawnLines.map((line) => line.id)), [drawnLines]);
  const [cooldownUntil, setCooldownUntil] = useState(0);
  const [now, setNow] = useState(0);
  const [saveData] = useState(() => typeof navigator !== 'undefined' && Boolean((navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData));
  const [userStarted, setUserStarted] = useState(false);
  const [portfolioQuote, setPortfolioQuote] = useState<OptionPurchaseQuoteSnapshot | null>(null);
  const generation = useRef(0);
  /** Once the reader picks a date, the page never moves off it by itself. */
  const userPicked = useRef(false);
  const autoSkips = useRef(0);
  const today = exchangeSessionDate(pageNow, US_EQUITY_TIMEZONE) ?? pageNow.slice(0, 10);
  // The expected range counts its days from the UTC date, which turns over before New York's.
  const rangeDay = pageNow.slice(0, 10) > today ? pageNow.slice(0, 10) : today;

  useEffect(() => {
    if (!cooldownUntil) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [cooldownUntil]);

  const requestExpirations = useCallback(async () => {
    if (!navigator.onLine) { setError({ code: 'offline', message: 'ออฟไลน์อยู่' }); return; }
    const requestGeneration = ++generation.current;
    setLoading(true); setError(null);
    try {
      const outcome = await optionsExpirationsCoordinator.load(symbol);
      if (!outcome.ok) {
        const retry = optionsPanelRetrySeconds(
          outcome.classification?.reason,
          outcome.retryAfterSeconds,
          DEFAULT_EXPIRATIONS_COOLDOWN_MS,
        );
        if (retry > 0) { const deadline = Date.now() + retry * 1_000; setNow(Date.now()); setCooldownUntil(deadline); }
        throw Object.assign(new Error(errorLabel(outcome.classification?.reason)), { code: outcome.classification?.reason });
      }
      if (generation.current !== requestGeneration) return;
      if (!outcome.data) throw Object.assign(new Error('Expiration response validation failed'), { code: 'invalid-response' });
      setExpirations(outcome.data);
      setExpiration((current) => outcome.expirations.includes(current) ? current : defaultExpiration(outcome.expirations, rangeDay));
      if (!outcome.expirations.length) setError({ code: NO_OPTIONS, message: 'ไม่พบวันหมดอายุ' });
    } catch (cause) {
      if (generation.current !== requestGeneration) return;
      setExpirations(null); setChain(null);
      setError({ code: (cause as { code?: string }).code, message: cause instanceof Error ? cause.message : 'Options expirations unavailable' });
    } finally { if (generation.current === requestGeneration) setLoading(false); }
  }, [symbol, rangeDay]);

  const skipEmptyExpiration = useCallback((empty: string): boolean => {
    if (userPicked.current || autoSkips.current >= MAX_AUTO_SKIPS) return false;
    const next = [...(expirations?.expirations ?? [])].sort().find((value) => value > empty);
    if (!next) return false;
    autoSkips.current += 1;
    setExpiration(next);
    return true;
  }, [expirations]);

  const requestChain = useCallback(async (targetExpiration: string, force = false) => {
    if (!targetExpiration || (!force && Date.now() < cooldownUntil)) return;
    if (!navigator.onLine) { setError({ code: 'offline', message: 'ออฟไลน์อยู่' }); return; }
    const requestGeneration = ++generation.current;
    setLoading(true); setError(null); setChain(null);
    try {
      // This ledger never consumes Options Walls. Keep that Elite-only request
      // out of this path so a Pro reader receives the chain without generating
      // a predictable Walls refusal (the chart owns the Walls consumer).
      if (force && !optionsChainCoordinator.reset(symbol, targetExpiration, false)) return;
      const outcome = await optionsChainCoordinator.load(
        symbol,
        targetExpiration,
        acceptedPrice,
        { wallsEntitled: false },
      );
      if (!outcome.ok || !outcome.chain) {
        if (generation.current === requestGeneration && hasNoContracts(outcome.classification) && skipEmptyExpiration(targetExpiration)) return;
        const retry = optionsPanelRetrySeconds(
          outcome.classification?.reason,
          outcome.retryAfterSeconds,
          OPTIONS_CHAIN_RATE_LIMIT_COOLDOWN_MS,
        );
        if (retry > 0) { const deadline = Date.now() + retry * 1_000; setNow(Date.now()); setCooldownUntil(deadline); }
        throw Object.assign(new Error(errorLabel(outcome.classification?.reason)), { code: outcome.classification?.reason });
      }
      if (generation.current !== requestGeneration) return;
      if (outcome.chain.calls.length + outcome.chain.puts.length === 0 && skipEmptyExpiration(targetExpiration)) return;
      setChain(outcome.chain); setCooldownUntil(0); setNow(Date.now());
    } catch (cause) {
      if (generation.current !== requestGeneration) return;
      setError({ code: (cause as { code?: string }).code, message: cause instanceof Error ? cause.message : 'Options chain unavailable' });
    } finally { if (generation.current === requestGeneration) setLoading(false); }
  }, [acceptedPrice, cooldownUntil, skipEmptyExpiration, symbol]);

  useEffect(() => {
    if (!chainEntitled || !appVisible || (saveData && !userStarted) || expirations || error) return;
    let cancelled = false;
    queueMicrotask(() => { if (!cancelled) void requestExpirations(); });
    return () => { cancelled = true; };
  }, [chainEntitled, appVisible, error, expirations, requestExpirations, saveData, userStarted]);
  useEffect(() => {
    if (!chainEntitled || !appVisible || !expiration || chain?.expiration === expiration || error) return;
    let cancelled = false;
    queueMicrotask(() => { if (!cancelled) void requestChain(expiration); });
    return () => { cancelled = true; };
  }, [chainEntitled, appVisible, chain?.expiration, error, expiration, now, requestChain]);

  const spot = acceptedPrice !== null && Number.isFinite(acceptedPrice) && acceptedPrice > 0
    ? acceptedPrice
    : null;
  const canonicalChain = useMemo(() => {
    if (!chain || spot === null) return null;
    const underlyingStatus: NonNullable<OptionsChain['underlyingStatus']> = underlyingLabel?.mode === 'REAL-TIME' ? 'live'
      : underlyingLabel?.mode === 'CACHED' ? 'cached'
        : underlyingLabel?.mode === 'STALE' ? 'stale'
          : underlyingLabel?.mode === 'UNAVAILABLE' ? 'unavailable'
            : 'delayed';
    return {
      ...chain,
      spot,
      underlyingProvider: underlyingLabel?.provider ?? chain.underlyingProvider ?? null,
      underlyingAsOf: underlyingLabel?.exchangeTimestamp ?? chain.underlyingAsOf ?? null,
      underlyingStatus,
    };
  }, [chain, spot, underlyingLabel]);
  useEffect(() => {
    if (spot === null || !underlyingLabel) return;
    const exchangeTimestampMs = underlyingLabel.exchangeTimestamp
      ? Date.parse(underlyingLabel.exchangeTimestamp)
      : Number.NaN;
    optionsTracer.trace({
      stage: 'options_underlying_updated', symbol, price: spot,
      exchangeTimestampMs: Number.isFinite(exchangeTimestampMs) ? exchangeTimestampMs : undefined,
    });
  }, [spot, symbol, underlyingLabel]);
  const rows = useMemo(
    () => !canonicalChain ? [] : showMore ? buildStrikeRows(canonicalChain, strikeRange) : nearestStrikeRows(canonicalChain, NEAR_STRIKES),
    [canonicalChain, showMore, strikeRange],
  );
  const analytics = useMemo(() => canonicalChain ? {
    atm: calculateAtmIv(canonicalChain),
    expectedMove: calculateExpectedMove(canonicalChain),
    oi: calculateOiConcentration(canonicalChain),
  } : null, [canonicalChain]);
  /** Alpaca-shaped chains carry no IV/Greeks at all; say so once instead of on every row. */
  const greeksMissing = useMemo(
    () => rows.length > 0 && !rows.some((row) => (row.call && hasAnyGreek(row.call)) || (row.put && hasAnyGreek(row.put))),
    [rows],
  );
  const cooldown = Math.max(0, Math.ceil((cooldownUntil - now) / 1_000));
  const noOptions = error?.code === NO_OPTIONS;
  // Also true before the request has left, so the page never reads as "nothing here".
  const waiting = loading || (!error && !chain);
  const retry = () => {
    if (expirations) optionsChainCoordinator.retry(symbol, expiration, false);
    else optionsExpirationsCoordinator.retry(symbol);
    setUserStarted(true); setError(null);
  };
  const displayedError = error ? optionsPanelErrorLabel(error.code, cooldown) : null;

  const toggleChartLines = (...lines: StrikeLine[]) => {
    toggleDrawnLines(symbol, lines, pageNow);
  };
  const addStrike = (contract: OptionContract) => {
    toggleChartLines({ id: `option:${contract.contractSymbol}`, price: contract.strike, label: `${contract.type === 'call' ? 'Call' : 'Put'} ${contract.expiration}`, optionType: contract.type, expiration: contract.expiration, visible: true });
  };
  const addExpectedMove = () => {
    if (!chain || !analytics || analytics.expectedMove.lower === null || analytics.expectedMove.upper === null) return;
    toggleChartLines({ id: `expected-move:${chain.expiration}:lower`, price: analytics.expectedMove.lower, label: `Expected Move lower ${chain.expiration}`, optionType: 'put', expiration: chain.expiration, visible: true }, { id: `expected-move:${chain.expiration}:upper`, price: analytics.expectedMove.upper, label: `Expected Move upper ${chain.expiration}`, optionType: 'call', expiration: chain.expiration, visible: true });
  };
  const openSimulator = (contract: OptionContract) => {
    const query = new URLSearchParams({ symbol, expiration: contract.expiration, contract: contract.contractSymbol });
    if (spot !== null && underlyingLabel) {
      query.set('underlyingPrice', String(spot));
      query.set('underlyingMode', underlyingLabel.mode);
      if (underlyingLabel.exchangeTimestamp) query.set('underlyingAsOf', underlyingLabel.exchangeTimestamp);
    }
    router.push(`/tools/what-if?${query.toString()}`);
  };
  const openPortfolioSheet = (contract: OptionContract) => {
    if (!canonicalChain) return;
    setPortfolioQuote(buildOptionPurchaseQuote(canonicalChain, contract.contractSymbol));
  };
  const closePortfolioSheet = useCallback(() => setPortfolioQuote(null), []);

  const page = (body: React.ReactNode, testId?: string) => (
    <div className={`${styles.root} ${styles.toEnd} ${styles.page} min-h-dvh`} data-testid={testId}>
      <header className="flex min-h-16 items-center gap-1 pl-2 pr-5">
        <button type="button" aria-label="กลับไปบทวิเคราะห์" onClick={onBack} className="flex size-11 flex-none items-center justify-center rounded-full">
          <ArrowLeft aria-hidden="true" size={22} />
        </button>
        <h1 className="min-w-0 flex-1 truncate text-xl font-semibold">ออปชัน {symbol}</h1>
        <p className="flex-none text-lg" data-testid="options-stock-price">{formatDollars(spot)}</p>
      </header>
      {body}
    </div>
  );

  if (!chainEntitled) {
    return page(
      <div className={styles.section}>
        <h2 className="text-2xl font-semibold">ดูราคาออปชันทุกวันหมดอายุ</h2>
        <p className="mb-4 mt-2 text-[15px] leading-7 text-[var(--a-ink-2)]">เห็นราคาใช้สิทธิ (Strike) เงินที่จ่ายต่อสัญญา ปริมาณซื้อขาย และสัญญาคงค้าง</p>
        <LockedNotice capability="options.chain.basic" source="analysis.options-chain" />
      </div>,
      'options-chain-panel-locked',
    );
  }

  if (saveData && !userStarted) {
    return page(
      <div className={styles.section}>
        <h2 className="text-2xl font-semibold">เปิดโหมดประหยัดเน็ตอยู่</h2>
        <p className="mt-2 text-[15px] leading-7 text-[var(--a-ink-2)]">กดปุ่มเมื่อพร้อมโหลดข้อมูลออปชัน</p>
        <button type="button" className={`${styles.primary} mt-5`} onClick={() => { setUserStarted(true); setError(null); }}>โหลดออปชันเชน</button>
      </div>,
    );
  }

  const dates = [...(expirations?.expirations ?? [])].sort();
  const move = analytics?.expectedMove;
  const hasMove = move !== undefined && move.lower !== null && move.upper !== null && move.upper > move.lower;
  const lowData = chain !== null && chain.completeness < LOW_COMPLETENESS;
  const roughDigits = spot !== null && spot >= 100 ? 0 : spot !== null && spot >= 20 ? 1 : 2;
  const rough = (value: number) => `$${Math.max(0, value).toLocaleString('en-US', { minimumFractionDigits: roughDigits, maximumFractionDigits: roughDigits })}`;
  const moveDrawn = chain !== null && drawn.has(`expected-move:${chain.expiration}:upper`);
  const oiLevels = analytics ? [...analytics.oi.calls, ...analytics.oi.puts] : [];
  const warnings = analytics && chain ? [...new Set((advancedEntitled
    ? [...chain.warnings, ...analytics.atm.warnings, ...analytics.oi.warnings]
    : chain.warnings).map(chainNotice))] : [];

  return <>
    {page(<>
      <div className="flex items-center gap-1 pr-2">
        <div className={`${styles.rail} min-w-0 flex-1`} role="group" aria-label="วันหมดอายุออปชัน" data-testid="options-expirations">
          {dates.length ? dates.map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={value === expiration}
              className={styles.pill}
              onClick={() => { userPicked.current = true; setError(null); setExpiration(value); }}
            >
              {expirationLabel(value, today)} · {daysBetween(today, value) === 0 ? 'วันนี้' : `${daysBetween(today, value) ?? UNAVAILABLE} วัน`}
            </button>
          )) : <span className="flex min-h-11 items-center text-[15px] text-[var(--a-ink-3)]">วันหมดอายุ {waiting ? 'กำลังโหลด…' : UNAVAILABLE}</span>}
        </div>
        <button
          type="button"
          aria-label={cooldown ? `โหลดใหม่ได้ในอีก ${cooldown} วินาที` : 'โหลดข้อมูลออปชันใหม่'}
          disabled={loading || cooldown > 0}
          onClick={() => { if (chain) void requestChain(expiration, true); else retry(); }}
          className="flex size-11 flex-none items-center justify-center rounded-full text-[var(--a-ink-2)]"
        >
          {cooldown ? <span className="text-[13px]">{cooldown}s</span> : <RefreshCw aria-hidden="true" size={19} className={loading ? 'motion-safe:animate-spin' : ''} />}
        </button>
      </div>

      {error && (
        <div role={noOptions ? 'status' : 'alert'} className={`${styles.section} pb-0`} data-testid={noOptions ? 'options-none' : 'options-error'}>
          <p className="text-base leading-7">{displayedError}</p>
          <p className={styles.small}>{noOptions ? 'หุ้นบางตัวไม่มีออปชันซื้อขายในตลาด' : 'ไม่ได้ใช้ตัวเลขอื่นมาแทน'}</p>
          {FINAL_ERRORS.has(error.code ?? '') ? null : (
            <button type="button" className={`${styles.secondary} mt-4`} disabled={loading || cooldown > 0} onClick={retry}>ลองใหม่</button>
          )}
        </div>
      )}

      <div className="px-5">
        <KheawLoadingBoundary loading={waiting} ready={Boolean(chain)} message="กำลังโหลดข้อมูลออปชัน" className="mt-6">
          {null}
        </KheawLoadingBoundary>
      </div>

      {chain && spot === null ? (
        <p className={`${styles.section} text-base leading-7`}>ยังไม่มีราคาหุ้น จึงยังเทียบสัญญากับราคาไม่ได้</p>
      ) : null}

      {chain && analytics && spot !== null ? <>
        <section className={styles.section} aria-label="ช่วงราคาที่ตลาดคาด">
          {expectedMoveEntitled ? <>
            <p className="text-[15px] text-[var(--a-ink-2)]">ถึง {expirationLabel(chain.expiration, today)} ตลาดคาดว่าราคาจะอยู่ในช่วง</p>
            <p className="mt-1 text-[32px] font-semibold leading-tight" data-testid="options-expected-range">
              {hasMove ? `${rough(move.lower!)} – ${rough(move.upper!)}` : UNAVAILABLE}
            </p>
            {hasMove ? <>
              <div aria-hidden="true" className="relative mt-5 h-1.5 rounded-full bg-[var(--a-line)]">
                <span className="absolute inset-y-0 left-[12%] right-[12%] rounded-full bg-[var(--a-main)]" />
                <span className="absolute left-1/2 top-1/2 size-[18px] -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-[var(--a-bg)] bg-[var(--a-ink)]" />
              </div>
              <div className="mt-2 flex flex-wrap items-center justify-between gap-x-4">
                <p className="text-[15px] text-[var(--a-ink-2)]">ขึ้นหรือลงราว {formatPercent(move.movePercent, 1)}</p>
                <button type="button" onClick={addExpectedMove} className={styles.link}>
                  <span aria-live="polite">{moveDrawn ? 'ใส่กรอบในกราฟแล้ว ✓' : 'ใส่กรอบในกราฟ'}</span>
                </button>
              </div>
              {moveDrawn ? <DrawnNote /> : null}
            </> : <p className={`${styles.small} mt-1`}>{analytics.atm.dte === 0 ? 'สัญญาหมดอายุวันนี้ จึงไม่เหลือวันให้คำนวณช่วง' : 'วันหมดอายุนี้ไม่มีค่า IV ที่ใช้คำนวณช่วงได้'}</p>}
          </> : <>
            <p className="mb-3 text-[15px] text-[var(--a-ink-2)]">ช่วงราคาที่ตลาดคาดถึงวันหมดอายุ</p>
            <LockedNotice capability="options.expected_move" source="analysis.expected-move" />
          </>}
          {lowData ? <p className={`${styles.warn} mt-2`} data-testid="options-low-completeness">ข้อมูลสัญญามาแค่ {formatPercent(chain.completeness, 0)} ใช้ดูคร่าว ๆ เท่านั้น</p> : null}
          {marketClosed ? <p className={`${styles.warn} mt-1`}>ตลาดปิดอยู่ ราคาอาจเปลี่ยนเมื่อตลาดเปิด</p> : null}

          <details className={`${styles.disclosure} mt-1`} data-testid="options-more-info">
            <summary>ดูที่มาของตัวเลข <ChevronDown aria-hidden="true" size={18} /></summary>
            <dl className={styles.facts}>
              {hasMove && expectedMoveEntitled ? <>
                <div><dt>ช่วงเต็ม (Expected Move)</dt><dd>{formatMoney(move.lower)} – {formatMoney(move.upper)}</dd></div>
                <div><dt>ขึ้นหรือลง</dt><dd>±{formatMoney(move.move)} ({formatPercent(move.movePercent)})</dd></div>
              </> : null}
              {advancedEntitled ? <>
                <div><dt>ATM IV</dt><dd>{formatPercent(analytics.atm.iv)}</dd></div>
                <div><dt>ความมั่นใจของค่า IV (confidence)</dt><dd>{formatNumber(analytics.atm.confidence)}%</dd></div>
                <div><dt>จำนวนสัญญาที่ใช้คิด</dt><dd>{analytics.atm.sampledContracts.length} สัญญา</dd></div>
                <div><dt>สัญญาที่ใช้คิด</dt><dd>{analytics.atm.sampledContracts.map((item) => `${item.type === 'call' ? 'Call' : 'Put'} ${item.strike}`).join(', ') || UNAVAILABLE}</dd></div>
              </> : null}
              <div><dt>เหลือเวลา (DTE)</dt><dd>{analytics.atm.dte} วัน</dd></div>
              <div><dt>วันหมดอายุ</dt><dd>{formatThaiDateOnly(chain.expiration)}</dd></div>
              <div><dt>ความครบของข้อมูล</dt><dd>{formatPercent(chain.completeness, 0)}</dd></div>
            </dl>
            {expectedMoveEntitled ? <p className={`${styles.small} mt-2`}>เป็นช่วงจากสถิติความผันผวน ราคาออกนอกช่วงนี้ได้</p> : null}
            {advancedEntitled ? <p className={`${styles.small} mt-2 break-words`}>คะแนนราคาที่คนถือเยอะคิดจาก OI 55% · Volume 15% · ระยะห่าง 15% · สภาพคล่อง 10% · ความใหม่ 5% ค่าไหนไม่มีจะเฉลี่ยน้ำหนักให้ส่วนที่เหลือ</p> : null}
            {warnings.length ? (
              <ul className={`${styles.small} mt-2 list-disc space-y-1 break-words pl-5`}>
                {warnings.map((warning) => <li key={warning}>{warning}</li>)}
              </ul>
            ) : null}
          </details>
        </section>

        <section className={`${styles.pad} pb-7`} aria-label="ราคาออปชัน">
          <div className={styles.toggle} role="group" aria-label="เลือกฝั่งออปชัน">
            <button type="button" data-side="call" aria-pressed={side === 'call'} onClick={() => setSide('call')}>Call · มองขึ้น</button>
            <button type="button" data-side="put" aria-pressed={side === 'put'} onClick={() => setSide('put')}>Put · มองลง</button>
          </div>
          {showMore ? (
            <div className="mt-3 flex flex-wrap items-center gap-2" role="group" aria-label="ช่วง Strike รอบราคาหุ้น">
              <span className={styles.small}>รอบราคาหุ้น</span>
              {STRIKE_RANGES.map((value) => (
                <button key={value} type="button" aria-pressed={strikeRange === value} onClick={() => setStrikeRange(value)} className={styles.pill}>±{value}%</button>
              ))}
            </div>
          ) : null}
          <div className="mt-4 flex justify-between gap-4 pb-2 text-[13px] text-[var(--a-ink-3)]">
            <span>ราคาใช้สิทธิ (Strike)</span>
            <span className="text-right">จ่ายต่อ 1 สัญญา</span>
          </div>
          {rows.length > 0
            // Keyed by the selection, so a row left open never reopens on another date or side.
            ? <StrikeList key={`${chain.expiration}:${side}`} rows={rows} side={side} spot={spot} expectedMove={expectedMoveEntitled && hasMove ? analytics.expectedMove : undefined} greeksEntitled={greeksEntitled} onOpen={openSimulator} onAdd={openPortfolioSheet} onStrike={addStrike} drawn={drawn} />
            : <p className={`${styles.warn} py-3`}>{showMore ? 'ไม่มีสัญญาในช่วงที่เลือก' : 'ไม่มีสัญญาในวันหมดอายุนี้'}</p>}
          <button type="button" aria-expanded={showMore} onClick={() => setShowMore((shown) => !shown)} className={`${styles.secondary} mt-3`}>
            {showMore ? 'ดูเฉพาะใกล้ราคา' : 'ดู Strike เพิ่ม'}
          </button>
          {greeksEntitled && greeksMissing ? (
            <p className={`${styles.small} mt-3`} data-testid="options-greeks-missing">สัญญาชุดนี้ไม่มีค่า IV และ Greeks มาให้ ช่องที่ว่างจึงแสดงเป็น “{UNAVAILABLE}”</p>
          ) : null}
        </section>

        <section className={`${styles.section} ${styles.alt}`} aria-label="ราคาที่คนถือสัญญาเยอะ">
          <h2 className={styles.h2}>ราคาที่คนถือสัญญาเยอะ</h2>
          {advancedEntitled ? <>
            <p className="mt-1 flex gap-4 text-sm text-[var(--a-ink-2)]">
              <span><span aria-hidden="true" className="text-[var(--a-main)]">■</span> Call</span>
              <span><span aria-hidden="true" className="text-[var(--a-put)]">■</span> Put</span>
            </p>
            {oiLevels.some((level) => level.openInterest !== null)
              ? <OiConcentration
                key={chain.expiration}
                levels={oiLevels}
                spot={spot}
                drawn={drawn}
                onLine={(level) => toggleChartLines({ id: `oi:${level.contractSymbol}`, price: level.strike, label: `${level.type === 'call' ? 'Call' : 'Put'} OI ${chain.expiration}`, optionType: level.type, expiration: chain.expiration, visible: true })}
              />
              : <p className={`${styles.small} mt-3`}>{UNAVAILABLE} ยังไม่มีข้อมูลสัญญาคงค้าง</p>}
            <p className={`${styles.small} mt-3`}>แตะแท่งเพื่อดูรายละเอียด · ไม่ใช่กำแพงราคา</p>
          </> : (
            <div className="mt-3" data-testid="options-oi-concentration-locked">
              <LockedNotice capability="options.chain.advanced" source="analysis.oi-concentration" />
            </div>
          )}
        </section>
      </> : null}

      <footer className={`${styles.pad} ${styles.small} space-y-1 pt-6 text-center`} data-testid="options-footer">
        <DataStamp status={chain?.status ?? expirations?.status} asOf={chain?.asOf ?? expirations?.asOf} timestampKind={chain?.timestampKind ?? expirations?.timestampKind} delayedMinutes={chain?.delayedMinutes ?? expirations?.delayedMinutes} />
        <p data-testid="options-underlying-provenance">
          หุ้น {formatDollars(spot)} · {(underlyingLabel && UNDERLYING_COPY[underlyingLabel.mode]) ?? 'ยังไม่มีสถานะราคา'}
          {underlyingLabel?.exchangeTimestamp ? ` ${formatBangkokDateTime(underlyingLabel.exchangeTimestamp)}` : ''}
        </p>
        <p>เป็นสถิติ ไม่ใช่การรับประกันหรือคำแนะนำซื้อขาย</p>
      </footer>
    </>, 'options-chain-panel')}
    <OptionPortfolioSheet key={portfolioQuote?.contractSymbol ?? 'closed'} quote={portfolioQuote} onClose={closePortfolioSheet} />
  </>;
}
