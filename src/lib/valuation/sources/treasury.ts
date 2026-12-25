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

export async function loadTreasuryYields(http: ValuationHttp): Promise<YieldPoint[]> {
  const from = new Date(Date.now() - 60 * 86_400_000).toISOString().slice(0, 10);
  const points = parseTreasuryYields(await http.text(`${TREASURY_URL}&cosd=${from}`));
  if (points.length === 0) throw new Error('Treasury yields are empty');
  return points;
}
