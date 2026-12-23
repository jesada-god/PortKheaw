import type { OverviewPrice } from '@/src/lib/overview/types';
import { moveOf } from '@/src/lib/presentation/move';

/**
 * The close today's change is measured from. The price pipeline already sends
 * it, as `price` and `change`; null when either is missing, never a guess.
 */
export function previousCloseOf(item: Pick<OverviewPrice, 'price' | 'change'>): number | null {
  if (item.price === null || item.change === null) return null;
  const close = item.price - item.change;
  return Number.isFinite(close) && close > 0 ? close : null;
}

/** Room above and below the line, so its stroke is never cut at the edge. */
const PADDING = 6;

/**
 * The shape of the day against the previous close.
 *
 * The dashed line is the previous close and the scale always includes it, so
 * a line that sits above it is a stock that is up. The wash fills only the gap
 * between the two. With no previous close there is neither, just the line.
 *
 * The colour reads the same signed percentage as the figure beside it, so the
 * two cannot disagree: up, down, or gray when it barely moved or is unknown.
 *
 * Fewer than two points keeps the empty box, so rows do not reflow.
 */
export function MiniLine({ values, previousClose, changePercent, className = 'h-10' }: {
  values: number[];
  previousClose: number | null;
  changePercent: number | null;
  className?: string;
}) {
  if (values.length < 2) return <div className={className} aria-hidden="true" />;
  const scale = previousClose === null ? values : [...values, previousClose];
  const min = Math.min(...scale);
  const span = Math.max(...scale) - min;
  const y = (value: number) => (
    span === 0 ? 50 : PADDING + (1 - (value - min) / span) * (100 - PADDING * 2)
  );
  const points = values
    .map((value, index) => `${index / (values.length - 1) * 100},${y(value)}`)
    .join(' ');
  const base = previousClose === null ? null : y(previousClose);
  const move = moveOf(changePercent);
  const stroke = move === 'up' ? 'var(--positive)' : move === 'down' ? 'var(--negative)' : 'var(--text-muted)';
  return (
    /* `none` lets the line fill its box; `non-scaling-stroke` keeps every
       stroke at its own width however far the box is stretched. */
    <svg
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      role="img"
      aria-label="กราฟราคาระหว่างวัน"
      className={`block w-full overflow-visible ${className}`}
    >
      {base !== null && (
        <>
          <polygon points={`0,${base} ${points} 100,${base}`} fill={stroke} fillOpacity={0.1} stroke="none" />
          <line
            x1="0"
            x2="100"
            y1={base}
            y2={base}
            stroke="var(--text-muted)"
            strokeOpacity={0.7}
            strokeWidth="1"
            strokeDasharray="3 3"
            vectorEffect="non-scaling-stroke"
            data-testid="mini-line-previous-close"
          />
        </>
      )}
      <polyline
        points={points}
        fill="none"
        stroke={stroke}
        strokeWidth="2"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}
