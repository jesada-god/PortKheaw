import type { ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { MARKET_SIGNAL_GATE } from '@/src/config/signal';
import type { MarketVerdict } from '@/src/lib/analytics/market-signal/verdict';
import type { MarketSignalResult, MarketSignalZones } from '@/src/lib/analytics/market-signal/types';
import type { MiniChartPoint } from '@/src/lib/stock-detail/mini-chart-view';
import styles from '@/src/components/stock/analysis.module.css';
import { CHART_HEIGHT, frameCloses, layoutFrameChart, shortMoney } from './frame-chart';

type Available = Extract<MarketSignalResult, { status: 'available' }>;
export type EvidenceSide = 'down' | 'flat' | 'none' | 'up';

const EVIDENCE = [
  ['emaTrend', 'เส้นค่าเฉลี่ย'],
  ['priceStructure', 'จุดสูงและจุดต่ำ'],
  ['trendStrength', 'ฝั่งที่นำ'],
  ['momentum', 'แรงส่ง'],
] as const;

/** The four readings, by the same bar the engine uses for "this points somewhere". */
export function evidenceRows({ scoreBreakdown, metrics }: Pick<Available, 'scoreBreakdown' | 'metrics'>) {
  return EVIDENCE.map(([id, label]) => {
    const value = scoreBreakdown[id].normalizedScore;
    const side: EvidenceSide = value === null || !Number.isFinite(value) ? 'none'
      : Math.abs(value) < MARKET_SIGNAL_GATE.conflictMinimumMagnitude ? 'flat'
        : value > 0 ? 'up' : 'down';
    const detail = id === 'trendStrength' && metrics.adx14 !== null ? ` (ADX ${metrics.adx14.toFixed(1)})` : '';
    return { id, label: `${label}${detail}`, side };
  });
}

const SIDE = {
  down: { text: '▼ ลง', color: 'var(--a-down-text)', bar: 'var(--a-down)' },
  flat: { text: 'ไม่ชัด', color: 'var(--a-ink-3)', bar: 'var(--a-flat)' },
  none: { text: '–', color: 'var(--a-ink-3)', bar: 'var(--a-line)' },
  up: { text: '▲ ขึ้น', color: 'var(--a-up)', bar: 'var(--a-up)' },
} as const satisfies Record<EvidenceSide, { text: string; color: string; bar: string }>;
const ORDER: EvidenceSide[] = ['down', 'flat', 'none', 'up'];

export function AnalysisSignal({ result, verdict, adxNote, flags, notes, closes, currency, label, onOpenDetails, detailsOpen, detailsLabel }: {
  result: Available;
  verdict: MarketVerdict;
  adxNote: string | null;
  flags: string[];
  /** What the reader has to know about the edges themselves, under the chart. */
  notes: string[];
  closes: readonly MiniChartPoint[] | null;
  currency: string | null;
  label: string;
  onOpenDetails: () => void;
  detailsOpen: boolean;
  detailsLabel: string;
}) {
  const rows = evidenceRows(result);
  const count = (side: EvidenceSide) => rows.filter((row) => row.side === side).length;
  const middle = [
    count('flat') ? `ไม่ชัด ${count('flat')}` : null,
    count('none') ? `ไม่มีข้อมูล ${count('none')}` : null,
  ].filter(Boolean).join(' · ');

  return (
    <section aria-label={label} data-state={result.state}>
      <div className={styles.section}>
        <p className={styles.label}>แนวโน้มหุ้น</p>
        <h2 className="mt-2 text-[clamp(30px,9.7vw,38px)] font-semibold leading-[1.4]" data-testid="signal-state-headline">{verdict.label}</h2>
        <p className="mt-2 text-base leading-7 text-[var(--a-ink-2)]" data-testid="signal-verdict-reason">{verdict.reason}</p>

        <div className="mt-6 flex gap-1 overflow-hidden rounded-full" aria-hidden="true" data-testid="signal-evidence-bar">
          {ORDER.flatMap((side) => rows.filter((row) => row.side === side)).map((row) => (
            <span key={row.id} data-side={row.side} className="h-2.5 flex-1" style={{ background: SIDE[row.side].bar }} />
          ))}
        </div>
        <p className="mt-2 flex justify-between gap-3 text-[15px]" data-testid="signal-evidence-count">
          <span style={{ color: SIDE.down.color }}>▼ ลง {count('down')}</span>
          {middle ? <span className="text-[var(--a-ink-3)]">{middle}</span> : null}
          <span style={{ color: SIDE.up.color }}>ขึ้น {count('up')} ▲</span>
        </p>

        <details className={`${styles.disclosure} mt-3`}>
          <summary>ดูเหตุผล <ChevronDown aria-hidden="true" size={18} /></summary>
          <dl className={styles.facts}>
            {rows.map((row) => (
              <div key={row.id}>
                <dt>{row.label}</dt>
                <dd style={{ color: SIDE[row.side].color }}>{SIDE[row.side].text}</dd>
              </div>
            ))}
          </dl>
          {adxNote ? <p className={`${styles.small} mt-2`} data-testid="signal-adx-note">{adxNote}</p> : null}
          {flags.length ? (
            <ul aria-label="ข้อสังเกตของสัญญาณ" data-testid="signal-flags" className="mt-3 list-disc space-y-1 pl-5 text-sm leading-6 text-[var(--a-warn)]">
              {flags.map((flag) => <li key={flag}>{flag}</li>)}
            </ul>
          ) : null}
          <button type="button" aria-haspopup="dialog" aria-expanded={detailsOpen} data-testid="signal-advanced-toggle" onClick={onOpenDetails} className={`${styles.quiet} mt-4`}>
            {detailsLabel}
          </button>
        </details>
      </div>

      <div className="pb-7">
        <h2 className={`${styles.h2} ${styles.pad}`}>ราคาต้องไปถึงไหนถึงจะชัด</h2>
        <PriceFrameChart zones={result.zones ?? null} closes={closes} currency={currency} />
        {notes.length ? (
          <div className={`${styles.pad} mt-3 space-y-1`} data-testid="frame-chart-notes">
            {notes.map((note) => <p key={note} className={styles.small}>{note}</p>)}
          </div>
        ) : null}
      </div>
    </section>
  );
}

function PriceFrameChart({ zones, closes, currency }: {
  zones: MarketSignalZones | null;
  closes: readonly MiniChartPoint[] | null;
  currency: string | null;
}) {
  if (!zones || !Number.isFinite(zones.lowerTrigger) || !Number.isFinite(zones.upperTrigger) || zones.upperTrigger <= zones.lowerTrigger) {
    return (
      <div className={`${styles.pad} mt-3`} data-testid="frame-chart-empty">
        <p className="text-2xl text-[var(--a-ink-3)]">–</p>
        <p className={styles.small}>ข้อมูลราคายังไม่พอ จึงยังบอกขอบบนและขอบล่างไม่ได้</p>
      </div>
    );
  }
  const { lowerTrigger: lower, upperTrigger: upper, referenceClose: last } = zones;
  const line = frameCloses(closes, zones.referenceDate, last);
  const layout = layoutFrameChart({ closes: line ?? [], lower, upper, last });
  const price = shortMoney(last, currency);
  // Room for the last price beside the line, at 17px semibold digits.
  const gutter = Math.max(90, Math.ceil(price.length * 10) + 22);
  const plot = `calc(100% - ${gutter}px)`;
  const strip = 'absolute inset-x-5 flex h-10 items-center text-sm font-medium';

  return (
    <>
      <div
        role="img"
        aria-label={`ราคาปิดล่าสุด ${price} ปิดเหนือ ${shortMoney(upper, currency)} คือขึ้นชัด ปิดต่ำกว่า ${shortMoney(lower, currency)} คือลงชัด ระหว่างนั้นยังไม่ชัด`}
        data-testid="frame-chart"
        className="relative mt-3 w-full overflow-hidden bg-[var(--a-band-flat)]"
        style={{ height: CHART_HEIGHT }}
      >
        <div className="absolute inset-x-0 top-0 border-b-[1.5px] border-[var(--a-up)] bg-[var(--a-band-up)]" style={{ height: layout.upperY }} />
        <div className="absolute inset-x-0 bottom-0 border-t-[1.5px] border-[var(--a-down)] bg-[var(--a-band-down)]" style={{ top: layout.lowerY }} />
        <p className={`${strip} top-0 text-[var(--a-band-up-text)]`}>▲ ปิดเหนือ = ขึ้นชัด {shortMoney(upper, currency)}</p>
        <p className={`${strip} bottom-0 text-[var(--a-band-down-text)]`}>▼ ปิดต่ำกว่า = ลงชัด {shortMoney(lower, currency)}</p>
        {layout.flatLabel ? (
          <p className="absolute text-sm leading-[22px] text-[var(--a-band-flat-text)]" style={{ left: `max(20px, calc((100% - ${gutter}px) * ${layout.flatLabel.x}))`, top: layout.flatLabel.y }}>ยังไม่ชัด</p>
        ) : null}
        {layout.points.length > 1 ? (
          <svg aria-hidden="true" className="absolute left-0 top-0" style={{ width: plot, height: CHART_HEIGHT }} viewBox={`0 0 1000 ${CHART_HEIGHT}`} preserveAspectRatio="none">
            <polyline
              data-testid="frame-chart-line"
              points={layout.points.map((point) => `${(point.x * 1000).toFixed(1)},${point.y.toFixed(1)}`).join(' ')}
              fill="none" stroke="var(--a-ink)" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke"
            />
          </svg>
        ) : null}
        <div aria-hidden="true" className="absolute right-0 border-t border-dashed border-[var(--a-ink-3)]" style={{ left: plot, top: layout.lastY }} />
        <span aria-hidden="true" className="absolute size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[var(--a-band-flat)] bg-[var(--a-ink)]" style={{ left: plot, top: layout.lastY }} />
        <p className="absolute right-3 whitespace-nowrap text-[17px] font-semibold leading-6" style={{ top: layout.lastY + (layout.priceAbove ? -29 : 5) }}>{price}</p>
      </div>
      {layout.flatLabel === null || !line ? (
        <p className={`${styles.small} ${styles.pad} mt-3`}>
          {[layout.flatLabel === null ? 'ช่วงสีเทาระหว่างสองขอบ = ยังไม่ชัด' : null, line ? null : 'ยังไม่มีเส้นราคาย้อนหลัง จึงแสดงแค่ราคาปิดล่าสุด'].filter(Boolean).join(' · ')}
        </p>
      ) : null}
    </>
  );
}
