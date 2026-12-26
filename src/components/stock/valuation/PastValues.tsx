'use client';

import { useState, type KeyboardEvent, type PointerEvent } from 'react';
import { formatThaiDateOnly } from '@/src/lib/presentation/datetime';
import type { ValuationHistory } from '@/src/lib/valuation/types';
import styles from '../analysis.module.css';
import type { PriceDisplay } from '../price-display';

type Point = ValuationHistory['points'][number];
/** Too few past checks say nothing about one stock. */
const MIN_CHECKS = 8;

/** Two or three round lines, in the money shown. */
function ticksUpTo(top: number): number[] {
  const rough = top / 3;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((size) => size * power).find((size) => size >= rough)!;
  return [1, 2, 3].map((count) => Number((count * step).toPrecision(6))).filter((value) => value <= top);
}

/** The price over the range the formulas would have given at the time, and how often it held. */
export function PastValues({ history, today, display, range }: {
  history: ValuationHistory; today: Point; display: PriceDisplay;
  /** As the card writes its own range. */
  range: (low: number, high: number) => string;
}) {
  const points = [...history.points.filter((point) => point.date < today.date), today];
  const [picked, setPicked] = useState<number | null>(null);
  if (points.length < 5) return null;

  const times = points.map((point) => Date.parse(point.date));
  const [start, end] = [times[0]!, times.at(-1)!];
  const top = Math.max(...points.flatMap((point) => [point.price, point.high ?? 0])) * 1.04;
  const x = (index: number) => ((times[index]! - start) / (end - start)) * 100;
  const y = (value: number) => 100 - (value / top) * 100;
  const line = points.map((point, index) => `${index ? 'L' : 'M'}${x(index).toFixed(2)} ${y(point.price).toFixed(2)}`).join('');
  // A quarter without a range breaks the band rather than being drawn across.
  const runs: number[][] = [];
  points.forEach((point, index) => {
    if (point.low === undefined || point.high === undefined) return;
    if (index > 0 && points[index - 1]!.high !== undefined && runs.length) runs.at(-1)!.push(index); else runs.push([index]);
  });
  const band = runs.filter((run) => run.length > 1).map((run) => `M${run.map((index) => `${x(index).toFixed(2)} ${y(points[index]!.high!).toFixed(2)}`).join('L')}L${[...run].reverse().map((index) => `${x(index).toFixed(2)} ${y(points[index]!.low!).toFixed(2)}`).join('L')}Z`).join('');

  const active = picked ?? points.length - 1;
  const shown = points[active]!;
  const rangeOf = (point: Point) => point.low === undefined || point.high === undefined ? 'ไม่มีช่วงในวันนั้น' : range(point.low, point.high);
  const ticks = ticksUpTo(top * display.scale);
  const pick = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (!box.width) return;
    const at = ((event.clientX - box.left) / box.width) * 100;
    setPicked(points.reduce((best, _, index) => Math.abs(x(index) - at) < Math.abs(x(best) - at) ? index : best, 0));
  };
  const step = (event: KeyboardEvent) => {
    const move = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
    if (!move) return;
    event.preventDefault();
    setPicked(Math.min(points.length - 1, Math.max(0, active + move)));
  };
  const checks = history.below + history.inside + history.above;

  return (
    <div data-testid="fair-value-past" className="relative">
      <h3 className="mt-6 text-base font-semibold text-[var(--a-ink)]">ที่ผ่านมาเป็นอย่างไร</h3>
      <div className="mt-2 text-sm leading-6" aria-live="polite">
        <p className="text-[var(--a-ink-3)]">{formatThaiDateOnly(shown.date)}</p>
        <p className="flex items-center gap-2 text-[var(--a-ink-2)]">
          <span aria-hidden="true" className="h-0.5 w-4 shrink-0 rounded-full bg-[var(--a-link)]" />
          <span>ราคา</span><span className="font-semibold text-[var(--a-ink)]">{display.format(shown.price)}</span>
        </p>
        <p className="flex min-w-0 items-center gap-2 text-[var(--a-ink-2)]">
          <span aria-hidden="true" className="h-3 w-4 shrink-0 rounded-[3px] bg-[var(--a-flat)] opacity-70" />
          <span className="min-w-0 break-words"><span>ช่วงมูลค่าเหมาะสม</span> <span className="font-semibold text-[var(--a-ink)]">{rangeOf(shown)}</span></span>
        </p>
      </div>
      <div
        role="group"
        tabIndex={0}
        aria-label="ราคาและช่วงมูลค่าเหมาะสมย้อนหลัง ใช้ปุ่มลูกศรซ้ายขวาเพื่อเลื่อนวันที่"
        onPointerMove={pick}
        onPointerDown={pick}
        onPointerLeave={() => setPicked(null)}
        onKeyDown={step}
        onBlur={() => setPicked(null)}
        className="relative mr-14 mt-3 h-44 cursor-crosshair touch-pan-y border-b border-[var(--a-line)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--a-link)]"
      >
        <svg aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible">
          {ticks.map((tick) => <line key={tick} x1="0" x2="100" y1={y(tick / display.scale)} y2={y(tick / display.scale)} stroke="var(--a-line)" strokeWidth="1" vectorEffect="non-scaling-stroke" />)}
          <path d={band} fill="var(--a-flat)" opacity="0.7" />
          <path d={line} fill="none" stroke="var(--a-link)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        </svg>
        <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 w-px bg-[var(--a-ink-3)]" style={{ left: `${x(active)}%`, opacity: picked === null ? 0 : 1 }} />
        <span aria-hidden="true" className="pointer-events-none absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[var(--a-link)] ring-2 ring-[var(--a-alt)]" style={{ left: `${x(active)}%`, top: `${y(shown.price)}%` }} />
        {ticks.map((tick) => <span key={tick} aria-hidden="true" className="pointer-events-none absolute left-full ml-2 -translate-y-1/2 text-[13px] leading-5 tabular-nums text-[var(--a-ink-3)]" style={{ top: `${y(tick / display.scale)}%` }}>{tick.toLocaleString('en-US')}</span>)}
      </div>
      <div aria-hidden="true" className={`${styles.small} mr-14 mt-1 flex justify-between gap-4`}>
        <span>{formatThaiDateOnly(points[0]!.date)}</span><span>{formatThaiDateOnly(points.at(-1)!.date)}</span>
      </div>
      {checks >= MIN_CHECKS && (
        <p className="mt-3 break-words text-[15px] leading-7 text-[var(--a-ink-2)]">
          {`ย้อนดู ${checks} ครั้ง ราคาในอีก 1 ปีอยู่ในช่วง ${history.inside} ครั้ง สูงกว่าช่วง ${history.above} ครั้ง ต่ำกว่าช่วง ${history.below} ครั้ง`}
        </p>
      )}
      <p className={`${styles.small} mt-1`}>คำนวณย้อนหลังด้วยสูตรปัจจุบัน จากงบที่ยื่นแล้วในวันนั้น</p>
      {/* A table ignores the one-pixel width that hides it, so its box does the hiding. */}
      <div className="sr-only"><table>
        <caption>ที่ผ่านมาเป็นอย่างไร</caption>
        <tbody>{points.map((point) => <tr key={point.date}><th scope="row">{formatThaiDateOnly(point.date)}</th><td>{display.format(point.price)}</td><td>{rangeOf(point)}</td></tr>)}</tbody>
      </table></div>
    </div>
  );
}
