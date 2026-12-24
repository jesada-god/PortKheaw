'use client';

import Link from 'next/link';
import type { MouseEvent, ReactNode } from 'react';
import { DetailPopover } from '@/src/components/ui/DetailPopover';
import { LockedNotice } from '@/src/components/subscription/EntitlementGate';
import type { VisibleRangeVolumeProfile } from '@/src/lib/analytics/institutional-sr/visible-range-profile';
import { isWeakZone, type ConfluenceTag, type SRZone, type ZoneOrigin, type ZoneRole, type ZoneTradePlan } from '@/src/lib/analytics/supply-demand';
import { GLOSSARY } from '@/src/lib/analytics/glossary';
import { thaiBarDay } from '@/src/lib/analytics/trading-day';
import { findZoneAlert } from '@/src/lib/alerts/zone-alert';
import { money } from './price-scale';
import type { ZoneAlertControls } from './useStockContext';
import { ZONE_BACKTEST_FINDING, ZoneTradePlanCard, type HeldPosition } from './ZoneTradePlanCard';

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
  mergedCount: number;
  /** Failed most of its finished tests; drawn paler here and on the chart. */
  isWeak: boolean;
}

export interface SupplyDemandRow {
  id: string;
  role: ZoneRole;
  origin: ZoneOrigin;
  rank: number;
  low: number;
  high: number;
  /**
   * The same edges in the stock's own currency. `low` and `high` may have been
   * converted for reading; a price alert is always compared with the real quote.
   */
  quoted: { low: number; high: number };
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
    quoted: { low: zone.low, high: zone.high },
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
      mergedCount: zone.mergedCount,
      isWeak: isWeakZone(zone),
    } : null,
  };
}

export interface SupportResistancePanelProps {
  /** Ordered top → bottom by price: supply (highest first), active, demand. */
  rows: readonly SupplyDemandRow[];
  acceptedPrice: number | null;
  /** ATR(14) of the bars on the chart, in price. */
  atr: number | null;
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
  /** Absent where price alerts do not apply, and until they have been read. */
  zoneAlerts?: ZoneAlertControls | null;
  /** The reader's real cost, when they hold the stock and money is not hidden. */
  position?: HeldPosition | null;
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
  return 'ราคาอยู่ในโซนนี้';
}

/** The side a flipped zone was born on. One plain phrase, said once per card. */
function formerRole(row: SupplyDemandRow): string | null {
  if (!row.isFlipped) return null;
  return row.origin === 'demand' ? 'เคยเป็นแนวรับ' : 'เคยเป็นแนวต้าน';
}

/**
 * The line above the list: only when price is inside a zone, or within one
 * ATR(14) of the nearest edge. Further away "nearest" says nothing useful.
 */
export function zoneAlertText(
  rows: readonly SupplyDemandRow[],
  currency: string,
  price: number | null,
  atr: number | null,
): string | null {
  const active = rows.find((row) => row.role === 'active');
  if (active) {
    return `ราคาอยู่ใน${active.origin === 'demand' ? 'โซนรับ' : 'โซนต้าน'} ${range(active, currency)}`;
  }
  if (price == null || atr == null) return null;
  const distance = (row: SupplyDemandRow) => (row.role === 'supply' ? row.low - price : price - row.high);
  const nearest = rows.reduce<SupplyDemandRow | null>(
    (best, row) => (!best || distance(row) < distance(best) ? row : best),
    null,
  );
  if (!nearest || distance(nearest) > atr) return null;
  return `ใกล้${zoneName(nearest)} ${range(nearest, currency)} · ห่าง ${signedPercent(nearest.distancePct)}`;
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
  if (context.touches === 0) return 'ยังไม่ถูกทดสอบหลังเกิดโซน';
  const { hold, failure } = verbs(row);
  const finished = context.touches - context.pendingCount;
  const parts = finished === 0 ? [] : [
    ...(finished >= MIN_TESTS_FOR_RATE ? [`ชน ${finished} ครั้ง`] : []),
    `${hold} ${holdText(context)}`,
    `${failure} ${context.brokenCount}`,
  ];
  return [
    ...parts,
    ...(context.pendingCount > 0 ? ['กำลังทดสอบอยู่'] : []),
    ...(last ? [`ล่าสุด ${last}`] : []),
  ].join(' · ');
}

