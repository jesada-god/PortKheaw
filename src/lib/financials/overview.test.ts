import { describe, expect, it } from 'vitest';
import { barLabel, barShapes, earningsPriceText, marginStory, positionStory, readMetric } from './overview';
import type { PeriodValues, StatementPeriod } from './types';

/** Test inputs only: a made-up company, never shown to a reader. */
const ENDS = ['03-31', '06-30', '09-30', '12-31'];
const quarter = (fiscalYear: number, fiscalQuarter: 1 | 2 | 3 | 4, values: PeriodValues = {}): StatementPeriod =>
  ({ periodEnd: `${fiscalYear}-${ENDS[fiscalQuarter - 1]}`, fiscalYear, fiscalQuarter, values, derived: [] });
/** Consecutive quarters ending Q4 2025, with these margins in percent. */
const withMargins = (...margins: number[]) => margins.map((margin, index) => {
  const at = 2025 * 4 + 3 - (margins.length - 1 - index);
  return quarter(Math.floor(at / 4), (at % 4 + 1) as 1 | 2 | 3 | 4, { revenue: 1e9, netIncome: margin * 1e7 });
});

describe('the figure and its year-on-year line', () => {
  const read = (now: PeriodValues, before: PeriodValues | null, metric: 'revenue' | 'netIncome' | 'margin') => {
    const history = [...(before ? [quarter(2024, 4, before)] : []), quarter(2025, 4, now)];
    return readMetric(history.at(-1)!, history, metric, 'USD');
  };

  it('splits number from unit, in the reported currency', () => {
    const reading = read({ revenue: 115.84e9 }, { revenue: 57.01e9 }, 'revenue');
    expect(reading).toMatchObject({ title: 'ไตรมาส 4 ปีงบ 2025 (ล่าสุด)', number: '115.84', unit: 'พันล้าน USD' });
    expect(reading.change).toEqual({ text: '+103.2%', note: 'จากปีก่อน', direction: 'up' });
  });

  it('marks a fall, and gives a margin in points', () => {
    expect(read({ revenue: 8e9 }, { revenue: 10e9 }, 'revenue').change).toMatchObject({ text: '-20.0%', direction: 'down' });
    const margin = read({ revenue: 10e9, netIncome: 3e9 }, { revenue: 10e9, netIncome: 2.5e9 }, 'margin');
    expect(margin).toMatchObject({ number: '30.0', unit: '%', change: { text: '+5.0 จุด', direction: 'up' } });
  });

  it('gives no percentage on a zero or negative base', () => {
    for (const before of [0, -2e9]) {
      const { change } = read({ netIncome: 3e9 }, { netIncome: before }, 'netIncome');
      expect(change?.direction).toBeNull();
      expect(change?.note).toContain('เทียบเป็นเปอร์เซ็นต์ไม่ได้');
    }
  });

  it('says a profit became a loss', () => {
    expect(read({ netIncome: -1e9 }, { netIncome: 2e9 }, 'netIncome'))
      .toMatchObject({ number: '-1.00', change: { text: 'พลิกจากกำไรเป็นขาดทุน', note: '', direction: 'down' } });
  });

  it('compares with the same fiscal quarter, never four places back', () => {
    // Q4 2024 is missing, so four places back is Q3 2024.
    const history = [quarter(2024, 3, { revenue: 1e9 }), ...([1, 2, 3, 4] as const).map((q) => quarter(2025, q, { revenue: 2e9 }))];
    expect(readMetric(history[4], history, 'revenue', 'USD').change).toMatchObject({ text: '', note: 'ไม่มีข้อมูลปีก่อนให้เทียบ' });
    expect(readMetric(history[3], history, 'revenue', 'USD').change?.text).toBe('+100.0%');
  });

  it('adds EPS to net income only, and only when reported', () => {
    expect(read({ netIncome: 3e9, dilutedEps: 2.7 }, null, 'netIncome').eps).toBe('EPS ปรับลด 2.70 USD');
    expect(read({ netIncome: 3e9 }, null, 'netIncome').eps).toBeNull();
    expect(read({ revenue: 3e9, dilutedEps: 2.7 }, null, 'revenue').eps).toBeNull();
  });

  it('has no number for a blank or a margin on no revenue', () => {
    expect(read({}, { revenue: 1e9 }, 'revenue')).toMatchObject({ number: null, change: null });
    expect(read({ revenue: 0, netIncome: -1e9 }, null, 'margin').number).toBeNull();
  });
});

