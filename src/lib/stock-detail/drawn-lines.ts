import { parseStrikeLines, type StrikeLine } from '@/src/lib/analytics/chart-layers/strike-lines';
import { exchangeSessionDate, US_EQUITY_TIMEZONE } from '@/src/lib/market-data/session';

/**
 * Lines the reader sends from the options page to the chart, kept on this device.
 * The options page writes them; the chart's options tab draws them.
 */
const storageKey = (symbol: string) => `nexora:strike-lines:${symbol.toUpperCase()}:v1`;

/** The lines still worth drawing: one from an expired contract is dropped. */
export function readDrawnLines(symbol: string, now = new Date().toISOString()): StrikeLine[] {
  if (typeof window === 'undefined') return [];
  const today = exchangeSessionDate(now, US_EQUITY_TIMEZONE) ?? now.slice(0, 10);
  let raw: string | null = null;
  try { raw = window.localStorage.getItem(storageKey(symbol)); } catch { /* storage is blocked */ }
  return parseStrikeLines(raw).filter((line) => line.visible && (line.expiration === null || line.expiration >= today));
}

/** Adds the lines, or takes them away when they are all there already. */
export function toggleDrawnLines(symbol: string, lines: readonly StrikeLine[], now?: string): StrikeLine[] {
  const current = readDrawnLines(symbol, now);
  const ids = new Set(lines.map((line) => line.id));
  const rest = current.filter((line) => !ids.has(line.id));
  const next = current.length - rest.length === ids.size ? rest : [...rest, ...lines];
  try { window.localStorage.setItem(storageKey(symbol), JSON.stringify(next)); } catch { return current; }
  return next;
}
