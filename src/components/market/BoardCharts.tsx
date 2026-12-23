'use client';

import { useRef, useState } from 'react';
import type { BoardInstrument } from '@/src/lib/market-overview/board-catalog';
import type { BoardRange, BoardSeries } from '@/src/lib/market-overview/board-types';
import { boardMove, boardNumber, boardPointTime } from '@/src/lib/market-overview/board-words';
import type { Move } from '@/src/lib/presentation/move';
import { cn } from '@/src/utils/cn';

/**
 * Both charts scale to the line AND its base price, so the dashed base is
 * always on the picture: a line that ends above it is up, and that is the same
 * fact the percentage states.
 */

export const MOVE_TEXT: Readonly<Record<Move, string>> = {
  up: 'text-[var(--positive)]',
  down: 'text-[var(--negative)]',
  flat: 'text-[var(--flat)]',
  unknown: 'text-[var(--text-muted)]',
};

const MOVE_STROKE: Readonly<Record<Move, string>> = {
  up: 'var(--positive)', down: 'var(--negative)', flat: 'var(--flat)', unknown: 'var(--text-muted)',
};

function geometry(series: BoardSeries, padding: number) {
  const values = series.points.map(([, value]) => value);
  const min = Math.min(series.basePrice, ...values);
  const max = Math.max(series.basePrice, ...values);
  const span = max - min || 1;
  const y = (value: number) => padding + (1 - (value - min) / span) * (100 - padding * 2);
  const x = (index: number) => (values.length < 2 ? 100 : index / (values.length - 1) * 100);
  return { x, y, path: values.map((value, index) => `${x(index)},${y(value)}`).join(' ') };
}

export function BoardSparkline({ instrument, series, className }: {
  instrument: BoardInstrument; series: BoardSeries | null; className?: string;
}) {
  // Two points are needed for a line; with fewer there is nothing to draw.
  if (!series || series.points.length < 2) return <span aria-hidden="true" className={className} />;
  const { path, y } = geometry(series, 6);
  return (
    <svg
      viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" focusable="false"
      className={cn('block overflow-visible', className)}
      data-testid={`market-spark-${instrument.key}`}
    >
      <line
        x1="0" x2="100" y1={y(series.basePrice)} y2={y(series.basePrice)}
        stroke="var(--border-strong)" strokeWidth="1" strokeDasharray="3 3" vectorEffect="non-scaling-stroke"
      />
      <polyline
        points={path} fill="none" stroke={MOVE_STROKE[boardMove(instrument, series)]}
        strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

export function BoardChart({ instrument, series, range, now }: {
  instrument: BoardInstrument; series: BoardSeries; range: BoardRange; now: string;
}) {
  const [active, setActive] = useState<number | null>(null);
  const plot = useRef<HTMLDivElement>(null);
  const { points } = series;
  const last = points.length - 1;
  const index = active === null ? null : Math.min(active, last);
  const { path, x, y } = geometry(series, 8);
  const move = boardMove(instrument, series);

  const point = (clientX: number) => {
    const box = plot.current?.getBoundingClientRect();
    if (!box || box.width === 0) return;
    const ratio = Math.min(1, Math.max(0, (clientX - box.left) / box.width));
    setActive(Math.round(ratio * last));
  };
  const shown = points[index ?? last]!;

  return (
    <div>
      <p className="flex min-h-6 flex-wrap items-baseline justify-between gap-x-3 home-caption" data-testid="board-chart-readout">
        <span>{boardPointTime(shown[0], range, now)}</span>
        <span className="font-semibold tabular-nums text-[var(--text)]">{boardNumber(instrument, shown[1])}</span>
      </p>
      <div
        ref={plot}
        role="img"
        tabIndex={0}
        aria-label={`กราฟ ${instrument.name} จาก ${boardNumber(instrument, series.basePrice)} เป็น ${boardNumber(instrument, points[last]![1])} กดลูกศรซ้ายขวาเพื่อดูแต่ละจุด`}
        className="relative h-56 touch-pan-y rounded-[var(--radius-mark)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] sm:h-72"
        onPointerMove={(event) => point(event.clientX)}
        onPointerDown={(event) => point(event.clientX)}
        onPointerLeave={() => setActive(null)}
        onBlur={() => setActive(null)}
        onKeyDown={(event) => {
          const step = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
          if (!step) return;
          event.preventDefault();
          setActive((current) => Math.min(last, Math.max(0, (current ?? last) + step)));
        }}
        data-testid="board-chart"
      >
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" className="absolute inset-0 size-full overflow-visible">
          <line
            x1="0" x2="100" y1={y(series.basePrice)} y2={y(series.basePrice)}
            stroke="var(--text-muted)" strokeWidth="1" strokeDasharray="4 4" vectorEffect="non-scaling-stroke"
          />
          <polyline
            points={path} fill="none" stroke={MOVE_STROKE[move]} strokeWidth="2"
            strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke"
          />
          {index !== null && (
            <line
              x1={x(index)} x2={x(index)} y1="0" y2="100"
              stroke="var(--border-strong)" strokeWidth="1" vectorEffect="non-scaling-stroke"
            />
          )}
        </svg>
        <span
          aria-hidden="true"
          className="absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-[var(--surface)]"
          style={{ left: `${x(index ?? last)}%`, top: `${y(shown[1])}%`, background: MOVE_STROKE[move] }}
        />
      </div>
      <p className="mt-1 flex justify-between gap-3 home-caption tabular-nums" aria-hidden="true">
        <span>{boardPointTime(points[0]![0], range, now)}</span>
        <span>{boardPointTime(points[last]![0], range, now)}</span>
      </p>
      <p className="mt-1 flex items-center gap-2 home-caption">
        <span aria-hidden="true" className="w-5 border-t border-dashed border-[var(--text-muted)]" />
        {range === '1D' ? 'เส้นประคือราคาปิดวันก่อน' : 'เส้นประคือราคาเริ่มต้นของช่วงนี้'} {boardNumber(instrument, series.basePrice)}
      </p>
    </div>
  );
}
