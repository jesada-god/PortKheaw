import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const record = vi.hoisted(() => vi.fn());
vi.mock('@/src/lib/ops/record', () => ({ recordOpsEvent: record }));
import { POST } from './route';

const send = (body: string, client = body, headers: Record<string, string> = {}) =>
  POST(new NextRequest('https://app.test/api/page-speed', { method: 'POST', body, headers: { 'x-forwarded-for': client, ...headers } }));
beforeEach(() => record.mockReset());

describe('POST /api/page-speed', () => {
  it('keeps one number and nothing else', async () => {
    expect((await send('1800')).status).toBe(204);
    await send('5200');
    expect(record.mock.calls.map(([event]) => event)).toEqual([
      { service: 'web', stage: 'page-load', status: 'ok', ms: 1_800 }, { service: 'web', stage: 'page-load', status: 'slow', ms: 5_200 },
    ]);
  });
  it('refuses anything that is not a number, another site, and a flood', async () => {
    for (const body of ['', '-1', '1e9', 'a@b.com', '999999', '{"ms":1}']) expect((await send(body, 'bad')).status).toBe(400);
    expect((await send('1', 'far', { origin: 'https://other.test' })).status).toBe(403);
    for (let index = 0; index < 20; index += 1) await send('1', 'busy');
    record.mockReset();
    expect((await send('1', 'busy')).status).toBe(429);
    expect(record).not.toHaveBeenCalled();
  });
});
