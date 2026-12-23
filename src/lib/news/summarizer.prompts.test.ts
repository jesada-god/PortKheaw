import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/src/config/env/server', () => ({ serverEnv: { GEMINI_MODEL: 'test-model' } }));

const {
  MARKET_NEWS_POINT_RANGE,
  MARKET_NEWS_SYSTEM_INSTRUCTION,
  SYMBOL_NEWS_SYSTEM_INSTRUCTION,
  newsSummaryResponseSchema,
} = await import('./summarizer');

describe('the Home (market) summary prompt', () => {
  it('asks for 2–3 points that say what happened and what it affects', () => {
    expect(MARKET_NEWS_SYSTEM_INSTRUCTION).toContain('points 2-3 ข้อ');
    expect(MARKET_NEWS_SYSTEM_INSTRUCTION).toContain('เกิดอะไรขึ้น');
    expect(MARKET_NEWS_SYSTEM_INSTRUCTION).toContain('กระทบอะไร');
    expect(MARKET_NEWS_SYSTEM_INSTRUCTION).toContain('ท่ามกลางความคาดหวัง');
    expect(MARKET_NEWS_POINT_RANGE).toEqual({ min: 2, max: 3 });
    const schema = newsSummaryResponseSchema(MARKET_NEWS_POINT_RANGE);
    expect(schema.properties?.points?.minItems).toBe('2');
    expect(schema.properties?.points?.maxItems).toBe('3');
  });

  it('leaves the Stock Detail rules as they were', () => {
    expect(SYMBOL_NEWS_SYSTEM_INSTRUCTION).toContain('points 3-4 ข้อ');
    expect(SYMBOL_NEWS_SYSTEM_INSTRUCTION).not.toContain('ท่ามกลางความคาดหวัง');
    const schema = newsSummaryResponseSchema();
    expect(schema.properties?.points?.minItems).toBe('3');
    expect(schema.properties?.points?.maxItems).toBe('4');
  });
});
