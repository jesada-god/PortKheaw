// @vitest-environment jsdom
import { beforeEach, expect, it } from 'vitest';
import { readDrawnLines, toggleDrawnLines } from './drawn-lines';

const NOW = '2026-12-25T15:00:00.000Z';
const line = (id: string, expiration: string | null = '2027-01-15') => ({ id, price: 100, label: id, optionType: 'call' as const, expiration, visible: true });

beforeEach(() => window.localStorage.clear());

it('adds lines, and takes them off when they are all there', () => {
  toggleDrawnLines('aapl', [line('a')], NOW);
  expect(toggleDrawnLines('AAPL', [line('a'), line('b')], NOW).map((item) => item.id)).toEqual(['a', 'b']);
  expect(toggleDrawnLines('AAPL', [line('a'), line('b')], NOW)).toEqual([]);
  expect(readDrawnLines('AAPL', NOW)).toEqual([]);
});

it('drops a line once its contract has expired, on New York’s date', () => {
  toggleDrawnLines('AAPL', [line('old', '2026-12-24'), line('today', '2026-12-25'), line('open', null)], NOW);
  expect(readDrawnLines('AAPL', NOW).map((item) => item.id)).toEqual(['today', 'open']);
});
