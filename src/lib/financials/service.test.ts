import { describe, expect, it, vi } from 'vitest';
import { SecNotFoundError } from './sec-client';
import { createFinancialsLoader } from './service';

const tickers = { 0: { ticker: 'BRK-B', cik_str: 1067983 }, 1: { ticker: 'SPY', cik_str: 884394 } };
const row = { start: '2025-01-01', end: '2025-12-31', val: 100, filed: '2026-02-15', form: '10-K', fy: 2025, fp: 'FY' };
const payload = { facts: { 'us-gaap': { Revenues: { units: { USD: [row] } }, NetIncomeLoss: { units: { USD: [row] } } } } };
const passThrough = <T,>(_key: string[], _ttl: number, load: () => Promise<T>) => load();
const json = async (url: string) => {
  if (url.includes('company_tickers')) return tickers;
  if (url.includes('0000884394')) throw new SecNotFoundError(url);
  return payload;
};

describe('loading company accounts', () => {
  it('finds a share class however its ticker is written', async () => {
    const load = createFinancialsLoader({ json, splits: async () => [], cached: passThrough });
    expect((await load('BRK.B')).status).toBe('available');
  });
  it('separates an unknown ticker from a filer without accounts', async () => {
    const load = createFinancialsLoader({ json, splits: async () => [], cached: passThrough });
    expect(await load('NOPE')).toEqual({ status: 'unavailable', reason: 'not-listed' });
    expect(await load('SPY')).toEqual({ status: 'unavailable', reason: 'no-statements' });
  });
  it('shares one request between readers who ask together', async () => {
    const fetcher = vi.fn(json);
    const load = createFinancialsLoader({ json: fetcher, splits: async () => [], cached: passThrough });
    await Promise.all([load('BRK-B'), load('BRK-B')]);
    expect(fetcher).toHaveBeenCalledTimes(2); // the ticker list and one company
  });
  it('marks the answer, and does not share it for hours, when splits could not be checked', async () => {
    const stored = vi.fn();
    const cached = async <T,>(key: string[], _ttl: number, run: () => Promise<T>) => { const value = await run(); stored(key[0]); return value; };
    const load = createFinancialsLoader({ json, splits: async () => { throw new Error('down'); }, cached });
    expect(await load('BRK-B')).toMatchObject({ status: 'available', data: { splitsVerified: false } });
    expect(stored).not.toHaveBeenCalledWith('company-financials-v1');
  });
  it('lets an outage fail instead of answering with nothing', async () => {
    const load = createFinancialsLoader({
      json: async (url) => { if (url.includes('company_tickers')) return tickers; throw new Error('SEC responded 503'); },
      splits: async () => [], cached: passThrough,
    });
    await expect(load('BRK-B')).rejects.toThrow('503');
  });
});
