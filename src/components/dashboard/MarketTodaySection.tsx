import Link from 'next/link';
import { MARKET_STATUS_INPUTS } from '@/src/config/market-status';
import { inputStatusLevel } from '@/src/lib/market-status/presentation';
import {
  OV_MARKET_STATUS_LEVEL,
  OV_REGIME_LEVEL,
  type OvIndexKey,
  type OvIndexReading,
  type OvMarketSnapshot,
} from '@/src/lib/market-overview/types';
import { InstrumentLogo } from '@/src/components/instruments/InstrumentLogo';
import type { StatusLevel } from '@/src/lib/presentation/status';
import { stockDetailHref } from '@/src/lib/instruments/routes';
import { proxyDisclosureTh } from '@/src/lib/overview/market-assets';
import { signedPercent } from '@/src/lib/portfolio/presentation';
import { formatMarketDataAsOf } from '@/src/lib/presentation/datetime';
import { moveOf } from '@/src/lib/presentation/move';
import type { MarketIndexCard } from '@/src/lib/overview/types';
import { cn } from '@/src/utils/cn';

/**
 * ตลาดวันนี้ — one sentence, then one strip.
 *
 * The section used to be three blocks: six index cells, two reading panels
 * ("ทิศทาง" and "เงินรอบตลาด") and a second strip of assets. The two panels
 * answered one question in two boxes, so they are now one Thai sentence, and
 * the two strips are one horizontal row: indices first, then gold, silver,
 * oil and the rest. Every name is printed whole — a cell grows to fit its name
 * rather than cutting it with "…".
 *
 * The colour of a VIX or yield figure still follows the input's polarity
 * (`inputStatusLevel`): a rising VIX is bad news even though the number rose.
 */

const INPUT_BY_KEY = new Map(MARKET_STATUS_INPUTS.map((input) => [input.key, input]));

/** Names short enough to read at a glance; the long Thai label stays in `aria-label`. */
const READING_SHORT_NAME: Readonly<Record<string, string>> = {
  SPX: 'S&P 500',
  NDX: 'Nasdaq 100',
  DJI: 'Dow',
  VIX: 'VIX',
  US10Y: 'บอนด์ 10 ปี',
  DXY: 'ดอลลาร์',
};

const ASSET_SHORT_NAME: Readonly<Record<string, string>> = {
  SPY: 'S&P 500',
  QQQ: 'Nasdaq 100',
  DIA: 'Dow',
  'CL-F': 'น้ำมัน',
};

export function assetShortName(item: Pick<MarketIndexCard, 'symbol' | 'name'>): string {
  return ASSET_SHORT_NAME[item.symbol] ?? item.name;
}

const CELL = 'home-card block min-w-[8.5rem] px-3 py-3';

/* Spelled out, not built from the token name: Tailwind only emits classes it can read. */
const LEVEL_TEXT: Readonly<Record<StatusLevel, string>> = {
  good: 'text-[var(--positive)]',
  neutral: 'text-[var(--flat)]',
  weak: 'text-[var(--caution)]',
  bad: 'text-[var(--negative)]',
  unknown: 'text-[var(--text-muted)]',
};

function levelColor(level: StatusLevel): string {
  return LEVEL_TEXT[level];
}

