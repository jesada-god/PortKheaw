'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { DetailPopover } from '@/src/components/ui/DetailPopover';
import { LockedNotice } from '@/src/components/subscription/EntitlementGate';
import { HOLD_ODDS_BARS, zoneHoldOddsPct, type ConfluenceTag, type SRZone, type ZoneOrigin, type ZoneRole } from '@/src/lib/analytics/supply-demand';
import { GLOSSARY } from '@/src/lib/analytics/glossary';
import { thaiBarDay } from '@/src/lib/analytics/trading-day';
import { findZoneAlert } from '@/src/lib/alerts/zone-alert';
import { zoneShortName, zoneSide } from './chart-levels';
import { distanceText, money } from './price-scale';
import type { ZoneAlertControls } from './useStockContext';
import { ZONE_BACKTEST_FINDING } from './zone-backtest';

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
  /**
   * How often a zone this thick held once reached. Absent where it was never
   * tested (other bars, other markets); `pct` is null while price is inside.
   */
  odds: { pct: number | null } | null;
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
 * `oddsAtr` is the ATR the zones were built with, given only for daily bars of a
 * US stock: the odds were measured nowhere else.
 */
export function toSupplyDemandRow(zone: SRZone, contextEntitled: boolean, oddsAtr: number | null = null): SupplyDemandRow {
  const pct = oddsAtr == null ? null : zoneHoldOddsPct(zone, oddsAtr);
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
      odds: pct == null ? null : { pct: zone.role === 'active' ? null : pct },
    } : null,
  };
}

export const RESISTANCE_TEXT = 'text-[color-mix(in_srgb,rgb(238_90_79)_75%,var(--text))]';
export const SUPPORT_TEXT = 'text-[color-mix(in_srgb,rgb(33_184_131)_75%,var(--text))]';

function range(row: Pick<SupplyDemandRow, 'low' | 'high'>): string {
  return `${money(row.low, '')} – ${money(row.high, '')}`;
}

function thaiDate(iso: string | null): string | null {
  return iso ? thaiBarDay(Date.parse(iso) / 1_000) : null;
}

/** Fewer finished tests than this and a percentage would overstate what is known. */
export const MIN_TESTS_FOR_RATE = 5;

/** Hold/break vocabulary for the side the zone acts on now. */
function verbs(row: Pick<SupplyDemandRow, 'role' | 'origin'>): { hold: string; failure: string } {
  return zoneSide(row) === 'demand' ? { hold: 'รับอยู่', failure: 'หลุด' } : { hold: 'ต้านอยู่', failure: 'ทะลุ' };
}

/**
 * `โอกาสต้านอยู่ ~65%` where that was measured. A bare `ต้านอยู่ 1 จาก 4 ครั้ง`
 * reads as 25% odds, while such zones went on to hold about two times in three;
 * it stays only where there is nothing better to say.
 */
export function zoneHistoryText(row: SupplyDemandRow): string {
  const context = row.context;
  if (!context) return '';
  if (context.odds) return context.odds.pct == null ? 'กำลังทดสอบ' : `โอกาส${verbs(row).hold} ~${context.odds.pct}%`;
  if (context.touches === 0) return 'ยังไม่เคยทดสอบ';
  const finished = context.touches - context.pendingCount;
  return finished === 0 ? 'กำลังทดสอบครั้งแรก' : `${verbs(row).hold} ${context.heldCount} จาก ${finished} ครั้ง`;
}

/** `ขึ้นอีก 18%`, `ลงอีก 10%`, `อยู่ในโซน`. */
export function zoneDistanceText(row: Pick<SupplyDemandRow, 'role' | 'distancePct'>): string {
  if (row.role === 'active') return 'อยู่ในโซน';
  return `${row.distancePct > 0 ? 'ขึ้นอีก' : 'ลงอีก'} ${distanceText(row.distancePct)}`;
}

