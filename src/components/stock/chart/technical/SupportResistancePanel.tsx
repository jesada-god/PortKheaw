'use client';

import type { MouseEvent, ReactNode } from 'react';
import { DetailPopover } from '@/src/components/ui/DetailPopover';
import { InfoHint } from '@/src/components/ui/InfoHint';
import { LockedNotice } from '@/src/components/subscription/EntitlementGate';
import type { VisibleRangeVolumeProfile } from '@/src/lib/analytics/institutional-sr/visible-range-profile';
import type { ConfluenceTag, SRZone, ZoneOrigin, ZoneRole, ZoneTradePlan } from '@/src/lib/analytics/supply-demand';
import { thaiBarDay } from '@/src/lib/analytics/trading-day';
import { ZoneTradePlanCard } from './ZoneTradePlanCard';

/**
 * Shown wherever zone context is. The backtest behind it: 50 US stocks, five
 * sectors, walk-forward with no look-ahead, judged on holdout tickers from 2022
 * against a random day matched on side, width, distance and trend.
 *
 * Re-run on 2026-12-24 with the point-in-time touch statistics: 70.9% bounce
 * against 70.8% for the random day over 16,669 unseen touches, and −0.104 R per
 * trade after costs over 7,467 (95% CI −0.132 to −0.076). Nothing to soften.
 */
export const ZONE_BACKTEST_DISCLAIMER =
  'ผล backtest หุ้นสหรัฐ 50 ตัว (5 เซ็กเตอร์) แบบไม่รู้อนาคต: ราคาเด้งจากโซนบ่อยพอๆ กับวันสุ่มที่มีระยะและความกว้างเท่ากัน '
  + 'และการเทรดตามโซนไม่ทำกำไรหลังหักต้นทุน · ใช้โซนเป็นแผนที่ราคา ไม่ใช่สัญญาณซื้อขาย';

/**
 * S/R Context for one zone: present only when the reader's plan includes it.
 * Deliberately no score: it carried no measurable edge, so it is not shown.
 */
export interface SupplyDemandZoneContext {
  touches: number;
  heldCount: number;
  brokenCount: number;
  /** 1 while the newest test has not played out yet. */
  pendingCount: number;
  holdRatePct: number | null;
  lastTestedDate: string | null;
  confluences: ConfluenceTag[];
  isFresh: boolean;
  mergedCount: number;
}

export interface SupplyDemandRow {
  id: string;
  role: ZoneRole;
  origin: ZoneOrigin;
  rank: number;
  low: number;
  high: number;
  /** Signed % from the edge nearest the accepted price; 0 inside the zone. */
  distancePct: number;
  isFlipped: boolean;
  context: SupplyDemandZoneContext | null;
}

/**
 * The card row for a zone. Without `chart.sr.context` the score, statistics and
 * tags are not copied into the row at all, so nothing withheld reaches the DOM.
 */
export function toSupplyDemandRow(zone: SRZone, contextEntitled: boolean): SupplyDemandRow {
  return {
    id: zone.id,
    role: zone.role,
    origin: zone.origin,
    rank: zone.rank,
    low: zone.low,
    high: zone.high,
    distancePct: zone.distancePct,
    isFlipped: zone.isFlipped,
    context: contextEntitled ? {
      touches: zone.touches,
      heldCount: zone.heldCount,
      brokenCount: zone.brokenCount,
      pendingCount: zone.pendingCount,
      holdRatePct: zone.holdRatePct,
      lastTestedDate: zone.lastTestedDate,
      confluences: zone.confluences,
      isFresh: zone.isFresh,
      mergedCount: zone.mergedCount,
    } : null,
  };
}

export interface SupportResistancePanelProps {
  /** Ordered top → bottom by price: supply (highest first), active, demand. */
  rows: readonly SupplyDemandRow[];
  acceptedPrice: number | null;
  /** Provenance of the accepted price, shown so the panel never implies real-time. */
  priceLabel: string | null;
  basisLabel: string;
  /** Why no zone could be built, when none could. */
  unavailableReason: string | null;
  methodology: string | null;
  currency: string;
  contextEntitled: boolean;
  /** The zone emphasised on the chart; clicking a card toggles it. */
  highlightedId?: string | null;
  onSelectZone?(id: string | null): void;
  /** The long plan read off these zones; shown with S/R Context only. */
  plan?: ZoneTradePlan | null;
  planOnChart?: boolean;
  onTogglePlanOnChart?(next: boolean): void;
}

