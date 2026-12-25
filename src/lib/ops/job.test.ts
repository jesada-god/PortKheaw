import { NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const admin = vi.hoisted(() => vi.fn());
vi.mock('@/src/lib/supabase/admin', () => ({ createAdminClient: admin }));

import { observeJob } from './job';
import { resetOpsRecorder, type OpsBatch } from './record';

let batches: OpsBatch[];
beforeEach(() => {
  batches = [];
  admin.mockReset().mockReturnValue(null);
  resetOpsRecorder(async (batch) => { batches.push(batch); return 'ok'; });
});
const jobs = () => batches.flatMap((batch) => batch.p_jobs.map((row) => [row.job, row.status, row.code]));

describe('observing a scheduled job', () => {
  it('returns the job’s own answer and writes a success', async () => {
    const answer = NextResponse.json({ data: 1 });
    expect(await observeJob('valuation', async () => answer)).toBe(answer);
    expect(jobs()).toEqual([['valuation', 'ok', null]]);
  });
  it('writes how its own write went without waiting for another request', async () => {
    await observeJob('valuation', async () => NextResponse.json({}));
    expect(batches.flatMap((batch) => batch.p_events.map((row) => [row.service, row.status]))).toEqual([['cron', 'ok'], ['db', 'ok']]);
  });
  it('writes a 5xx and a named outcome as what they are', async () => {
    await observeJob('valuation', async () => NextResponse.json({}, { status: 503 }));
    await observeJob('news', async (outcome) => { outcome({ status: 'partial', code: 'step_failed' }); return NextResponse.json({}); });
    expect(jobs()).toEqual([['valuation', 'failed', 'http_503'], ['news', 'partial', 'step_failed']]);
  });
  it('lets the job’s exception through, recorded', async () => {
    await expect(observeJob('valuation', async () => { throw new Error('boom'); })).rejects.toThrow('boom');
    expect(jobs()).toEqual([['valuation', 'failed', 'job_threw']]);
  });
  it('succeeds although the event store is broken', async () => {
    resetOpsRecorder(async () => { throw new Error('store down'); });
    admin.mockImplementation(() => { throw new Error('no client'); });
    expect((await observeJob('alerts', async () => NextResponse.json({}))).status).toBe(200);
  });
});
