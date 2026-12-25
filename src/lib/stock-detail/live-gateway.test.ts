import { describe, expect, it, vi } from 'vitest';
import { SharedRequestCache } from '@/src/lib/shared-request-cache';
import { liveGatewayAvailable } from './live-gateway';

vi.mock('server-only', () => ({}));

const env = { NODE_ENV: 'production', NEXT_PUBLIC_MARKET_WS_URL: 'wss://gateway.example/ws' };
const setup = (answer: () => Promise<Response>) => {
  const fetcher = vi.fn<typeof fetch>(answer);
  return { fetcher, env, shared: new SharedRequestCache() };
};

describe('liveGatewayAvailable', () => {
  it('allows the socket while the gateway answers, asking once for many readers', async () => {
    const deps = setup(async () => new Response('{}', { status: 200 }));
    expect(await Promise.all([liveGatewayAvailable(deps), liveGatewayAvailable(deps)])).toEqual([true, true]);
    expect(await liveGatewayAvailable(deps)).toBe(true);
    expect(deps.fetcher).toHaveBeenCalledTimes(1);
    expect(String(deps.fetcher.mock.calls[0][0])).toBe('https://gateway.example/healthz');
  });

  it('keeps the page on REST when nothing is deployed at the address', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await liveGatewayAvailable(setup(async () => new Response('gone', { status: 404 })))).toBe(false);
  });

  it.each([502, 503])('still allows the socket on %i, which a waking or restarting gateway answers', async (status) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await liveGatewayAvailable(setup(async () => new Response('', { status })))).toBe(true);
  });

  it('comes back by itself once the gateway does', async () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    let status = 404;
    const deps = setup(async () => new Response('', { status }));
    expect(await liveGatewayAvailable(deps)).toBe(false);
    status = 200;
    vi.advanceTimersByTime(60_001);
    expect(await liveGatewayAvailable(deps)).toBe(true);
    vi.useRealTimers();
  });

  it('does not switch live prices off when the check itself fails', async () => {
    expect(await liveGatewayAvailable(setup(async () => { throw new Error('timeout'); }))).toBe(true);
  });

  it('asks nothing when no gateway is configured', async () => {
    const deps = setup(async () => new Response(''));
    expect(await liveGatewayAvailable({ ...deps, env: { NODE_ENV: 'production' } })).toBe(false);
    expect(deps.fetcher).not.toHaveBeenCalled();
  });
});
