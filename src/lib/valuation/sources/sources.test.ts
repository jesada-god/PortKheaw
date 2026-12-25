import { describe, expect, it, vi } from 'vitest';
import { loadMonthlyCloses } from './bars';
import { createHttp } from './http';
import { loadMarketYields } from './market-yield';
import { loadTreasuryYields, parseTreasuryTable, parseTreasuryYields, yieldOn } from './treasury';

const noPause = async () => undefined;

describe('bond yield', () => {
  const points = parseTreasuryYields('observation_date,DGS10\n2026-12-21,5.02\n2026-12-22,.\n2026-12-23,\n2026-12-24,4.98\n');
  it('reads percent and skips holidays instead of reading zero', () => {
    expect(points).toEqual([{ date: '2026-12-21', value: expect.closeTo(0.0502, 10) }, { date: '2026-12-24', value: expect.closeTo(0.0498, 10) }]);
  });
  it('uses the last one published by the day, unless it is old', () => {
    expect(yieldOn(points, '2026-12-23')).toBeCloseTo(0.0502, 10);
    expect(yieldOn(points, '2026-12-01')).toBeNull();
    expect(yieldOn(points, '2027-02-01')).toBeNull();
  });
});

describe('where the bond yield comes from', () => {
  const now = Date.parse('2026-12-25T05:00:00Z');
  const table = 'Date,"1 Mo","1.5 Month","10 Yr","30 Yr"\n12/24/2026,4.35,4.44,5.04,5.43\n12/23/2026,4.35,,5.03,5.42\n';
  const fred = 'observation_date,DGS10\n2026-12-23,5.03\n';
  const market = vi.fn(async () => [{ date: '2026-12-24', value: 0.05028 }]);
  const http = (treasury: () => Promise<string>, other: () => Promise<string>) =>
    ({ text: vi.fn((url: string) => url.includes('treasury.gov') ? treasury() : other()) });
  const never = () => new Promise<string>(() => {});
  const down = async () => { throw new Error('down'); };

  it('reads the 10-year column by name, oldest day first', () => {
    expect(parseTreasuryTable(table)).toEqual([{ date: '2026-12-23', value: expect.closeTo(0.0503, 10) }, { date: '2026-12-24', value: expect.closeTo(0.0504, 10) }]);
    expect(parseTreasuryTable('<html>busy</html>')).toEqual([]);
    expect(parseTreasuryTable('Date,"10 Yr"\n12/24/2026,\n')).toEqual([]);
  });
  it('does not wait for a publisher that never answers', async () => {
    const source = http(async () => table, never);
    expect((await loadTreasuryYields(source, market, now)).at(-1)?.value).toBeCloseTo(0.0504, 10);
    expect(source.text.mock.calls.every((call) => (call as unknown[])[2] && ((call as unknown[])[2] as { attempts: number }).attempts === 1)).toBe(true);
    expect((await loadTreasuryYields(http(never, async () => fred), market, now)).at(-1)?.date).toBe('2026-12-23');
    expect(market).not.toHaveBeenCalled();
  });
  it('uses the traded yield when both are down or have nothing recent', async () => {
    expect(await loadTreasuryYields(http(down, down), market, now)).toEqual(await market());
    expect(await loadTreasuryYields(http(async () => 'Date,"10 Yr"\n', down), market, now)).toEqual(await market());
    await expect(loadTreasuryYields(http(down, down), async () => [], now)).rejects.toThrow('empty or old');
  });
  it('reads the traded yield in percent and skips days without one', async () => {
    const json = vi.fn(async () => ({ chart: { result: [{ timestamp: [Date.parse('2026-12-23T13:20:00Z') / 1000, Date.parse('2026-12-24T13:20:00Z') / 1000], indicators: { quote: [{ close: [5.01, null] }] } }] } }));
    expect(await loadMarketYields({ json } as never)).toEqual([{ date: '2026-12-23', value: expect.closeTo(0.0501, 10) }]);
  });
});

describe('month-end prices', () => {
  const answer = (bars: unknown, next: string | null = null) => JSON.stringify({ bars, next_page_token: next });
  function source() {
    const urls: URL[] = [];
    return { urls, text: vi.fn(async (raw: string) => {
      const url = new URL(raw);
      urls.push(url);
      if (url.searchParams.get('timeframe') === '1Day') return answer({ 'BRK.B': [{ t: '2024-04-10T04:00:00Z', c: 407 }] });
      return url.searchParams.get('page_token')
        ? answer({ 'BRK.B': [{ t: '2024-03-01T05:00:00Z', c: 410 }, { t: '2024-04-01T04:00:00Z', c: 999 }] })
        : answer({ 'BRK.B': [{ t: '2024-02-01T05:00:00Z', c: 400 }] }, 'more');
    }) };
  }
  const options = { keyId: 'k', secretKey: 's', session: '2024-04-10', from: '2019-01-01', now: Date.parse('2024-04-11T15:00:00Z') };
  it('dates a bar at its month end and closes the running month with the session itself', async () => {
    const http = source();
    // 999 is the running month's bar, which already holds the next day's trades.
    expect((await loadMonthlyCloses(['BRK-B'], { ...options, http })).get('BRK-B')).toEqual([
      { date: '2024-02-29', close: 400 }, { date: '2024-03-31', close: 410 }, { date: '2024-04-10', close: 407 },
    ]);
  });
  it('asks for split-adjusted prices at least fifteen minutes old', async () => {
    const http = source();
    await loadMonthlyCloses(['BRK-B'], { ...options, http });
    for (const url of http.urls) {
      expect(url.searchParams.get('symbols')).toBe('BRK.B');
      expect(url.searchParams.get('adjustment')).toBe('split');
      expect(Date.parse(url.searchParams.get('end')!)).toBeLessThanOrEqual(options.now - 15 * 60_000);
    }
  });
});

describe('requests', () => {
  it('gives up at once when told to try once', async () => {
    const hung = vi.fn<typeof fetch>((_, init) => new Promise((_resolve, reject) => { init!.signal!.addEventListener('abort', () => reject(new Error('timed out'))); }));
    await expect(createHttp(hung, noPause).text('https://a.test/x', {}, { attempts: 1, timeoutMs: 20 })).rejects.toThrow('timed out');
    expect(hung).toHaveBeenCalledTimes(1);
  });
  it('tries again after a server fault, not after a refusal', async () => {
    const flaky = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response('', { status: 503 })).mockResolvedValue(new Response('ok'));
    expect(await createHttp(flaky, noPause).text('https://a.test/x')).toBe('ok');
    const refused = vi.fn<typeof fetch>(async () => new Response('', { status: 403 }));
    await expect(createHttp(refused, noPause).text('https://a.test/x?key=1')).rejects.toThrow('a.test responded 403');
    expect(refused).toHaveBeenCalledTimes(1);
  });
});
