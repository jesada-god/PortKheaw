import { writeFileSync } from 'node:fs';
import { MARKET_EVENTS } from '@/src/lib/market-events/calendar';
import { utcDayOf } from '@/src/lib/market-events/release-figures';
import { periodKeyOf } from '@/src/lib/market-events/release-period';
import type { MarketEventKind } from '@/src/lib/market-events/types';

/**
 * `npm run backfill:event-history` — writes `src/data/market-event-history.json`.
 *
 * Every value is computed from the agency's own series as FRED republishes it.
 * `published` asks ALFRED for the series AS IT STOOD on the release day, because
 * a revised number is not what the market saw. A period the agency never
 * published (October 2025, the shutdown) is left out, and so is any change that
 * would need it.
 */
const OUT = 'src/data/market-event-history.json';
const KEEP = 12;
const PARALLEL = 6;

type Point = { date: string; value: number };
const round = (value: number, digits: number) => Number(value.toFixed(digits));
const monthsBack = (date: string, months: number) => {
  const total = Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1 - months;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}-01`;
};
const change = (months: number, compute: (now: number, then: number) => number) => (points: Point[]) => {
  const byDate = new Map(points.map((point) => [point.date, point.value]));
  return points.flatMap(({ date, value }) => {
    const then = byDate.get(monthsBack(date, months));
    return then === undefined ? [] : [{ period: date.slice(0, 7), value: compute(value, then) }];
  });
};
const percent = (now: number, then: number) => round((now / then - 1) * 100, 1);

const SERIES: Record<Exclude<MarketEventKind, 'FOMC'>, {
  id: string; toPeriods: (points: Point[]) => { period: string; value: number }[];
}> = {
  CPI: { id: 'CPIAUCNS', toPeriods: change(12, percent) },
  PCE: { id: 'PCEPILFE', toPeriods: change(12, percent) },
  PPI: { id: 'PPIFIS', toPeriods: change(1, percent) },
  NFP: { id: 'PAYEMS', toPeriods: change(1, (now, then) => round(now - then, 0)) },
  GDP: {
    id: 'A191RL1Q225SBEA',
    toPeriods: (points) => points.map(({ date, value }) => ({
      period: `${date.slice(0, 4)}-Q${(Number(date.slice(5, 7)) + 2) / 3}`, value: round(value, 1),
    })),
  },
  JOBLESS_CLAIMS: {
    id: 'ICSA', toPeriods: (points) => points.map(({ date, value }) => ({ period: date, value: value / 1_000 })),
  },
};
/** Decision days before the calendar starts, from federalreserve.gov/monetarypolicy/fomccalendars.htm. */
const EARLIER_FOMC = [
  '2025-06-18', '2025-07-30', '2025-09-17', '2025-10-29', '2025-12-10',
  '2026-01-28', '2026-03-18', '2026-04-29', '2026-06-17', '2026-07-29',
];

async function read(url: string): Promise<Point[]> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(20_000) });
      const text = await response.text();
      if (!response.ok || !text.startsWith('observation_date')) throw new Error(`${response.status} for ${url}`);
      return text.trim().split(/\r?\n/).slice(1).flatMap((line) => {
        const [date, value] = line.split(',');
        return value && value !== '.' ? [{ date, value: Number(value) }] : [];
      });
    } catch (error) {
      if (attempt === 3) throw error;
    }
  }
}
const current = (id: string) => read(`https://fred.stlouisfed.org/graph/fredgraph.csv?id=${id}&cosd=2024-01-01`);
const asOf = (id: string, day: string) =>
  read(`https://alfred.stlouisfed.org/graph/alfredgraph.csv?id=${id}&cosd=2024-01-01&vintage_date=${day}`);

const today = new Date();
const past = MARKET_EVENTS.filter((event) => Date.parse(event.at) < today.valueOf());
const rates = new Map((await current('DFEDTARU')).map((point) => [point.date, point.value]));
/** The new range takes effect the day after the decision. */
const rateAfter = (day: string) => rates.get(new Date(Date.parse(day) + 86_400_000).toISOString().slice(0, 10));

const history: Partial<Record<MarketEventKind, { period: string; value: number }[]>> = {};
await Promise.all(Object.entries(SERIES).map(async ([kind, series]) => {
  history[kind as MarketEventKind] = series.toPeriods(await current(series.id)).slice(-KEEP);
}));
history.FOMC = [...EARLIER_FOMC, ...past.filter((event) => event.kind === 'FOMC').map((event) => utcDayOf(event.at))]
  .flatMap((period) => { const value = rateAfter(period); return value === undefined ? [] : [{ period, value }]; })
  .slice(-KEEP);

const published: Record<string, number> = {};
const missing: string[] = [];
for (let start = 0; start < past.length; start += PARALLEL) {
  await Promise.all(past.slice(start, start + PARALLEL).map(async (event) => {
    const day = utcDayOf(event.at);
    const value = event.kind === 'FOMC'
      ? rateAfter(day)
      : SERIES[event.kind].toPeriods(await asOf(SERIES[event.kind].id, day))
        .find((point) => point.period === periodKeyOf(event))?.value;
    if (value === undefined) missing.push(event.id);
    else published[event.id] = value;
  }));
}

const kinds = Object.keys(history).sort() as MarketEventKind[];
writeFileSync(OUT, `${JSON.stringify({
  _README: ['Generated by `npm run backfill:event-history`. Do not edit by hand.'],
  _generatedOn: today.toISOString().slice(0, 10),
  published: Object.fromEntries(past.filter((event) => event.id in published).map((event) => [event.id, published[event.id]])),
  history: Object.fromEntries(kinds.map((kind) => [kind, history[kind]])),
}, null, 1)}\n`);
console.log(`${Object.keys(published).length} published, missing: ${missing.join(', ') || 'none'}`);