describe('the margin answer', () => {
  it.each([
    [[71, 62, 56.4], 'ลดลงสองไตรมาสติด', true],
    [[50, 40, 30, 20], 'ลดลงสามไตรมาสติด', true],
    [[20, 22, 25], 'เพิ่มขึ้นสองไตรมาสติด', false],
    [[25, 20, 22], 'เพิ่มขึ้นจากไตรมาสก่อน', false],
    [[20, 25, 22], 'ลดลงจากไตรมาสก่อน', true],
    [[30, 25, 24.6], 'ใกล้เคียงไตรมาสก่อน', false],
    [[30, 29.7, 25], 'ลดลงจากไตรมาสก่อน', true],
    [[30, 25, 24.5], 'ลดลงสองไตรมาสติด', true],
    [[10, 5, -3], 'ยังขาดทุน', true],
    [[-30, -20, -10], 'ยังขาดทุน', false],
    [[20], 'ไม่มีข้อมูลไตรมาสก่อนให้เทียบ', false],
  ])('%j → %s', (margins, text, falling) => {
    expect(marginStory(withMargins(...margins))).toMatchObject({ text, falling });
  });

  it('does not count across a missing quarter', () => {
    const four = withMargins(50, 40, 30, 20);
    expect(marginStory([four[0], four[2], four[3]]).text).toBe('ลดลงจากไตรมาสก่อน');
    expect(marginStory([four[0], four[1], four[3]]).text).toBe('ไม่มีข้อมูลไตรมาสก่อนให้เทียบ');
  });

  it('has no answer without a margin', () => {
    expect(marginStory([quarter(2025, 4, { revenue: 1e9 })]).text).toBe('ไม่มีข้อมูล');
  });
});

describe('cash against borrowings', () => {
  const story = (values: PeriodValues) => positionStory(quarter(2025, 4, values));

  it('adds short-term investments to cash', () => {
    expect(story({ cash: 2e9, shortTermInvestments: 5e9, debt: 6e9 })).toMatchObject({ text: 'เงินสดมากกว่าหนี้เงินกู้', funds: 7e9 });
    expect(story({ cash: 2e9, debt: 6e9 })).toMatchObject({ text: 'หนี้เงินกู้มากกว่าเงินสด', cashOnly: true });
  });

  it('says there is no debt for a reported zero, never for a blank', () => {
    expect(story({ cash: 2e9, debt: 0 }).text).toBe('ไม่มีหนี้เงินกู้');
    expect(story({ cash: 2e9 })).toMatchObject({ text: 'ไม่มีข้อมูลหนี้เงินกู้', debt: null });
    expect(story({ shortTermInvestments: 2e9, debt: 1e9 }).text).toBe('ไม่มีข้อมูลเงินสด');
    expect(story({}).text).toBe('ไม่มีข้อมูล');
  });
});

describe('bars', () => {
  it('hangs a loss below the zero line and leaves a blank undrawn', () => {
    expect(barShapes([30, null, -10], 200)).toEqual([{ top: 0, height: 150 }, null, { top: 150, height: 50 }]);
  });

  it('stays finite and inside the frame when everything is zero or a loss', () => {
    for (const shape of [...barShapes([0, 0], 190), ...barShapes([-5, -1], 190), ...barShapes([1e9, -1], 190)]) {
      expect(shape!.top).toBeGreaterThanOrEqual(0);
      expect(shape!.top + shape!.height).toBeLessThanOrEqual(190 + 1e-9);
    }
  });

  it('writes the fiscal year on the first bar and every Q1', () => {
    const periods = [quarter(2024, 3), quarter(2024, 4), quarter(2025, 1), quarter(2025, 2)];
    expect(periods.map((period, index) => barLabel(period, index).year)).toEqual(['FY24', '', 'FY25', '']);
  });
});

it('words P/E for a ratio, a loss and a gap', () => {
  expect(earningsPriceText({ kind: 'ratio', value: 15.08, method: '' })).toBe('15.1 เท่า');
  expect(earningsPriceText({ kind: 'loss', method: '' })).toBe('คิด P/E ไม่ได้ เพราะยังขาดทุน');
  expect(earningsPriceText({ kind: 'unavailable', reason: '' })).toBe('ไม่มีข้อมูล');
});
