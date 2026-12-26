import { describe, expect, it } from 'vitest';
import { boardItem, testBoard } from '@/src/test/market-board';
import type { BoardKey } from './board-catalog';
import { buildHeadline } from './headline';

/** A board whose four indices moved by these percentages. */
function moved(percents: Partial<Record<BoardKey, number>>) {
  return testBoard(Object.fromEntries(Object.entries(percents).map(([key, percent]) => [
    key, boardItem(key as BoardKey, 100 + percent, 100),
  ])));
}

describe('the headline says only what the index cards show', () => {
  it.each([
    [{ SPX: 0.6, NDX: 0.9, DJI: 0.5, RUT: 0.3 }, 'วันนี้หุ้นสหรัฐฯ ขึ้นทั้ง 4 ดัชนี นำโดยหุ้นเทค'],
    [{ SPX: -0.6, NDX: -0.9, DJI: -0.5, RUT: -1.3 }, 'วันนี้หุ้นสหรัฐฯ ลงทั้ง 4 ดัชนี ลงมากสุดคือหุ้นเล็ก'],
    [{ SPX: 0.02, NDX: -0.03, DJI: 0, RUT: 0.09 }, 'วันนี้หุ้นสหรัฐฯ แทบไม่ขยับทั้ง 4 ดัชนี'],
    [{ SPX: 0.05, NDX: -0.4, DJI: 0.5, RUT: -0.3 },
      'วันนี้ตลาดไปคนละทาง: Dow ขึ้น แต่หุ้นเทคและหุ้นเล็กปรับลง ส่วน S&P 500 แทบไม่ขยับ'],
    [{ SPX: 0.5, NDX: 0.4, DJI: 0.05, RUT: 0.01 }, 'วันนี้ S&P 500 และหุ้นเทคขึ้น ส่วน Dow และหุ้นเล็กแทบไม่ขยับ'],
  ])('%o', (percents, title) => {
    expect(buildHeadline(moved(percents)).title).toBe(title);
  });

  it('reads the recorded 23 December as an up day', () => {
    expect(buildHeadline(testBoard()).title).toBe('วันนี้หุ้นสหรัฐฯ ขึ้นทั้ง 4 ดัชนี นำโดยหุ้นเทค');
  });

  it('adds up fear, yields and the dollar, using the words the cards show', () => {
    expect(buildHeadline(testBoard()).detail).toBe('ความกังวลลดลง ดอกเบี้ยเพิ่มขึ้น ดอลลาร์เพิ่มขึ้น โดยรวมยังไม่บอกทิศทางชัด');
    expect(buildHeadline(moved({ VIX: -12, US10Y: -2, DXY: -1 })).detail).toMatch(/โดยรวมเป็นผลดีต่อหุ้น$/);
    expect(buildHeadline(moved({ VIX: 12, US10Y: 2, DXY: 1 })).detail).toMatch(/โดยรวมกดดันหุ้น$/);
    expect(buildHeadline(testBoard({
      VIX: boardItem('VIX', 17.35, 17.35), US10Y: boardItem('US10Y', 5.012, 5.011), DXY: boardItem('DXY', 106.1, 106.109),
    })).detail).toBe('ความกังวล ดอกเบี้ย และดอลลาร์แทบไม่ขยับ');
    expect(buildHeadline(testBoard({ VIX: boardItem('VIX', 16, null) })).detail).toBeNull();
  });

  it('does not summarise a day it only partly has', () => {
    const missing = testBoard({ RUT: { series: { '1D': null, '1W': null, '1M': null, '1Y': null } } });
    expect(buildHeadline(missing).title).toContain('ยังมาไม่ครบ');
    expect(buildHeadline(testBoard({ NDX: { priceDate: '2026-12-22' } })).title).toContain('ยังมาไม่ครบ');
  });

  it('names the day instead of calling it today on a weekend', () => {
    const board = { ...testBoard(), exchangeDate: '2026-12-25' };
    expect(buildHeadline(board).title).toBe('วันทำการล่าสุด (23 ธ.ค.) หุ้นสหรัฐฯ ขึ้นทั้ง 4 ดัชนี นำโดยหุ้นเทค');
  });
});