function money(value: number, currency: string): string {
  return `${currency}${value.toFixed(2)}`;
}

function range(row: Pick<SupplyDemandRow, 'low' | 'high'>, currency: string): string {
  return `${money(row.low, currency)} – ${money(row.high, currency)}`;
}

function signedPercent(value: number): string {
  const sign = value > 0 ? '+' : '';
  return `${sign}${value.toFixed(2)}%`;
}

function thaiDate(iso: string | null): string | null {
  return iso ? thaiBarDay(Date.parse(iso) / 1_000) : null;
}

/** Fewer finished tests than this and a percentage would overstate what is known. */
export const MIN_TESTS_FOR_RATE = 5;

/** "2 จาก 2 ครั้ง" while the sample is small, "5 (71%)" once it is not. */
function holdText(context: SupplyDemandZoneContext): string {
  const finished = context.touches - context.pendingCount;
  if (finished < MIN_TESTS_FOR_RATE || context.holdRatePct == null) return `${context.heldCount} จาก ${finished} ครั้ง`;
  return `${context.heldCount} (${Math.round(context.holdRatePct)}%)`;
}

/** "โซนต้านที่ 1" / "โซนรับที่ 2" / "ราคาอยู่ในโซน". */
export function zoneName(row: Pick<SupplyDemandRow, 'role' | 'rank'>): string {
  if (row.role === 'supply') return `โซนต้านที่ ${row.rank}`;
  if (row.role === 'demand') return `โซนรับที่ ${row.rank}`;
  return 'ราคาอยู่ในโซน';
}

function zoneKind(row: SupplyDemandRow): string {
  if (row.role === 'active') return row.origin === 'demand' ? '(เดิมเป็นโซนรับ)' : '(เดิมเป็นโซนต้าน)';
  if (row.isFlipped) return '(Flip Zone)';
  return row.role === 'supply' ? '(Supply Zone)' : '(Demand Zone)';
}

/**
 * The banner above the list. Price inside a zone wins; otherwise the zone whose
 * facing edge is nearest. It names the zone by its *current* role, so it can
 * never call something above the price a support.
 */
export function zoneAlertText(rows: readonly SupplyDemandRow[], currency: string): string | null {
  const active = rows.find((row) => row.role === 'active');
  if (active) {
    return `ราคากำลังทดสอบ${active.origin === 'demand' ? 'โซนรับ' : 'โซนต้าน'} (${range(active, currency)})`;
  }
  const nearest = rows.reduce<SupplyDemandRow | null>(
    (best, row) => (!best || Math.abs(row.distancePct) < Math.abs(best.distancePct) ? row : best),
    null,
  );
  if (!nearest) return null;
  const lead = Math.abs(nearest.distancePct) <= 2 ? `ราคาใกล้เข้า${zoneName(nearest)}` : `${zoneName(nearest)} ใกล้ที่สุด`;
  return `${lead} (${range(nearest, currency)}) · ห่าง ${signedPercent(nearest.distancePct)}`;
}

/** Hold/break vocabulary for the zone's *current* role. */
function verbs(row: SupplyDemandRow): { hold: string; failure: string } {
  const side = row.role === 'active' ? (row.origin === 'demand' ? 'demand' : 'supply') : row.role;
  return side === 'demand' ? { hold: 'รับอยู่', failure: 'หลุด' } : { hold: 'ต้านอยู่', failure: 'ทะลุ' };
}

export function zoneStatisticsText(row: SupplyDemandRow): string {
  const context = row.context;
  if (!context) return '';
  const last = thaiDate(context.lastTestedDate);
  const prefix = row.isFlipped ? (row.origin === 'demand' ? 'เคยเป็นแนวรับ · ' : 'เคยเป็นแนวต้าน · ') : '';
  if (context.touches === 0) return `${prefix}ยังไม่ถูกทดสอบหลังเกิดโซน`;
  const { hold, failure } = verbs(row);
  const finished = context.touches - context.pendingCount;
  const parts = finished === 0 ? [] : [
    ...(finished >= MIN_TESTS_FOR_RATE ? [`ชน ${finished} ครั้ง`] : []),
    `${hold} ${holdText(context)}`,
    `${failure} ${context.brokenCount}`,
  ];
  return prefix + [
    ...parts,
    ...(context.pendingCount > 0 ? ['กำลังทดสอบอยู่'] : []),
    ...(last ? [`ล่าสุด ${last}`] : []),
  ].join(' · ');
}

