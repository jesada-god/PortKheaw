'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import Image from 'next/image';
import { ArrowUpDown, ChevronDown, ChevronRight, ChevronUp } from 'lucide-react';
import { HOLDING_SORT_LABELS, type HoldingSortKey } from '@/src/lib/portfolio/holdings-sort';
import { formatSignedPercent } from '@/src/utils/format';
import { gainColor } from '@/src/lib/portfolio/presentation';
import type { PortfolioCycle, PortfolioSummary, RealizedYear } from '@/src/lib/portfolio/types';
import { BANGKOK_TIME_ZONE, THAI_LOCALE } from '@/src/lib/presentation/datetime';
import { SENSITIVE_VALUE_MASK } from '@/src/lib/privacy';

/*
 * Whether the money formatter is masking. A colour or a percentage beside a
 * masked amount gives away what the mask is hiding, so both go when it does.
 */
const isMasked = (signed: (value: number | null) => string) => signed(1) === SENSITIVE_VALUE_MASK;

/**
 * A row that goes somewhere. Used for history and for portfolio management, so
 * both read as one destination rather than as a panel of controls competing
 * with the summary above them.
 */
export function NavRow({ icon, title, detail, href, onClick, testId }: {
  icon: ReactNode;
  title: string;
  detail: string;
  href?: string;
  onClick?: () => void;
  testId?: string;
}) {
  const content = <>
    <span aria-hidden="true" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent)]">
      {icon}
    </span>
    <span className="min-w-0 flex-1">
      <strong className="block text-sm font-bold text-[var(--text)]">{title}</strong>
      <span className="mt-0.5 block text-xs text-[var(--text-muted)]">{detail}</span>
    </span>
    <ChevronRight aria-hidden="true" className="shrink-0 text-[var(--text-muted)]" size={18} />
  </>;
  const className = 'panel panel-interactive flex min-h-16 w-full min-w-0 items-center gap-3 p-3.5 text-left hover:bg-[var(--surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]';
  if (href) return <Link href={href} className={className} data-testid={testId}>{content}</Link>;
  return <button type="button" onClick={onClick} className={className} data-testid={testId}>{content}</button>;
}

/**
 * The accounting, one tap down.
 *
 * Net deposits, market value, cost basis and realised profit are all still
 * derived from the same summary they always were — they have simply stopped
 * competing with the four figures somebody actually opens the app to read.
 * Nothing is removed; this is where it now lives.
 */
export function AccountingDetails({ summary, open, onToggle, money, signed, note }: {
  summary: PortfolioSummary;
  open: boolean;
  onToggle: () => void;
  money: (value: number | string | null) => string;
  signed: (value: number | null) => string;
  note?: ReactNode;
}) {
  return <section className="panel min-w-0 overflow-hidden" data-testid="portfolio-accounting-details">
    <button
      type="button"
      aria-expanded={open}
      onClick={onToggle}
      className="flex min-h-16 w-full min-w-0 items-center gap-3 p-3.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
    >
      <span className="min-w-0 flex-1">
        <strong className="block text-sm font-bold text-[var(--text)]">รายละเอียดพอร์ต</strong>
        <span className="mt-0.5 block text-xs text-[var(--text-muted)]">เงินฝากสุทธิ ต้นทุน กำไรที่รับรู้แล้วรายปี และประวัติรอบการลงทุน</span>
      </span>
      {open
        ? <ChevronUp aria-hidden="true" className="shrink-0 text-[var(--text-muted)]" size={18} />
        : <ChevronDown aria-hidden="true" className="shrink-0 text-[var(--text-muted)]" size={18} />}
    </button>
    {/*
      Accounting, so it is set as accounting: a band of hairline-separated
      cells rather than a loose grid of label/value pairs. Seven figures
      from one ledger belong to one object, and the rules say so while
      costing less vertical room than the gaps they replace.
    */}
    {open && <dl className="data-strip data-strip--4 min-w-0">
      <Figure label="เงินสด" value={money(summary.cashBalance)} />
      <Figure label="เงินฝากสุทธิ (Net deposits)" value={money(summary.netDepositedCapital)} />
      <Figure label="มูลค่าหุ้น" value={money(summary.equityMarketValue)} />
      <Figure label="มูลค่าออปชันสุทธิ" value={money(summary.optionsMarketValue)} />
      <Figure label="ต้นทุนคงเหลือ" value={money(summary.costBasis + summary.optionRemainingCost)} />
      <Figure label="Realized P&L" value={signed(summary.realizedGain)} tone={gainColor(summary.realizedGain)} />
      <Figure
        label="Unrealized P&L"
        value={signed(summary.unrealizedGain)}
        tone={summary.unrealizedGain === null ? 'text-[var(--text-muted)]' : gainColor(summary.unrealizedGain)}
      />
      {summary.previousCyclesGain ? <Figure
        label="กำไร/ขาดทุนรอบก่อน"
        value={signed(summary.previousCyclesGain)}
        tone={gainColor(summary.previousCyclesGain)}
      /> : null}
      {note && <div className="data-strip__cell col-span-2 text-xs leading-5 text-[var(--text-muted)] sm:col-span-3 lg:col-span-4">{note}</div>}
    </dl>}
    {open && <RealizedYears years={summary.realizedByYear ?? []} money={money} signed={signed} />}
    {open && <CycleHistory cycles={summary.cycles ?? []} signed={signed} />}
  </section>;
}

