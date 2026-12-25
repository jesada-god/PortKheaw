import { describe, expect, it } from 'vitest';
import { modelRetryAfter, retryAfterOf } from './retry-after';

const now = Date.parse('2026-12-16T16:00:00Z');
const answer = (status: number, headers: Record<string, string> = {}) => new Response('{}', { status, headers });

describe('how long to wait', () => {
  it('reads both ways a supplier says it', () => {
    expect(retryAfterOf(answer(429, { 'retry-after': '12' }), now)).toBe(12);
    expect(retryAfterOf(answer(503, { 'retry-after': 'Wed, 16 Dec 2026 16:01:00 GMT' }), now)).toBe(60);
    expect(retryAfterOf(answer(429, { 'x-ratelimit-reset': String(now / 1_000 + 40) }), now)).toBe(40);
  });
  it('does not take the refill time of an answer that was refused for something else', () => {
    expect(retryAfterOf(answer(503, { 'x-ratelimit-reset': String(now / 1_000 + 40) }), now)).toBeUndefined();
    expect(retryAfterOf(answer(429), now)).toBeUndefined();
  });
  it('reads what the model says, and its daily allowance ends at midnight in California', () => {
    const refusal = (text: string) => Object.assign(new Error(text), { status: 429 });
    expect(modelRetryAfter(refusal('{"retryDelay":"34.2s"}'), now)).toBe(35);
    // 08:00 in California, so 16 hours.
    expect(modelRetryAfter(refusal('"quotaId":"GenerateRequestsPerDayPerProject","retryDelay":"34s"'), now)).toBe(16 * 3_600);
    expect(modelRetryAfter(new Error('offline'), now)).toBeUndefined();
  });
});
