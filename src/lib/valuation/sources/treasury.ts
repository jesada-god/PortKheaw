import type { ValuationHttp } from './http';

/** FRED's own CSV of DGS10: the 10-year US Treasury yield, in percent. No key. */
export const TREASURY_URL = 'https://fred.stlouisfed.org/graph/fredgraph.csv?id=DGS10';

export interface YieldPoint { date: string; value: number }

/** Holidays carry an empty cell or a dot; they are skipped, not read as zero. */
export function parseTreasuryYields(csv: string): YieldPoint[] {
  return csv.split(/\r?\n/).flatMap((line) => {
    const match = /^(\d{4}-\d{2}-\d{2}),(-?\d+(?:\.\d+)?)$/.exec(line.trim());
    return match ? [{ date: match[1]!, value: Number(match[2]) / 100 }] : [];
  });
}

/** The last yield published on or before `date`; `null` if the newest is over ten days old. */
export function yieldOn(points: readonly YieldPoint[], date: string): number | null {
  const last = points.filter((point) => point.date <= date).at(-1);
  if (!last || Date.parse(date) - Date.parse(last.date) > 10 * 86_400_000) return null;
  return last.value;
}

/** The US Treasury's own table, which FRED republishes. Columns are found by name: they change. */
export function parseTreasuryTable(csv: string): YieldPoint[] {
  const [head = '', ...rows] = csv.split(/\r?\n/).map((line) => line.replaceAll('"', '').trim());
  const at = head.split(',').indexOf('10 Yr');
  if (at < 1) return [];
  return rows.flatMap((row) => {
    const cells = row.split(',');
    const day = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(cells[0]!);
    const value = Number(cells[at] || NaN);
    return day && Number.isFinite(value) ? [{ date: `${day[3]}-${day[1]}-${day[2]}`, value: value / 100 }] : [];
  }).sort((a, b) => a.date.localeCompare(b.date));
}

const LIMITS = { attempts: 1, timeoutMs: 8_000 };

/**
 * The official yield from whichever publisher answers first. FRED does not answer
 * our production servers, and waiting for it used up the whole run. `market` is the
 * traded yield, within a few hundredths of a percent, for when neither answers.
 */
export async function loadTreasuryYields(http: ValuationHttp, market: () => Promise<YieldPoint[]>, now = Date.now()): Promise<YieldPoint[]> {
  const from = new Date(now - 60 * 86_400_000).toISOString().slice(0, 10);
  const year = new Date(now).getUTCFullYear();
  const table = `https://home.treasury.gov/resource-center/data-chart-center/interest-rates/daily-treasury-rates.csv/${year}/all`
    + `?type=daily_treasury_yield_curve&field_tdr_date_value=${year}&_format=csv`;
  // An empty or stale list is no answer: in the first days of January the year's table has no rows.
  const recent = (points: YieldPoint[]) => {
    if (yieldOn(points, new Date(now).toISOString().slice(0, 10)) === null) throw new Error('Treasury yields are empty or old');
    return points;
  };
  try {
    return await Promise.any([
      http.text(table, {}, LIMITS).then(parseTreasuryTable).then(recent),
      http.text(`${TREASURY_URL}&cosd=${from}`, {}, LIMITS).then(parseTreasuryYields).then(recent),
    ]);
  } catch {
    return recent(await market());
  }
}