const cycleDate = new Intl.DateTimeFormat(THAI_LOCALE, { dateStyle: 'medium', timeZone: BANGKOK_TIME_ZONE });
function formatCycleDate(value: string): string {
  const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T12:00:00.000Z` : value);
  return Number.isNaN(date.valueOf()) ? '—' : cycleDate.format(date);
}

/**
 * สรุปกำไรที่รับรู้แล้วรายปี — what was locked in each calendar year.
 *
 * A table, because it is read across (one year's parts) and down (one part
 * across the years), which is exactly what a table is for. The year is printed
 * in พ.ศ. like every other Thai tax document the reader will hold it against.
 */
export function RealizedYears({ years, money, signed }: {
  years: readonly RealizedYear[];
  money: (value: number | string | null) => string;
  signed: (value: number | null) => string;
}) {
  if (years.length === 0) return null;
  const tone = (value: number) => isMasked(signed) ? 'text-[var(--text)]' : gainColor(value);
  const hasOptions = years.some((year) => year.options !== 0);
  const hasTax = years.some((year) => year.withholdingTax !== 0);
  return <div className="border-t border-[var(--border)] p-3.5" data-testid="portfolio-realized-years">
    <h3 className="text-sm font-bold text-[var(--text)]">สรุปกำไรที่รับรู้แล้วรายปี</h3>
    <p className="mt-0.5 text-xs text-[var(--text-muted)]">เฉพาะที่ขายแล้ว รับปันผลแล้ว หรือจ่ายไปแล้ว ไม่รวมกำไรของหุ้นที่ยังถืออยู่</p>
    <div className="mt-2 overflow-x-auto">
      <table className="w-full min-w-[22rem] text-right text-xs tabular-nums">
        <thead className="text-[var(--text-muted)]">
          <tr>
            <th scope="col" className="py-1.5 pr-2 text-left font-semibold">ปี</th>
            <th scope="col" className="px-2 py-1.5 font-semibold">ขายหุ้น</th>
            {hasOptions && <th scope="col" className="px-2 py-1.5 font-semibold">ออปชัน</th>}
            <th scope="col" className="px-2 py-1.5 font-semibold">ปันผล</th>
            {hasTax && <th scope="col" className="px-2 py-1.5 font-semibold">ภาษีปันผล</th>}
            <th scope="col" className="px-2 py-1.5 font-semibold">ค่าธรรมเนียม</th>
            <th scope="col" className="py-1.5 pl-2 font-semibold">รวม</th>
          </tr>
        </thead>
        <tbody>
          {years.map((year) => <tr key={year.year} className="border-t border-[var(--border)]">
            <th scope="row" className="py-1.5 pr-2 text-left font-semibold text-[var(--text)]">{Number(year.year) + 543}</th>
            <td className={`px-2 py-1.5 ${tone(year.trades)}`}>{signed(year.trades)}</td>
            {hasOptions && <td className={`px-2 py-1.5 ${tone(year.options)}`}>{signed(year.options)}</td>}
            <td className="px-2 py-1.5 text-[var(--text)]">{money(year.dividends)}</td>
            {hasTax && <td className="px-2 py-1.5 text-[var(--text)]">{money(year.withholdingTax)}</td>}
            <td className="px-2 py-1.5 text-[var(--text)]">{money(year.fees)}</td>
            <td className={`py-1.5 pl-2 font-bold ${tone(year.total)}`}>{signed(year.total)}</td>
          </tr>)}
        </tbody>
      </table>
    </div>
  </div>;
}

/** ประวัติรอบการลงทุน — every cycle that ended with the portfolio emptied. */
export function CycleHistory({ cycles, signed }: {
  cycles: readonly PortfolioCycle[];
  signed: (value: number | null) => string;
}) {
  if (cycles.length === 0) return null;
  const masked = isMasked(signed);
  return <div className="border-t border-[var(--border)] p-3.5" data-testid="portfolio-cycle-history">
    <h3 className="text-sm font-bold text-[var(--text)]">ประวัติรอบการลงทุน</h3>
    <p className="mt-0.5 text-xs text-[var(--text-muted)]">รอบหนึ่งจบเมื่อขายหมดและถอนเงินออกหมด รอบถัดไปเริ่มนับจากเงินที่ใส่ใหม่</p>
    <ol className="mt-2 space-y-1.5">
      {[...cycles].reverse().map((cycle, index) => {
        const percent = masked || cycle.peak <= 0 ? null : cycle.gain / cycle.peak * 100;
        return <li key={`${cycle.startedAt}-${cycle.endedAt}`} className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 text-xs">
          <span className="text-[var(--text-secondary)]">
            รอบที่ {cycles.length - index} · {formatCycleDate(cycle.startedAt)} – {formatCycleDate(cycle.endedAt)}
          </span>
          <span className={`font-semibold tabular-nums ${masked ? 'text-[var(--text)]' : gainColor(cycle.gain)}`}>
            {signed(cycle.gain)}{percent === null ? '' : ` · ${formatSignedPercent(percent)}`}
          </span>
        </li>;
      })}
    </ol>
  </div>;
}

function Figure({ label, value, tone = 'text-[var(--text)]' }: { label: string; value: string; tone?: string }) {
  return <div className="data-strip__cell min-w-0">
    <dt className="figure-label">{label}</dt>
    <dd className={`figure-data mt-1 break-all ${tone}`}>{value}</dd>
  </div>;
}

/** Compact sort control. Native `<select>` so a phone gets its own picker. */
export function SortControl({ value, onChange, options, id }: {
  value: HoldingSortKey;
  onChange: (value: HoldingSortKey) => void;
  options: readonly HoldingSortKey[];
  id: string;
}) {
  return <div className="flex min-w-0 items-center gap-2">
    <ArrowUpDown aria-hidden="true" className="shrink-0 text-[var(--text-muted)]" size={15} />
    <label htmlFor={id} className="shrink-0 text-xs text-[var(--text-muted)]">เรียงตาม</label>
    <select
      id={id}
      value={value}
      onChange={(event) => onChange(event.target.value as HoldingSortKey)}
      className="min-h-10 min-w-0 rounded-[var(--radius-control)] border border-[var(--border-strong)] bg-[var(--input-bg)] px-2 text-sm font-semibold text-[var(--text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
    >
      {options.map((option) => <option key={option} value={option}>{HOLDING_SORT_LABELS[option]}</option>)}
    </select>
  </div>;
}

/**
 * An empty portfolio, drawn as a decision somebody has not made yet rather than
 * as a failure. The mascot is the same artwork the goal card uses, so the state
 * is unmistakably part of this product.
 *
 * It says what is missing and stops there. It used to carry an add button of its
 * own, which meant an empty screen showed the same call to action twice — once
 * in the header and once here. Adding lives in exactly one place on the page, so
 * this state has no action to take and no way to grow one.
 */
export function EmptyAssets({ title, description }: {
  title: string;
  description: string;
}) {
  return <div
    className="flex min-w-0 flex-col items-center rounded-[var(--radius-panel)] border border-dashed border-[var(--border-strong)] p-8 text-center"
    data-testid="portfolio-empty-state"
  >
    <Image
      alt=""
      aria-hidden="true"
      className="h-20 w-auto object-contain"
      height={512}
      sizes="80px"
      src="/brand/03_neutral.png"
      width={512}
    />
    <p className="mt-4 text-base font-bold text-[var(--text)]">{title}</p>
    <p className="mt-1 max-w-sm text-sm text-[var(--text-muted)]">{description}</p>
  </div>;
}

export function SectionHeading({ title, action }: { title: string; action?: ReactNode }) {
  return <div className="section-head">
    <h3 className="section-head__name truncate">{title}</h3>
    <span aria-hidden="true" className="section-head__rule" />
    {action && <span className="section-head__action">{action}</span>}
  </div>;
}
