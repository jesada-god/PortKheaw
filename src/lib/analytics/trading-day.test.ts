import { afterEach, describe, expect, it, vi } from 'vitest';
import { barDayKey } from './trading-day';

afterEach(() => { vi.restoreAllMocks(); vi.resetModules(); });

describe('barDayKey', () => {
  it('reads a US bar on New York’s clock and a 24/7 daily bar on UTC', () => {
    expect(barDayKey(Date.parse('2026-12-17T03:00:00Z') / 1_000)).toBe('2026-12-16');
    expect(barDayKey(Date.parse('2026-12-17T00:00:00Z') / 1_000)).toBe('2026-12-17');
  });

  it('is year first even where the browser writes en-CA month first', async () => {
    const RealFormat = Intl.DateTimeFormat;
    vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(function (locale?: string, options?: Intl.DateTimeFormatOptions) {
      return new RealFormat(locale === 'en-CA' ? 'en-US' : locale, options);
    } as unknown as typeof Intl.DateTimeFormat);
    vi.resetModules();
    const monthFirst = await import('./trading-day');
    expect(monthFirst.barDayKey(Date.parse('2026-12-16T14:30:00Z') / 1_000)).toBe('2026-12-16');
  });
});