export function zoneTagLabels(row: SupplyDemandRow): string[] {
  const context = row.context;
  if (!context) return [];
  // FLIP has no tag: the card's title line already says what the zone used to be.
  const labels: Partial<Record<ConfluenceTag, string>> = {
    OB: 'Order Block',
    FVG: 'FVG',
    VPVR_HVN: 'VPVR HVN',
    POC: 'VPVR POC',
    CALL_WALL: 'ใกล้ Call Wall',
    PUT_WALL: 'ใกล้ Put Wall',
    MAX_PAIN: 'ใกล้ Max Pain',
  };
  return [
    ...context.confluences.flatMap((tag) => labels[tag] ?? []),
    ...(context.mergedCount > 1 ? [`ยุบรวม ${context.mergedCount} โซน`] : []),
  ];
}

const ROLE_TEXT: Record<ZoneRole, string> = {
  supply: 'text-rose-300',
  demand: 'text-emerald-300',
  active: 'text-amber-300',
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
  atr,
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
  zoneAlerts = null,
  position = null,
}: SupportResistancePanelProps) {
  const above = rows.filter((row) => row.role === 'supply' || row.role === 'active');
  const below = rows.filter((row) => row.role === 'demand');
  const alert = zoneAlertText(rows, currency, acceptedPrice, atr);

  return (
    <section
      aria-label="โซนรับและโซนต้าน"
      className="border-t border-[#242733] p-3"
      data-testid="support-resistance-panel"
    >
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-bold text-white">โซนรับ–ต้าน</h3>
        <span className="flex items-center gap-1 text-[11px] text-slate-500">
          อ้างอิง {basisLabel}
          <DetailPopover triggerLabel="ดูที่มาของโซนรับ–ต้าน" title="โซนรับ–ต้านคืออะไร" testId="sr-provenance-trigger">
            <p className="mt-2 text-[11px] leading-relaxed text-slate-400"><b className="text-slate-300">แนวรับ</b> {GLOSSARY.support.what}</p>
            <p className="mt-1 text-[11px] leading-relaxed text-slate-400"><b className="text-slate-300">แนวต้าน</b> {GLOSSARY.resistance.what}</p>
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
          className="mb-2 text-xs text-slate-200"
        >
          {alert}
        </p>
      )}

      <ol className="space-y-1.5">
        {above.map((row) => (
          <ZoneRow key={row.id} row={row} alerts={zoneAlerts} currency={currency} basisLabel={basisLabel} contextEntitled={contextEntitled} selected={row.id === highlightedId} onSelect={onSelectZone} />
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
          <ZoneRow key={row.id} row={row} alerts={zoneAlerts} currency={currency} basisLabel={basisLabel} contextEntitled={contextEntitled} selected={row.id === highlightedId} onSelect={onSelectZone} />
        ))}
      </ol>

      {rows.length > 0 && zoneAlerts && <ZoneAlertNote alerts={zoneAlerts} />}

      {contextEntitled && plan && rows.length > 0 && (
        <ZoneTradePlanCard plan={plan} currency={currency} onChart={planOnChart} onToggleChart={onTogglePlanOnChart} position={position} />
      )}

      {/* The plan carries the full caveat under its own heading. Without a plan
          there is no stop or fee to warn about, but the finding still stands. */}
      {rows.length > 0 && !(contextEntitled && plan) && (
        <p className="mt-2 text-[11px] leading-relaxed text-slate-400" data-testid="sr-backtest-disclaimer">
          {ZONE_BACKTEST_FINDING}
        </p>
      )}
      {rows.length > 0 && (
        <p className="mt-2 text-[11px] leading-relaxed text-slate-500">
          แตะการ์ดเพื่อเน้นโซนบนกราฟ
          {rows.some((row) => row.context?.isWeak) && ' · โซนสีจางคือโซนที่รับหรือต้านอยู่ไม่ถึงครึ่งของครั้งที่ชน'}
        </p>
      )}
    </section>
  );
}

/** When and how an alert arrives, said once for the whole list. */
function ZoneAlertNote({ alerts }: { alerts: ZoneAlertControls }) {
  const link = 'text-slate-300 underline underline-offset-2';
  return (
    <p className="mt-2 text-[11px] leading-relaxed text-slate-500" data-testid="sr-alert-note">
      {alerts.status === 'signed-out' && <><Link href="/auth/sign-in" className={link}>เข้าสู่ระบบ</Link>เพื่อเปิดแจ้งเตือนเมื่อราคาเข้าโซน</>}
      {alerts.status === 'unavailable' && 'อ่านการแจ้งเตือนของคุณไม่สำเร็จ ลองโหลดหน้านี้ใหม่'}
      {alerts.status === 'ready' && <>แจ้งเตือนครั้งเดียวต่อการเข้าโซนหนึ่งรอบ · ระบบตรวจราคาราวทุก 15 นาทีในช่วงที่ตลาดซื้อขาย แม้ไม่ได้เปิดแอป · <Link href="/alerts" className={link}>ดูการแจ้งเตือนทั้งหมด</Link></>}
    </p>
  );
}