/** What else sits at the zone. */
export function zoneTagLabels(row: SupplyDemandRow): string[] {
  const context = row.context;
  if (!context) return [];
  // FLIP has no tag: the opened row already says what the zone used to be.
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

/** The side a flipped zone was born on. */
function formerRole(row: SupplyDemandRow): string | null {
  if (!row.isFlipped) return null;
  return row.origin === 'demand' ? 'เคยเป็นแนวรับ' : 'เคยเป็นแนวต้าน';
}

export interface SupportResistancePanelProps {
  /** Ordered top → bottom by price: supply (highest first), active, demand. */
  rows: readonly SupplyDemandRow[];
  acceptedPrice: number | null;
  basisLabel: string;
  /** Why no zone could be built, when none could. */
  unavailableReason: string | null;
  methodology: string | null;
  currency: string;
  contextEntitled: boolean;
  /** The zone emphasised on the chart; its row is the one opened. */
  selectedId: string | null;
  onSelectZone(id: string | null): void;
  /** Absent where price alerts do not apply, and until they have been read. */
  zoneAlerts?: ZoneAlertControls | null;
}

/**
 * The zones in the order the chart shows them: highest price on top, the price
 * now in the middle, lowest at the bottom. Every figure is measured from the
 * candles on the chart; nothing here predicts where or when price will go.
 */
export function SupportResistancePanel({
  rows,
  acceptedPrice,
  basisLabel,
  unavailableReason,
  methodology,
  currency,
  contextEntitled,
  selectedId,
  onSelectZone,
  zoneAlerts = null,
}: SupportResistancePanelProps) {
  const above = rows.filter((row) => row.role !== 'demand');
  const below = rows.filter((row) => row.role === 'demand');
  const zoneRow = (row: SupplyDemandRow) => (
    <ZoneRow key={row.id} row={row} alerts={zoneAlerts} basisLabel={basisLabel} selected={row.id === selectedId} onSelect={onSelectZone} />
  );

  return (
    <div data-testid="support-resistance-panel">
      {unavailableReason && (
        <p role="status" className="pb-3 text-sm text-[var(--text-secondary)]" data-testid="sr-unavailable">{unavailableReason}</p>
      )}

      <ol className="space-y-1">
        {above.map(zoneRow)}
        <li data-testid="sr-current-price" className="flex items-center gap-3 py-3 font-medium text-[var(--accent)]">
          <span>ราคาตอนนี้</span>
          <span aria-hidden="true" className="h-px flex-1 bg-[color-mix(in_srgb,var(--accent)_45%,transparent)]" />
          <span className="tabular-nums">{acceptedPrice == null ? '—' : money(acceptedPrice, currency)}</span>
        </li>
        {below.map(zoneRow)}
      </ol>

      {rows.length > 0 && !contextEntitled && (
        <div className="mt-3 space-y-3" data-testid="sr-context-locked">
          <LockedNotice capability="chart.sr.context" source="chart.sr-panel" />
          <p className="text-[13px] leading-relaxed text-[var(--text-secondary)]" data-testid="sr-backtest-disclaimer">{ZONE_BACKTEST_FINDING}</p>
        </div>
      )}
      <div className="mt-4 text-[13px] leading-relaxed text-[var(--text-secondary)]">
        {rows.some((row) => row.context?.odds?.pct != null) && (
          <p className="mb-1" data-testid="sr-odds-note">โอกาสนับเมื่อราคามาถึงโซน ไม่ใช่โอกาสได้กำไร</p>
        )}
        {rows.length > 0 && 'แตะโซนเพื่อเน้นบนกราฟและตั้งเตือน '}
        <DetailPopover triggerLabel="ดูที่มาของโซนรับ–ต้าน" title="โซนรับ–ต้านคืออะไร" testId="sr-provenance-trigger">
          <span className="mt-2 block space-y-2 text-[13px] leading-relaxed text-[var(--text-secondary)]">
            <span className="block"><b>แนวรับ</b> {GLOSSARY.support.what}</span>
            <span className="block"><b>แนวต้าน</b> {GLOSSARY.resistance.what}</span>
            <span className="block">อ้างอิงแท่ง {basisLabel} · {methodology ?? 'โซนคำนวณจากแท่งเทียนที่ปิดแล้วซึ่งกำลังแสดงอยู่บนกราฟ'}</span>
            <span className="block">แนวรับและแนวต้านในการ์ดสรุปด้านบนของหน้าหุ้นมาจากโซนรายวันช่วง 1 ปีเสมอ ถ้าเลือกแท่งหรือช่วงอื่นบนกราฟ โซนจะต่างออกไป</span>
            <span className="block">{ZONE_BACKTEST_FINDING}</span>
          </span>
        </DetailPopover>
      </div>
    </div>
  );
}

/** One zone: two lines, and what can be done with it once it is picked. */
function ZoneRow({ row, alerts, basisLabel, selected, onSelect }: {
  row: SupplyDemandRow;
  alerts: ZoneAlertControls | null;
  basisLabel: string;
  selected: boolean;
  onSelect(id: string | null): void;
}) {
  const testId = `sr-zone-${row.role}-${row.rank}`;
  const context = row.context;
  const last = thaiDate(context?.lastTestedDate ?? null);
  const former = formerRole(row);
  return (
    <li className={`rounded-xl ${selected ? 'bg-[var(--surface-elevated)]' : ''}`} data-testid={testId} data-selected={selected}>
      <button
        type="button"
        aria-expanded={selected}
        onClick={() => onSelect(selected ? null : row.id)}
        className="block w-full rounded-xl p-3 text-left hover:bg-[var(--surface-elevated)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)]"
      >
        <span className="flex items-baseline justify-between gap-3 text-base font-semibold">
          <span className={zoneSide(row) === 'supply' ? RESISTANCE_TEXT : SUPPORT_TEXT}>{zoneShortName(row)}</span>
          <span className="tabular-nums text-[var(--text)]" data-testid={`${testId}-distance`}>{zoneDistanceText(row)}</span>
        </span>
        <span className="mt-0.5 flex flex-wrap items-center justify-between gap-x-2 text-sm tabular-nums text-[var(--text-secondary)]">
          <span className="whitespace-nowrap" data-testid={`${testId}-range`}>{range(row)}</span>
          {context && <span className="whitespace-nowrap" data-testid={`${testId}-history`}>{zoneHistoryText(row)}</span>}
        </span>
      </button>
      {selected && (
        <div className="px-3 pb-3 text-sm text-[var(--text-secondary)]" data-testid={`${testId}-more`}>
          <div className="flex items-center justify-between gap-3">
            <span className="leading-snug">
              {context && (last ? 'ทดสอบล่าสุด ' : 'ยังไม่เคยทดสอบ ')}
              {context && <span className="whitespace-nowrap">{last} <ZoneDetails row={row} basisLabel={basisLabel} /></span>}
              {former && <span className="block">{former}</span>}
            </span>
            {alerts?.status === 'ready' && <ZoneAlertButton row={row} alerts={alerts} />}
          </div>
          {alerts && <ZoneAlertNote row={row} alerts={alerts} />}
        </div>
      )}
    </li>
  );
}

function ZoneAlertButton({ row, alerts }: { row: SupplyDemandRow; alerts: ZoneAlertControls }) {
  const zone = { id: row.id, role: row.role, ...row.quoted };
  const on = findZoneAlert(alerts.alerts, zone)?.enabled ?? false;
  return (
    <button
      type="button"
      aria-pressed={on}
      disabled={row.role === 'active' || alerts.savingId != null}
      onClick={() => alerts.toggle(zone)}
      className={`min-h-11 shrink-0 rounded-[10px] px-3.5 text-sm disabled:opacity-60 ${on ? 'bg-[var(--accent)] text-[var(--accent-fg)]' : 'bg-[var(--surface-selected)] text-[var(--text)]'}`}
      data-testid={`sr-zone-${row.role}-${row.rank}-alert`}
    >
      {alerts.savingId === row.id ? 'กำลังบันทึก…' : on ? 'เปิดเตือนแล้ว' : 'เตือนเมื่อเข้าโซน'}
    </button>
  );
}

/** When and how the alert arrives, or why there is none to switch on. */
function ZoneAlertNote({ row, alerts }: { row: SupplyDemandRow; alerts: ZoneAlertControls }) {
  const link = 'underline underline-offset-2';
  const note = (): ReactNode => {
    if (alerts.status === 'signed-out') return <><Link href="/auth/sign-in" className={link}>เข้าสู่ระบบ</Link>เพื่อเปิดแจ้งเตือนเมื่อราคาเข้าโซน</>;
    if (alerts.status === 'unavailable') return 'อ่านการแจ้งเตือนของคุณไม่สำเร็จ ลองโหลดหน้านี้ใหม่';
    if (row.role === 'active') return 'ราคาอยู่ในโซนแล้ว จึงตั้งเตือนไม่ได้';
    return <>เตือนครั้งเดียวต่อการเข้าโซนหนึ่งรอบ · ระบบตรวจราคาราวทุก 15 นาทีในช่วงที่ตลาดซื้อขาย แม้ไม่ได้เปิดแอป · <Link href="/alerts" className={link}>ดูการแจ้งเตือนทั้งหมด</Link></>;
  };
  return (
    <>
      {alerts.error?.zoneId === row.id && <p role="alert" className={`mt-2 text-[13px] ${RESISTANCE_TEXT}`}>{alerts.error.message}</p>}
      <p className="mt-2 text-[13px] leading-relaxed text-[var(--text-muted)]" data-testid="sr-alert-note">{note()}</p>
    </>
  );
}

function ZoneDetails({ row, basisLabel }: { row: SupplyDemandRow; basisLabel: string }) {
  const context = row.context!;
  const { hold, failure } = verbs(row);
  const name = row.role === 'active' ? zoneShortName(row) : `โซน${zoneShortName(row)}`;
  const tags = zoneTagLabels(row);
  const finished = context.touches - context.pendingCount;
  const odds = context.odds;
  const facts: [string, ReactNode][] = [
    ...(odds?.pct != null ? [[`โอกาส${hold}`, `~${odds.pct}%`] as [string, ReactNode]] : []),
    ['ชนทั้งหมด', context.touches],
    [hold, context.heldCount],
    [failure, context.brokenCount],
    ...(context.pendingCount > 0 ? [['กำลังทดสอบ', context.pendingCount] as [string, ReactNode]] : []),
    ...(!odds && finished >= MIN_TESTS_FOR_RATE && context.holdRatePct != null ? [[`อัตรา${hold}`, `${Math.round(context.holdRatePct)}%`] as [string, ReactNode]] : []),
    ['อยู่ในโซนล่าสุด', thaiDate(context.lastTestedDate) ?? '—'],
    ['แท่งที่ใช้', basisLabel],
    ...(tags.length ? [['สิ่งที่อยู่ตรงโซน', tags.join(', ')] as [string, ReactNode]] : []),
  ];
  return (
    <DetailPopover triggerLabel={`ดูรายละเอียด ${name}`} dialogLabel={`รายละเอียด ${name}`} title={`${name} ${range(row)}`} align="start">
      {/* The row keeps its date and this button on one line; the text in here must wrap. */}
      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 whitespace-normal text-sm">
        {facts.map(([label, fact]) => [
          <dt key={label} className="text-[var(--text-muted)]">{label}</dt>,
          <dd key={`${label}-value`} className="text-right tabular-nums text-[var(--text)]">{fact}</dd>,
        ])}
      </dl>
      <div className="mt-3 space-y-1 whitespace-normal text-[13px] leading-relaxed text-[var(--text-secondary)]">
        {odds?.pct != null && (
          <>
            <p><b>{`โอกาส${hold}`}</b> {`= เมื่อราคามาถึงโซน จะปิดกลับออกไปฝั่งเดิมภายใน ${HOLD_ODDS_BARS} วันทำการโดยไม่ปิดทะลุ`}</p>
            <p>คิดจากความหนาของโซน โซนหนาทะลุยากกว่า แนวสุ่มที่หนาเท่ากันก็อยู่บ่อยพอกัน จึงไม่ใช่โอกาสได้กำไร</p>
          </>
        )}
        <p><b>ชน</b> = ราคากลับเข้ามาในโซนหลังจากออกไปแล้ว</p>
        <p><b>{hold}</b> = ปิดกลับออกไปฝั่งเดิมภายใน 3 แท่งโดยไม่ปิดทะลุ</p>
        <p><b>{failure}</b> = ราคาปิดทะลุอีกฝั่งของโซน</p>
        <p>นับจากขอบโซนที่รู้ ณ วันนั้น ไม่ใช้ขอบที่ขยายภายหลัง</p>
        <p>{odds ? 'จำนวนครั้งคือประวัติของโซนนี้ ไม่ได้นำมาคิดโอกาส' : 'สถิติข้างบนคือประวัติของโซนนี้ ไม่ใช่โอกาสที่จะรับ/ต้านได้ในครั้งหน้า'}</p>
      </div>
    </DetailPopover>
  );
}

export default SupportResistancePanel;
