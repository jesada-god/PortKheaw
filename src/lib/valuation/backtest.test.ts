import { describe, expect, it } from 'vitest';
import { blend, calibrate, measureErrors, rankCorrelation, score, type Observation } from './backtest';

const observation = (change: Partial<Observation> = {}): Observation => ({
  symbol: 'A', date: '2018-12-31', category: 'steady', price: 100, future: 110,
  methods: [{ id: 'dcf', value: 100 }, { id: 'own-pe', value: 120 }], ...change,
});

describe('scoring', () => {
  it('measures the middle log error of each method', () => {
    const errors = measureErrors([observation(), observation({ future: 100 })]);
    expect(errors.steady!.dcf).toEqual({ error: expect.closeTo(Math.log(1.1) / 2, 10), samples: 2 });
  });
  it('scores only what the app would show', () => {
    expect(blend(observation({ methods: [{ id: 'dcf', value: 100 }] }), { useTuned: false, errors: {} })).toBeNull();
    expect(blend(observation({ methods: [{ id: 'dcf', value: 40 }, { id: 'own-pe', value: 100 }] }), { useTuned: false, errors: {} })).toBeNull();
    expect(blend(observation(), { useTuned: false, errors: {} })).toBeCloseTo(110, 10);
    expect(score([observation(), observation({ methods: [] })], { useTuned: false, errors: {} })).toMatchObject({ samples: 1, considered: 2 });
  });
  it('correlates ranks, ties included', () => {
    expect(rankCorrelation([1, 2, 3, 4], [10, 20, 30, 40])).toBeCloseTo(1, 12);
    expect(rankCorrelation([1, 2, 3, 4], [9, 7, 5, 1])).toBeCloseTo(-1, 12);
    expect(rankCorrelation([1, 1, 1], [1, 2, 3])).toBeNull();
  });
});

describe('choosing weights', () => {
  const periods = { tuneTo: '2019-12-31', testFrom: '2020-12-31' };
  // In the tuning years the P/E is right and the DCF is far too low.
  const past = Array.from({ length: 300 }, () => observation({ future: 120, methods: [{ id: 'dcf', value: 70 }, { id: 'own-pe', value: 118 }] }));
  const later = (dcf: number, pe: number) => Array.from({ length: 50 }, () => observation({ date: '2021-03-31', future: 120, methods: [{ id: 'dcf', value: dcf }, { id: 'own-pe', value: pe }] }));
  it('keeps tuned weights that also win on unseen days', () => {
    expect(calibrate([...past, ...later(70, 118)], periods).useTuned).toBe(true);
  });
  it('goes back to the starting weights when they do not', () => {
    expect(calibrate([...past, ...later(118, 70)], periods).useTuned).toBe(false);
  });
  it('learns nothing from the test period or the year between', () => {
    const between = observation({ date: '2020-06-30', methods: [{ id: 'dcf', value: 1 }, { id: 'own-pe', value: 1 }] });
    expect(calibrate([...past, between, ...later(1, 1)], periods).errors).toEqual(calibrate(past, periods).errors);
  });
  it('refuses periods less than twelve months apart', () => {
    expect(() => calibrate(past, { tuneTo: '2019-12-31', testFrom: '2020-06-30' })).toThrow(/twelve months/);
  });
});