function ZoneAlertToggle({ row, alerts }: { row: SupplyDemandRow; alerts: ZoneAlertControls }) {
  if (alerts.status !== 'ready') return null;
  const inside = row.role === 'active';
  const zone = { id: row.id, role: row.role, ...row.quoted };
  const on = findZoneAlert(alerts.alerts, zone)?.enabled ?? false;
  const saving = alerts.savingId === row.id;
  return (
    <div className="mt-1">
      <Isolated>
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-label={`แจ้งเตือนเมื่อราคาเข้า${zoneName(row)}`}
          disabled={inside || alerts.savingId != null}
          onClick={() => alerts.toggle(zone)}
          className="inline-flex min-h-9 items-center gap-2 text-[11px] text-slate-300 disabled:opacity-60"
          data-testid={`sr-zone-${row.role}-${row.rank}-alert`}
        >
          <span aria-hidden="true" className={`flex h-4 w-7 items-center rounded-full border p-px ${on ? 'justify-end border-[var(--text)] bg-[var(--text)]' : 'border-slate-600'}`}>
            <span className={`h-3 w-3 rounded-full ${on ? 'bg-[var(--bg)]' : 'bg-[var(--text-secondary)]'}`} />
          </span>
          {inside ? 'ราคาอยู่ในโซนแล้ว จึงตั้งเตือนไม่ได้' : saving ? 'กำลังบันทึก…' : on ? 'เปิดเตือนเมื่อเข้าโซน' : 'เตือนเมื่อเข้าโซน'}
        </button>
      </Isolated>
      {alerts.error?.zoneId === row.id && <p role="alert" className="text-[11px] text-rose-300">{alerts.error.message}</p>}
    </div>
  );
}

function ZoneRow({ row, alerts, currency, basisLabel, contextEntitled, selected, onSelect }: {
  row: SupplyDemandRow;
  alerts: ZoneAlertControls | null;
  currency: string;
  basisLabel: string;
  contextEntitled: boolean;
  selected: boolean;
  onSelect?(id: string | null): void;
}) {
  const testId = `sr-zone-${row.role}-${row.rank}`;
  const context = row.context;
  const tags = zoneTagLabels(row);
  const former = formerRole(row);
  const weak = context?.isWeak ?? false;
  return (
    <li
      // Paler by surface and accent colour only: the text keeps its contrast.
      className={`relative cursor-pointer rounded-md px-2.5 py-2 ${weak ? 'bg-transparent' : 'bg-slate-950/50'} ${selected ? 'ring-1 ring-[var(--text-secondary)]' : ''}`}
      data-testid={testId}
      data-selected={selected ? 'true' : 'false'}
      data-weak={weak ? 'true' : 'false'}
      onClick={() => onSelect?.(selected ? null : row.id)}
    >
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto_auto_1.25rem] items-center gap-x-2">
        <button
          type="button"
          aria-pressed={selected}
          aria-label={`เน้น${zoneName(row)}บนกราฟ`}
          className={`min-w-0 text-xs leading-tight text-left ${weak ? 'text-slate-300' : ROLE_TEXT[row.role]}`}
        >
          <b className={weak ? 'font-medium' : ''}>{zoneName(row)}</b>
          {former && <span className="block text-[11px] font-normal text-slate-400">{former}</span>}
        </button>
        <span className="whitespace-nowrap font-mono text-xs tabular-nums text-slate-100 sm:text-sm" data-testid={`${testId}-range`}>
          {range(row, currency)}
        </span>
        <span className="whitespace-nowrap text-right font-mono text-[11px] tabular-nums text-slate-300">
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
      {alerts && <ZoneAlertToggle row={row} alerts={alerts} />}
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
      title={<span className={ROLE_TEXT[row.role]}>{name} <span className="font-mono tabular-nums">{range(row, currency)}</span></span>}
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
        <dt className="text-slate-500">แท่งที่ใช้</dt><dd className="text-right font-mono text-slate-200">{basisLabel}</dd>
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
