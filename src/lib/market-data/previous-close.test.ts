import { describe, expect, it } from 'vitest';
import {
  activeContractSymbol,
  closeCalendarFor,
  dailyPreviousClose,
  expectedPreviousDate,
  lastRegularBarClose,
  resolvePreviousClose,
} from './previous-close';

const at = (iso: string) => Date.parse(iso) / 1_000;

describe('which date the previous close must belong to', () => {
  it('follows the US calendar through weekends, holidays and early closes', () => {
    expect(expectedPreviousDate('us-equity', '2026-12-23')).toBe('2026-12-22');
    expect(expectedPreviousDate('us-equity', '2026-12-21')).toBe('2026-12-18');
    // The 24th closes early but it is a real session with a real close.
    expect(expectedPreviousDate('us-equity', '2026-12-28')).toBe('2026-12-24');
    expect(expectedPreviousDate('us-equity', '2027-01-19')).toBe('2027-01-15');
  });

  it('gives Bitcoin yesterday, whatever day that was', () => {
    expect(expectedPreviousDate('every-day', '2026-12-26')).toBe('2026-12-25');
    expect(expectedPreviousDate('every-day', '2026-12-21')).toBe('2026-12-20');
  });

  it('classifies instruments that share a timezone but not a calendar', () => {
    expect(closeCalendarFor('NVDA', 'America/New_York')).toBe('us-equity');
    expect(closeCalendarFor('^VIX', 'America/Chicago')).toBe('us-equity');
    expect(closeCalendarFor('GC=F', 'America/New_York')).toBe('weekday');
    expect(closeCalendarFor('DX-Y.NYB', 'America/New_York')).toBe('weekday');
    expect(closeCalendarFor('BTC-USD', 'UTC')).toBe('every-day');
    expect(closeCalendarFor('7203.T', 'Asia/Tokyo')).toBe('unknown');
  });
});

describe('reading the daily rows', () => {
  const rows = [
    { date: '2026-12-21', close: 141.44 },
    { date: '2026-12-22', close: null },
    { date: '2026-12-23', close: 139 },
  ];

  it('never substitutes an older day for the missing one', () => {
    expect(dailyPreviousClose(rows, '2026-12-23', 'us-equity')).toBeNull();
    expect(dailyPreviousClose(rows, '2026-12-23', 'unknown')).toBeNull();
    expect(dailyPreviousClose(rows.filter((row) => row.close !== null), '2026-12-23', 'us-equity')).toBeNull();
  });

  it('does not call a shut market missing data', () => {
    const holiday = [{ date: '2026-12-24', close: 100 }, { date: '2026-12-25', close: null }];
    expect(dailyPreviousClose(holiday, '2026-12-28', 'us-equity')).toEqual({ date: '2026-12-24', close: 100 });
  });

  it('ignores the empty Sunday row the dollar index routinely carries', () => {
    const dollar = [{ date: '2026-12-18', close: 106 }, { date: '2026-12-20', close: null }];
    expect(dailyPreviousClose(dollar, '2026-12-21', 'weekday')).toEqual({ date: '2026-12-18', close: 106 });
  });
});

describe('settling on one close', () => {
  const expectedDate = '2026-12-22';

  it('uses the provider figure when the daily row is missing', () => {
    expect(resolvePreviousClose({ expectedDate, direct: 134.93, lastBar: 134.9 }))
      .toMatchObject({ status: 'ok', value: 134.93, source: 'provider-previous-close' });
  });

  it('uses the last bar only when nothing official is available', () => {
    expect(resolvePreviousClose({ expectedDate, lastBar: 134.9 }))
      .toMatchObject({ status: 'ok', value: 134.9, source: 'last-regular-bar' });
  });

  it('gives no number at all when sources disagree or are absent', () => {
    expect(resolvePreviousClose({ expectedDate, daily: 40.977, direct: 41.345 }))
      .toMatchObject({ status: 'conflict', value: null });
    expect(resolvePreviousClose({ expectedDate, direct: 141.44, lastBar: 134.9 }))
      .toMatchObject({ status: 'conflict', value: null });
    expect(resolvePreviousClose({ expectedDate })).toMatchObject({ status: 'missing', value: null });
  });
});

describe('the last bar of a session', () => {
  it('must reach the bell, which is 13:00 on an early close', () => {
    const bars = [
      { timestamp: at('2026-12-24T17:55:00Z'), close: 10 }, // 12:55 New York
      { timestamp: at('2026-12-24T19:30:00Z'), close: 11 }, // after the early bell
    ];
    expect(lastRegularBarClose(bars, '2026-12-24')).toBe(10);
    // The same 12:55 on a full day is lunchtime, not the close.
    expect(lastRegularBarClose([{ timestamp: at('2026-12-22T17:55:00Z'), close: 10 }], '2026-12-22')).toBeNull();
    expect(lastRegularBarClose([{ timestamp: at('2026-12-22T20:55:00Z'), close: 12 }], '2026-12-22')).toBe(12);
    expect(lastRegularBarClose(bars, '2026-12-25')).toBeNull();
  });
});

describe('the delivery contract behind a continuous future', () => {
  it('is read from the provider name, and refused when it cannot be', () => {
    expect(activeContractSymbol('SI=F', 'Silver Mar 27')).toBe('SIH27.CMX');
    expect(activeContractSymbol('CL=F', 'Crude Oil Feb 27')).toBe('CLG27.NYM');
    expect(activeContractSymbol('ES=F', 'E-Mini S&P 500 Mar 27')).toBe('ESH27.CME');
    expect(activeContractSymbol('SI=F', 'Silver')).toBeNull();
    expect(activeContractSymbol('NVDA', 'NVIDIA Mar 27')).toBeNull();
  });
});