export function zoneTagLabels(row: SupplyDemandRow): string[] {
  const context = row.context;
  if (!context) return [];
  const labels: Record<ConfluenceTag, string> = {
    OB: 'Order Block',
    FVG: 'FVG',
    FLIP: row.origin === 'demand' ? 'Broken Support' : 'Broken Resistance',
    VPVR_HVN: 'VPVR HVN',
    POC: 'VPVR POC',
    CALL_WALL: 'ใกล้ Call Wall',
    PUT_WALL: 'ใกล้ Put Wall',
    MAX_PAIN: 'ใกล้ Max Pain',
  };
  return [
    ...(context.isFresh ? ['Fresh'] : []),
    ...context.confluences.map((tag) => labels[tag]),
    ...(context.mergedCount > 1 ? [`ยุบรวม ${context.mergedCount} โซน`] : []),
  ];
}

const ROLE_TONE: Record<ZoneRole, { text: string; border: string; selected: string }> = {
  supply: { text: 'text-rose-300', border: 'border-l-rose-400/70', selected: 'ring-rose-400/60' },
  demand: { text: 'text-emerald-300', border: 'border-l-emerald-400/70', selected: 'ring-emerald-400/60' },
  active: { text: 'text-amber-300', border: 'border-l-amber-400/80', selected: 'ring-amber-400/60' },
};

/** Keeps a click on a nested control (popover, upgrade button) from toggling the row. */
function Isolated({ children }: { children: ReactNode }) {
  return <span onClick={(event: MouseEvent) => event.stopPropagation()}>{children}</span>;
}

/**
 * Supply/Demand zones below the chart, ordered exactly like the chart: highest
 * price on top, the accepted price in the middle, lowest at the bottom. Every
 * figure is measured from the candles on the chart; nothing here predicts where
 * or when price will go.
 */
