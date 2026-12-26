import 'server-only';
import { tickerKey } from '@/src/lib/financials/service';
import { getValuationStore } from './store';

export interface ValueBand { low: number; high: number }
const KEEP_MS = 10 * 60_000;
let kept: { at: number; bands: Record<string, [number, number]> } | null = null;

/** The fair-value range of each listed stock that has one. The job writes them once a day. Never rejects. */
export async function loadValueBands(symbols: readonly string[]): Promise<Record<string, ValueBand>> {
  try {
    if (!kept || Date.now() - kept.at > KEEP_MS) {
      const saved = await getValuationStore()?.getState('bands') as { bands?: Record<string, [number, number]> } | null | undefined;
      kept = { at: Date.now(), bands: saved?.bands ?? {} };
    }
    const { bands } = kept;
    return Object.fromEntries(symbols.flatMap((symbol) => {
      const key = tickerKey(symbol);
      return Object.hasOwn(bands, key) ? [[symbol, { low: bands[key]![0], high: bands[key]![1] }]] : [];
    }));
  } catch (error) {
    console.error('[valuation] bands could not be read', { message: error instanceof Error ? error.message : String(error) });
    return {};
  }
}
