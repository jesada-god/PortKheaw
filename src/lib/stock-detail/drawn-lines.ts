import { useMemo, useSyncExternalStore } from 'react';
import { rememberOnAccount } from '@/src/lib/account-state/client';
import { parseStrikeLines, type StrikeLine } from '@/src/lib/analytics/chart-layers/strike-lines';
import { exchangeSessionDate, US_EQUITY_TIMEZONE } from '@/src/lib/market-data/session';

/**
 * Lines the reader sends from the options page to the chart, kept on this device and on the account.
 * The options page writes them; the chart's options tab draws them.
 */
const storageKey = (symbol: string) => `nexora:strike-lines:${symbol.toUpperCase()}:v1`;

export const DRAWN_LINES_ACCOUNT_KEY = 'strike-lines:';
const listeners = new Set<() => void>();

function readRaw(symbol: string): string | null {
  if (typeof window === 'undefined') return null;
  try { return window.localStorage.getItem(storageKey(symbol)); } catch { return null; /* storage is blocked */ }
}

function write(symbol: string, lines: readonly StrikeLine[]): void {
  window.localStorage.setItem(storageKey(symbol), JSON.stringify(lines));
  listeners.forEach((listener) => listener());
}

/** The lines still worth drawing: one from an expired contract is dropped. */
export function readDrawnLines(symbol: string, now?: string): StrikeLine[] {
  return liveLines(readRaw(symbol), now);
}

function liveLines(raw: string | null, now = new Date().toISOString()): StrikeLine[] {
  const today = exchangeSessionDate(now, US_EQUITY_TIMEZONE) ?? now.slice(0, 10);
  return parseStrikeLines(raw).filter((line) => line.visible && (line.expiration === null || line.expiration >= today));
}

/** Adds the lines, or takes them away when they are all there already. */
export function toggleDrawnLines(symbol: string, lines: readonly StrikeLine[], now?: string): StrikeLine[] {
  const current = readDrawnLines(symbol, now);
  const ids = new Set(lines.map((line) => line.id));
  const rest = current.filter((line) => !ids.has(line.id));
  const next = current.length - rest.length === ids.size ? rest : [...rest, ...lines];
  try { write(symbol, next); } catch { return current; }
  rememberOnAccount(`${DRAWN_LINES_ACCOUNT_KEY}${symbol.toUpperCase()}`, next);
  return next;
}

/** Takes the lines drawn on another device. */
export function adoptDrawnLines(symbol: string, value: unknown): void {
  const next = parseStrikeLines(JSON.stringify(value));
  if (JSON.stringify(next) !== JSON.stringify(parseStrikeLines(readRaw(symbol)))) write(symbol, next);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** The same lines, followed while the page is open. */
export function useDrawnLines(symbol: string, now?: string): StrikeLine[] {
  const raw = useSyncExternalStore(subscribe, () => readRaw(symbol), () => null);
  return useMemo(() => liveLines(raw, now), [raw, now]);
}