export function SupportResistancePanel({
  rows,
  acceptedPrice,
  basisLabel,
  unavailableReason,
  methodology,
  currency,
  contextEntitled,
  highlightedId = null,
  onSelectZone,
  plan = null,
  planOnChart = false,
  onTogglePlanOnChart,
}: SupportResistancePanelProps) {
  const above = rows.filter((row) => row.role === 'supply' || row.role === 'active');
  const below = rows.filter((row) => row.role === 'demand');
  const alert = zoneAlertText(rows, currency);

  return (
    <section
      aria-label="โซนรับและโซนต้าน"
      className="border-t border-[#242733] p-3"
      data-testid="support-resistance-panel"
    >
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-1 text-sm font-bold text-white">
          🎯 โซนรับ–ต้าน (Supply / Demand)
          <InfoHint term="support" align="start" />
        </h3>
        <span className="flex items-center gap-1 text-[11px] text-slate-500">
          อ้างอิง {basisLabel}
          <DetailPopover triggerLabel="ดูที่มาของโซนรับ–ต้าน" title="ที่มาของโซนรับ–ต้าน" testId="sr-provenance-trigger">
            <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[11px]">
              <dt className="text-slate-500">อ้างอิงแท่ง</dt><dd className="text-right font-mono text-slate-200">{basisLabel}</dd>
            </dl>
            <p className="mt-2 border-t border-slate-800 pt-2 text-[11px] leading-relaxed text-slate-400">
              {methodology ?? 'โซนคำนวณจากแท่งเทียนที่ปิดแล้วซึ่งกำลังแสดงอยู่บนกราฟ'}
            </p>
          </DetailPopover>
        </span>
      </div>

      {unavailableReason && (
        <p role="status" className="mb-2 rounded-md border border-amber-500/20 bg-amber-400/5 px-2 py-1.5 text-xs text-amber-200" data-testid="sr-unavailable">
          {unavailableReason}
        </p>
      )}

      {alert && (
        <p
          role="status"
          data-testid="sr-nearest"
          className="mb-1.5 rounded-md border border-amber-400/20 bg-amber-400/[.07] px-2 py-1 text-[11px] text-amber-200"
        >
          🔔 {alert}
        </p>
      )}

      <ol className="space-y-1">
        {above.map((row) => (
          <ZoneRow key={row.id} row={row} currency={currency} basisLabel={basisLabel} contextEntitled={contextEntitled} selected={row.id === highlightedId} onSelect={onSelectZone} />
        ))}
        <li
          data-testid="sr-current-price"
          className="flex items-center justify-between gap-2 rounded-md border border-[#D4FF00]/30 bg-[#D4FF00]/[.07] px-2.5 py-1.5"
        >
          <b className="text-xs font-semibold text-[#D4FF00]">ราคาปัจจุบัน</b>
          <span className="font-mono text-sm font-semibold tabular-nums text-[#D4FF00]">
            {acceptedPrice == null ? '—' : money(acceptedPrice, currency)}
          </span>
        </li>
        {below.map((row) => (
          <ZoneRow key={row.id} row={row} currency={currency} basisLabel={basisLabel} contextEntitled={contextEntitled} selected={row.id === highlightedId} onSelect={onSelectZone} />
        ))}
      </ol>

      {contextEntitled && plan && rows.length > 0 && (
        <ZoneTradePlanCard plan={plan} currency={currency} onChart={planOnChart} onToggleChart={onTogglePlanOnChart} />
      )}

      {rows.length > 0 && (
        <p
          className="mt-1.5 rounded-md border border-slate-700/60 bg-slate-900/40 px-2 py-1 text-[10px] leading-relaxed text-slate-400"
          data-testid="sr-backtest-disclaimer"
        >
          ⚠️ {ZONE_BACKTEST_DISCLAIMER}
        </p>
      )}
      <p className="mt-1.5 text-[10px] leading-relaxed text-slate-600">
        แตะการ์ดเพื่อเน้นโซนบนกราฟ · ตัวเลขทั้งหมดวัดจากแท่งเทียนจริงในช่วงที่แสดงอยู่ ไม่ใช่การทำนายราคา และไม่มีการประเมินเวลาที่ราคาจะไปถึงโซน
      </p>
    </section>
  );
}

function ZoneRow({ row, currency, basisLabel, contextEntitled, selected, onSelect }: {
  row: SupplyDemandRow;
  currency: string;
  basisLabel: string;
  contextEntitled: boolean;
  selected: boolean;
  onSelect?(id: string | null): void;
}) {
  const tone = ROLE_TONE[row.role];
  const testId = `sr-zone-${row.role}-${row.rank}`;
  const context = row.context;
  const tags = zoneTagLabels(row);
  return (
    <li
      className={`relative cursor-pointer rounded-md border-l-2 bg-slate-950/35 px-2 py-1.5 ${tone.border} ${selected ? `ring-1 ${tone.selected}` : ''}`}
      data-testid={testId}
      data-selected={selected ? 'true' : 'false'}
      onClick={() => onSelect?.(selected ? null : row.id)}
    >
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto_auto_1.25rem] items-center gap-x-2">
        <button
          type="button"
          aria-pressed={selected}
          aria-label={`เน้น${zoneName(row)}บนกราฟ`}
          className={`min-w-0 text-xs leading-tight text-left ${tone.text}`}
        >
          <b>{zoneName(row)}</b> <span className="text-[10px] font-normal text-slate-400">{zoneKind(row)}</span>
        </button>
        <span className="whitespace-nowrap font-mono text-xs tabular-nums text-slate-100 sm:text-sm" data-testid={`${testId}-range`}>
          {range(row, currency)}
        </span>
        <span className={`whitespace-nowrap text-right font-mono text-[11px] tabular-nums ${row.distancePct > 0 ? 'text-rose-300' : row.distancePct < 0 ? 'text-emerald-300' : 'text-amber-300'}`}>
          {row.role === 'active' ? 'ในโซน' : signedPercent(row.distancePct)}
        </span>
        {context ? (
          <Isolated><ZoneDetails row={row} currency={currency} basisLabel={basisLabel} /></Isolated>
        ) : <span />}
      </div>
      {contextEntitled && context ? (
        <>
          <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="min-w-0 text-[11px] text-slate-400" data-testid={`${testId}-summary`}>
              {zoneStatisticsText(row)}
            </span>
          </div>
          {tags.length > 0 && (
            <ul className="mt-1 flex flex-wrap gap-1" data-testid={`${testId}-tags`}>
              {tags.map((tag) => (
                <li key={tag} className="rounded bg-slate-800/80 px-1.5 py-px text-[10px] text-slate-300">{tag}</li>
              ))}
            </ul>
          )}
        </>
      ) : (
        <div className="mt-1" data-testid={`${testId}-locked`}>
          <Isolated><LockedNotice capability="chart.sr.context" source={`chart.sr-${row.role}-${row.rank}`} variant="row" /></Isolated>
        </div>
      )}
    </li>
  );
}