/** Index levels, in the product's Thai locale, without inventing precision. */
function formatLevel(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—';
  return value.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function assetLevel(percent: number | null): StatusLevel {
  const move = moveOf(percent);
  if (move === 'up') return 'good';
  if (move === 'down') return 'bad';
  return move === 'flat' ? 'neutral' : 'unknown';
}

/**
 * The two readings as one sentence: where the indices point, and how the
 * money around them is behaving. Built only from the snapshot's own words.
 */
export function marketTodaySentence(snapshot: Pick<OvMarketSnapshot, 'status' | 'regime'>): string {
  const direction = snapshot.status === null
    ? 'ยังอ่านทิศทางตลาดหุ้นสหรัฐฯ ไม่ได้'
    : snapshot.status === 'up'
      ? 'ตลาดหุ้นสหรัฐฯ ไปทางบวก'
      : snapshot.status === 'down'
        ? 'ตลาดหุ้นสหรัฐฯ ไปทางลบ'
        : 'ทิศทางตลาดหุ้นสหรัฐฯ ยังไม่ชัด';
  if (snapshot.regime === null) return direction;
  const money = snapshot.regime === 'risk_on'
    ? 'นักลงทุนกล้ารับความเสี่ยง'
    : snapshot.regime === 'risk_off'
      ? 'นักลงทุนหลบความเสี่ยง'
      : 'นักลงทุนยังไม่เทไปทางใด';
  return `${direction} ส่วน${money}`;
}

function sentenceLevel(snapshot: OvMarketSnapshot): StatusLevel {
  if (snapshot.status === null) return 'unknown';
  const direction = OV_MARKET_STATUS_LEVEL[snapshot.status];
  if (snapshot.regime === null) return direction;
  const money = OV_REGIME_LEVEL[snapshot.regime];
  return direction === money ? direction : 'neutral';
}

function StripLink({
  href,
  ariaLabel,
  testId,
  children,
}: {
  href: string;
  ariaLabel: string;
  testId: string;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      aria-label={ariaLabel}
      data-testid={testId}
      /* Space opens it as well as Enter, as on every card that is a link. */
      onKeyDown={(event) => {
        if (event.key !== ' ' && event.key !== 'Spacebar') return;
        event.preventDefault();
        event.currentTarget.click();
      }}
      className={cn(
        CELL,
        'panel-interactive hover:bg-[var(--surface-hover)] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--focus-ring)] active:bg-[var(--surface-selected)]',
      )}
    >
      {children}
    </Link>
  );
}

function CellName({ children, testId }: { children: React.ReactNode; testId?: string }) {
  return (
    <span
      className="block whitespace-nowrap text-[length:var(--text-caption)] font-semibold leading-[var(--leading-thai)] text-[var(--text-secondary)]"
      data-testid={testId}
    >
      {children}
    </span>
  );
}

function CellFigures({ value, percentLabel, level }: {
  value: string;
  percentLabel: string;
  level: StatusLevel;
}) {
  return (
    <>
      <span className="mt-1 block whitespace-nowrap text-[length:var(--text-body)] font-bold leading-[var(--leading-thai)] tabular-nums text-[var(--text)]">
        {value}
      </span>
      <span
        className={cn(
          'block whitespace-nowrap text-[length:var(--text-caption)] font-semibold leading-[var(--leading-thai)] tabular-nums',
          levelColor(level),
        )}
        data-status={level}
      >
        {percentLabel}
      </span>
    </>
  );
}

function ReadingCell({ reading }: { reading: OvIndexReading }) {
  const input = INPUT_BY_KEY.get(reading.key as OvIndexKey);
  const level = inputStatusLevel(
    reading.changePercent,
    input?.polarity ?? 1,
    input?.flatBandPercent ?? 0,
  );
  /*
    No link: these six have no detail page with a price on it yet, and a tile
    that invites a tap and opens an empty page is worse than one that does not.
  */
  return (
    <div className={CELL} data-testid={`market-today-${reading.key}`} aria-label={reading.labelTh}>
      <CellName>{READING_SHORT_NAME[reading.key] ?? reading.labelTh}</CellName>
      {/* When the number is a stand-in for the thing named, the cell says so. */}
      {reading.proxyLabelTh && (
        <span
          className="block whitespace-nowrap text-[length:var(--text-caption)] leading-[var(--leading-thai)] text-[var(--text-muted)]"
          data-testid={`market-today-proxy-${reading.key}`}
        >
          {reading.proxyLabelTh}
        </span>
      )}
      <CellFigures
        value={formatLevel(reading.value)}
        percentLabel={reading.changePercent === null ? 'ยังไม่มีค่า' : signedPercent(reading.changePercent)}
        level={level}
      />
    </div>
  );
}

/**
 * The day as a line, sixteen pixels tall. Coloured the same three ways as the
 * percentage above it, so the two cannot disagree; `aria-hidden` because the
 * percentage has already said it.
 */
function CellSparkline({ values, changePercent, symbol }: {
  values: readonly number[];
  changePercent: number | null;
  symbol: string;
}) {
  if (values.length < 2) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const points = values.map((value, index) => {
    const x = (index / (values.length - 1)) * 100;
    const y = 15 - ((value - min) / span) * 14;
    return `${x},${y}`;
  }).join(' ');
  const move = moveOf(changePercent);
  const stroke = move === 'up' ? 'var(--positive)' : move === 'down' ? 'var(--negative)' : 'var(--text-muted)';
  return (
    <svg
      viewBox="0 0 100 16"
      preserveAspectRatio="none"
      aria-hidden="true"
      focusable="false"
      className="mt-2 block h-4 w-full"
      data-testid={`market-asset-spark-${symbol}`}
    >
      <polyline
        points={points}
        fill="none"
        stroke={stroke}
        strokeWidth="1.5"
        strokeLinejoin="round"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

function AssetCell({ item }: { item: MarketIndexCard }) {
  const disclosure = proxyDisclosureTh(item.proxyLabel);
  return (
    <StripLink
      href={stockDetailHref(item.symbol)}
      ariaLabel={`เปิดรายละเอียด ${item.name} (${item.symbol})`}
      testId={`market-asset-${item.symbol}`}
    >
      <span className="flex items-center gap-1.5">
        <InstrumentLogo
          symbol={item.symbol}
          companyName={item.instrument.companyName}
          logoUrl={item.instrument.logoUrl}
          size={16}
          appearance="plain"
        />
        <CellName testId={`market-asset-${item.symbol}-name`}>{assetShortName(item)}</CellName>
      </span>
      {/*
        "ทองคำ" over a number is a front-month futures contract and "แร่หายาก"
        a fund of miners; a reader comparing either against another quote needs
        to know that. Bitcoin IS the asset and stays unqualified.
      */}
      {disclosure && (
        <span
          className="block whitespace-nowrap text-[length:var(--text-caption)] leading-[var(--leading-thai)] text-[var(--text-muted)]"
          data-testid={`market-asset-proxy-${item.symbol}`}
        >
          {disclosure}
        </span>
      )}
      <CellFigures
        value={formatLevel(item.price)}
        percentLabel={item.changePercent === null ? 'ยังไม่มีค่า' : signedPercent(item.changePercent)}
        level={assetLevel(item.changePercent)}
      />
      <CellSparkline values={item.sparkline} changePercent={item.changePercent} symbol={item.symbol} />
    </StripLink>
  );
}

/**
 * The whole section body: the sentence (when a snapshot arrived), and one
 * scrolling strip holding the six readings followed by every asset the
 * readings do not already state.
 */
export function MarketTodayStrip({
  snapshot,
  assets,
}: {
  snapshot: OvMarketSnapshot | null;
  assets: readonly MarketIndexCard[];
}) {
  const readings = snapshot ? Object.values(snapshot.readings) : [];
  return (
    <div className="min-w-0" data-testid="market-today-strip">
      {snapshot && (
        <p
          className="mb-3 text-[length:var(--text-body)] font-semibold leading-[var(--leading-thai)] text-[var(--text)]"
          data-testid="market-today-sentence"
          data-status={sentenceLevel(snapshot)}
        >
          {marketTodaySentence(snapshot)}
        </p>
      )}
      <div
        className="home-strip bleed-mobile px-[var(--page-gutter)] sm:mx-0 sm:px-0"
        data-testid="market-today-assets"
      >
        {readings.map((reading) => <ReadingCell key={reading.key} reading={reading} />)}
        {assets.map((item) => <AssetCell key={item.symbol} item={item} />)}
      </div>
      {snapshot?.stale && (
        <p className="home-caption mt-2" data-testid="market-today-stale">
          {formatMarketDataAsOf(snapshot.evaluatedAt)} · กำลังอัปเดต
        </p>
      )}
    </div>
  );
}

/** The skeleton, at the height the strip actually occupies. */
export function MarketTodaySkeleton() {
  return (
    <div className="space-y-3" role="status" aria-label="กำลังโหลดภาพรวมตลาด">
      <div className="h-6 w-2/3 animate-pulse rounded-[var(--radius-mark)] bg-[var(--surface)] motion-reduce:animate-none" />
      <div className="flex gap-2 overflow-hidden">
        {[0, 1, 2].map((item) => (
          <div key={item} className="h-[104px] w-[8.5rem] flex-none animate-pulse rounded-[var(--radius-panel)] bg-[var(--surface)] motion-reduce:animate-none" />
        ))}
      </div>
    </div>
  );
}