function ZoneDetails({ row, currency, basisLabel }: { row: SupplyDemandRow; currency: string; basisLabel: string }) {
  const context = row.context!;
  const { hold, failure } = verbs(row);
  const name = zoneName(row);
  return (
    <DetailPopover
      triggerLabel={`ดูรายละเอียด ${name}`}
      dialogLabel={`รายละเอียด ${name}`}
      title={<span className={ROLE_TONE[row.role].text}>{name} <span className="font-mono tabular-nums">{range(row, currency)}</span></span>}
    >
      <dl className="mt-2 grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-xs">
        <dt className="text-slate-500">ชนทั้งหมด</dt><dd className="text-right font-mono tabular-nums text-slate-200">{context.touches}</dd>
        <dt className="text-slate-500">{hold}</dt><dd className="text-right font-mono tabular-nums text-slate-200">{context.heldCount}</dd>
        <dt className="text-slate-500">{failure}</dt><dd className="text-right font-mono tabular-nums text-slate-200">{context.brokenCount}</dd>
        {context.pendingCount > 0 && <><dt className="text-slate-500">กำลังทดสอบ</dt><dd className="text-right font-mono tabular-nums text-slate-200">{context.pendingCount}</dd></>}
        {context.touches - context.pendingCount >= MIN_TESTS_FOR_RATE && context.holdRatePct != null && (
          <><dt className="text-slate-500">อัตรา{hold}</dt><dd className="text-right font-mono tabular-nums text-slate-200">{Math.round(context.holdRatePct)}%</dd></>
        )}
        <dt className="text-slate-500">อยู่ในโซนล่าสุด</dt><dd className="text-right text-slate-200">{thaiDate(context.lastTestedDate) ?? '—'}</dd>
        <dt className="text-slate-500">Timeframe</dt><dd className="text-right font-mono text-slate-200">{basisLabel}</dd>
      </dl>
      <div className="mt-2 space-y-1 border-t border-slate-800 pt-2 text-[11px] leading-relaxed text-slate-400">
        <p><b className="text-slate-300">ชน</b> = ราคากลับเข้ามาในโซนหลังจากออกไปแล้ว</p>
        <p><b className="text-slate-300">{hold}</b> = ปิดกลับออกไปฝั่งเดิมภายใน 3 แท่งโดยไม่ปิดทะลุ</p>
        <p><b className="text-slate-300">{failure}</b> = ราคาปิดทะลุอีกฝั่งของโซน</p>
        <p>นับจากขอบโซนที่รู้ ณ วันนั้น ไม่ใช้ขอบที่ขยายภายหลัง</p>
        <p className="text-slate-500">สถิติข้างบนคือประวัติของโซนนี้ ไม่ใช่โอกาสที่จะรับ/ต้านได้ในครั้งหน้า</p>
      </div>
    </DetailPopover>
  );
}

/**
 * VPVR confirmation grade for a single price. Kept for callers that grade a
 * level against the visible profile; it never moves or creates a level.
 */
export function volumeProfileConfirmation(
  profile: VisibleRangeVolumeProfile | undefined,
  price: number,
): 'strong' | 'moderate' | 'weak' | null {
  if (!profile || profile.status !== 'available') return null;
  const bin = profile.profile.find((item) => price >= item.priceLow && price <= item.priceHigh);
  if (!bin) return null;
  if (bin.normalizedVolume >= 0.7) return 'strong';
  if (bin.normalizedVolume >= 0.35) return 'moderate';
  return 'weak';
}

export default SupportResistancePanel;
