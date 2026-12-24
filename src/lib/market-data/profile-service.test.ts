import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SharedRequestCache } from '@/src/lib/shared-request-cache';
import { MarketDataError } from './errors';
import {
  CompanyProfileService,
  PROFILE_CACHE_POLICY,
  type CompanyProfileProvider,
} from './profile-service';
import type {
  CompanyProfileSnapshot,
  CompanyProfileSnapshotRepository,
} from './profile-snapshot-repository';
import type { CompanyProfile, ProviderResult } from './types';

vi.mock('server-only', () => ({}));

function profile(symbol: string): CompanyProfile {
  return {
    symbol,
    name: symbol === 'RKLB' ? 'Rocket Lab USA, Inc.' : `${symbol} Company`,
    description: 'Public company description.',
    exchange: 'NASDAQ',
    currency: 'USD',
    country: 'US',
    sector: 'Industrials',
    industry: 'Aerospace & Defense',
    website: null,
    logoUrl: `https://logos.example.test/${symbol}.png`,
    marketCapitalization: null,
    employees: null,
    fiscalYearEnd: null,
    latestQuarter: null,
  };
}

function result(symbol: string, provider: string): ProviderResult<CompanyProfile> {
  return {
    data: profile(symbol),
    provider,
    freshness: {
      status: 'cached',
      asOf: null,
      maxAgeSeconds: 86_400,
    },
  };
}

function provider(
  id: string,
  operation: CompanyProfileProvider['getCompanyProfile'],
): CompanyProfileProvider {
  return { id, getCompanyProfile: vi.fn(operation) };
}

describe('Company Profile fallback service', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-20T00:00:00.000Z'));
    vi.spyOn(console, 'info').mockImplementation(() => undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('uses the secondary provider after a primary 429', async () => {
    const primary = provider('alpha-vantage', async () => {
      throw new MarketDataError('rate-limited', 'quota', 45);
    });
    const secondary = provider(
      'financial-modeling-prep',
      async (symbol) => result(symbol, 'financial-modeling-prep'),
    );
    const service = new CompanyProfileService(primary, secondary);

    const resolved = await service.getCompanyProfile('RKLB');

    expect(resolved).toMatchObject({
      providerUsed: 'financial-modeling-prep',
      fallbackUsed: true,
      profileStatus: 'fresh',
      retryAfterSeconds: 45,
      reasonCode: 'PRIMARY_RATE_LIMITED',
    });
    expect(primary.getCompanyProfile).toHaveBeenCalledTimes(1);
    expect(secondary.getCompanyProfile).toHaveBeenCalledTimes(1);
  });

  it('supplements a successful primary profile with the secondary logo', async () => {
    const primary = provider('alpha-vantage', async (symbol) => ({
      ...result(symbol, 'alpha-vantage'),
      data: { ...profile(symbol), logoUrl: null },
    }));
    const secondary = provider(
      'financial-modeling-prep',
      async (symbol) => result(symbol, 'financial-modeling-prep'),
    );
    const service = new CompanyProfileService(primary, secondary);

    const resolved = await service.getCompanyProfile('NVTS');

    expect(resolved).toMatchObject({
      providerUsed: 'alpha-vantage+financial-modeling-prep',
      fallbackUsed: true,
      reasonCode: 'PRIMARY_LOGO_MISSING',
      data: {
        name: 'NVTS Company',
        logoUrl: 'https://logos.example.test/NVTS.png',
      },
    });
    expect(primary.getCompanyProfile).toHaveBeenCalledTimes(1);
    expect(secondary.getCompanyProfile).toHaveBeenCalledTimes(1);
  });

  it('skips Alpha Vantage during Retry-After cooldown without a retry loop', async () => {
    const primary = provider('alpha-vantage', async () => {
      throw new MarketDataError('rate-limited', 'quota');
    });
    const secondary = provider(
      'financial-modeling-prep',
      async (symbol) => result(symbol, 'financial-modeling-prep'),
    );
    const service = new CompanyProfileService(primary, secondary);

    await service.getCompanyProfile('RKLB');
    vi.advanceTimersByTime(59_000);
    const second = await service.getCompanyProfile('AAPL');

    expect(second.reasonCode).toBe('PRIMARY_RATE_LIMITED');
    expect(second.retryAfterSeconds).toBe(1);
    expect(primary.getCompanyProfile).toHaveBeenCalledTimes(1);
    expect(secondary.getCompanyProfile).toHaveBeenCalledTimes(2);
  });

  it('serves fresh cache first and stale cache after both providers fail', async () => {
    const primary = provider(
      'alpha-vantage',
      vi.fn()
        .mockResolvedValueOnce(result('RKLB', 'alpha-vantage'))
        .mockRejectedValueOnce(new MarketDataError(
          'invalid-provider-response',
          'empty response',
        )),
    );
    const secondary = provider('financial-modeling-prep', async () => {
      throw new MarketDataError('upstream-unavailable', 'secondary down');
    });
    const service = new CompanyProfileService(
      primary,
      secondary,
      new SharedRequestCache(),
    );

    const first = await service.getCompanyProfile('RKLB');
    const cached = await service.getCompanyProfile('RKLB');
    expect(first.profileStatus).toBe('fresh');
    expect(cached.profileStatus).toBe('cached');
    expect(primary.getCompanyProfile).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(PROFILE_CACHE_POLICY.freshMs + 1);
    const stale = await service.getCompanyProfile('RKLB');
    expect(stale.profileStatus).toBe('stale');
    expect(stale.data.name).toBe('Rocket Lab USA, Inc.');
    expect(stale.reasonCode).toBe(
      'PRIMARY_INVALID_PROVIDER_RESPONSE; SECONDARY_UPSTREAM_UNAVAILABLE',
    );
  });

  it('deduplicates concurrent profile loads', async () => {
    let complete!: (value: ProviderResult<CompanyProfile>) => void;
    const primary = provider(
      'alpha-vantage',
      () => new Promise((resolve) => {
        complete = resolve;
      }),
    );
    const secondary = provider(
      'financial-modeling-prep',
      async (symbol) => result(symbol, 'financial-modeling-prep'),
    );
    const service = new CompanyProfileService(primary, secondary);

    const first = service.getCompanyProfile('RKLB');
    const second = service.getCompanyProfile('RKLB');
    expect(primary.getCompanyProfile).toHaveBeenCalledTimes(1);
    complete(result('RKLB', 'alpha-vantage'));

    await expect(Promise.all([first, second])).resolves.toHaveLength(2);
    expect(secondary.getCompanyProfile).not.toHaveBeenCalled();
  });

  it('returns rate-limited only when both providers are rate-limited', async () => {
    const service = new CompanyProfileService(
      provider('alpha-vantage', async () => {
        throw new MarketDataError('rate-limited', 'primary quota', 45);
      }),
      provider('financial-modeling-prep', async () => {
        throw new MarketDataError('rate-limited', 'secondary quota', 20);
      }),
    );

    await expect(service.getCompanyProfile('RKLB')).rejects.toMatchObject({
      code: 'rate-limited',
      status: 429,
      retryAfterSeconds: 20,
    });
  });

  it('keeps unavailable failures at 503-compatible upstream semantics', async () => {
    const service = new CompanyProfileService(
      provider('alpha-vantage', async () => {
        throw new MarketDataError('timeout', 'primary timeout');
      }),
      provider('financial-modeling-prep', async () => {
        throw new MarketDataError('invalid-provider-response', 'empty');
      }),
    );

    await expect(service.getCompanyProfile('RKLB')).rejects.toMatchObject({
      code: 'upstream-unavailable',
    });
  });
});

/**
 * The shared snapshot, exercised through the seam the real repository
 * implements.
 *
 * A `Map` standing in for the table is the right double here precisely because
 * the property under test is not "does Postgres work" — it is "do two service
 * instances that share ONE store make one provider call between them". A
 * per-instance fake would pass while proving nothing, which is exactly the bug
 * being fixed: the old `SharedRequestCache` was a per-instance store.
 */
function sharedSnapshotStore() {
  const rows = new Map<string, CompanyProfileSnapshot>();
  return {
    rows,
    repository: {
      get: vi.fn(async (symbol: string) => rows.get(symbol) ?? null),
      upsert: vi.fn(async (snapshot: CompanyProfileSnapshot) => {
        rows.set(snapshot.symbol, snapshot);
      }),
    } satisfies CompanyProfileSnapshotRepository,
  };
}

describe('Company Profile database snapshot', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-20T00:00:00.000Z'));
    vi.spyOn(console, 'info').mockImplementation(() => undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('calls the provider once for two instances reading the same symbol', async () => {
    const store = sharedSnapshotStore();
    const primary = provider('alpha-vantage', async (symbol) => result(symbol, 'alpha-vantage'));
    const secondary = provider('financial-modeling-prep', async (symbol) => result(symbol, 'financial-modeling-prep'));

    // Two services with SEPARATE in-process caches: the shape of two serverless
    // instances, or of one instance either side of a redeploy.
    const instanceA = new CompanyProfileService(primary, secondary, new SharedRequestCache(), Date.now, store.repository);
    const instanceB = new CompanyProfileService(primary, secondary, new SharedRequestCache(), Date.now, store.repository);

    const fromA = await instanceA.getCompanyProfile('RKLB');
    const fromB = await instanceB.getCompanyProfile('RKLB');

    expect(primary.getCompanyProfile).toHaveBeenCalledTimes(1);
    expect(fromA.data.name).toBe('Rocket Lab USA, Inc.');
    expect(fromB.data.name).toBe('Rocket Lab USA, Inc.');
    // The second reader is told the truth about where it came from.
    expect(fromA.profileStatus).toBe('fresh');
    expect(fromB.profileStatus).toBe('cached');
  });

  it('survives a process restart without touching the provider', async () => {
    const store = sharedSnapshotStore();
    const primary = provider('alpha-vantage', async (symbol) => result(symbol, 'alpha-vantage'));
    const secondary = provider('financial-modeling-prep', async (symbol) => result(symbol, 'financial-modeling-prep'));

    const before = new CompanyProfileService(primary, secondary, new SharedRequestCache(), Date.now, store.repository);
    await before.getCompanyProfile('RKLB');
    expect(primary.getCompanyProfile).toHaveBeenCalledTimes(1);

    // Everything in memory is gone. Only the row survives — which is the entire
    // claim this table is here to make.
    const after = new CompanyProfileService(primary, secondary, new SharedRequestCache(), Date.now, store.repository);
    const restored = await after.getCompanyProfile('RKLB');

    expect(primary.getCompanyProfile).toHaveBeenCalledTimes(1);
    expect(restored.data.symbol).toBe('RKLB');
    expect(restored.cachedAt).toBe('2026-07-20T00:00:00.000Z');
  });

  it('names the exchange properly even from a row stored under the provider spelling', async () => {
    const store = sharedSnapshotStore();
    const spelled = async (symbol: string) => {
      const answer = result(symbol, 'alpha-vantage');
      return { ...answer, data: { ...answer.data, exchange: 'NYSEArca' } };
    };
    const primary = provider('alpha-vantage', spelled);
    const read = () => new CompanyProfileService(primary, null, new SharedRequestCache(), Date.now, store.repository)
      .getCompanyProfile('SPY');
    await read();
    expect(store.rows.get('SPY')?.profile.exchange).toBe('NYSEArca');
    const restored = await read();
    expect(primary.getCompanyProfile).toHaveBeenCalledTimes(1);
    expect(restored.data.exchange).toBe('NYSE Arca');
  });

  it('serves a stale row immediately and refreshes it behind the reader', async () => {
    const store = sharedSnapshotStore();
    const primary = provider('alpha-vantage', async (symbol) => result(symbol, 'alpha-vantage'));
    const secondary = provider('financial-modeling-prep', async (symbol) => result(symbol, 'financial-modeling-prep'));
    const service = new CompanyProfileService(primary, secondary, new SharedRequestCache(), Date.now, store.repository);

    await service.getCompanyProfile('RKLB');
    const storedAt = store.rows.get('RKLB')!.fetchedAt;

    // Past the fresh window, inside the stale one, and past the short memo so
    // the read reaches the snapshot rather than this instance's memory.
    vi.setSystemTime(new Date(Date.parse(storedAt) + PROFILE_CACHE_POLICY.freshMs + 60_000));
    const stale = await service.getCompanyProfile('RKLB');

    // The reader was not made to wait for the refresh.
    expect(stale.profileStatus).toBe('stale');
    expect(stale.reasonCode).toBe('SNAPSHOT_STALE_REFRESHING');

    await vi.waitFor(() => {
      expect(primary.getCompanyProfile).toHaveBeenCalledTimes(2);
    });
    expect(Date.parse(store.rows.get('RKLB')!.fetchedAt)).toBeGreaterThan(Date.parse(storedAt));
  });

  it('falls back to the provider chain when the snapshot store is unreachable', async () => {
    const store = sharedSnapshotStore();
    store.repository.get.mockRejectedValue(new Error('Company profile snapshot read failed: 42P01'));
    store.repository.upsert.mockRejectedValue(new Error('Company profile snapshot write failed: 42501'));
    const primary = provider('alpha-vantage', async (symbol) => result(symbol, 'alpha-vantage'));
    const secondary = provider('financial-modeling-prep', async (symbol) => result(symbol, 'financial-modeling-prep'));
    const service = new CompanyProfileService(primary, secondary, new SharedRequestCache(), Date.now, store.repository);

    // A missing table or a revoked grant must not be able to take the card down.
    const served = await service.getCompanyProfile('RKLB');
    expect(served.data.symbol).toBe('RKLB');
    expect(primary.getCompanyProfile).toHaveBeenCalledTimes(1);
  });
});

describe('Company Profile preferred provider', () => {
  const HOUR = 60 * 60_000;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-24T00:00:00.000Z'));
    vi.spyOn(console, 'info').mockImplementation(() => undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function setup(options: { alphaFails?: 'forbidden' | 'rate-limited' } = {}) {
    const state = { yahooDown: false, fmpDown: false, fmpLogo: true, text: 'Yahoo text.' };
    const store = sharedSnapshotStore();
    const alpha = provider('alpha-vantage', async () => {
      throw new MarketDataError(options.alphaFails ?? 'forbidden', 'refused');
    });
    const fmp = provider('financial-modeling-prep', async (symbol) => {
      if (state.fmpDown) throw new MarketDataError('upstream-unavailable', 'down');
      const answer = result(symbol, 'financial-modeling-prep');
      return {
        ...answer,
        data: { ...answer.data, description: 'Old FMP text.', ...(state.fmpLogo ? {} : { logoUrl: null }) },
      };
    });
    const yahoo = provider('yahoo-finance-profile', async (symbol) => {
      if (state.yahooDown) throw new MarketDataError('upstream-unavailable', 'down');
      const answer = result(symbol, 'yahoo-finance-profile');
      return { ...answer, data: { ...answer.data, description: state.text, logoUrl: null, fiscalYearEnd: 'January' } };
    });
    // A new service each time: every serverless instance starts with no memory.
    const read = (repository: CompanyProfileSnapshotRepository | null = store.repository) => (
      new CompanyProfileService(alpha, fmp, new SharedRequestCache(), Date.now, repository, yahoo)
        .getCompanyProfile('NVDA')
    );
    return { state, store, alpha, fmp, yahoo, read };
  }

  it('uses its text first and asks the keyed provider for the logo alone', async () => {
    const { read, alpha, store } = setup();

    const resolved = await read();

    expect(resolved.data.description).toBe('Yahoo text.');
    expect(resolved.data.fiscalYearEnd).toBe('January');
    expect(resolved.data.logoUrl).toContain('NVDA.png');
    // A logo from elsewhere does not make the company text a fallback.
    expect(resolved.fallbackUsed).toBe(false);
    expect(resolved.reasonCode).toBeNull();
    expect(alpha.getCompanyProfile).not.toHaveBeenCalled();
    expect(store.rows.get('NVDA')?.provider).toBe('yahoo-finance-profile+financial-modeling-prep');
  });

  it('falls through Alpha Vantage refusing the plan to FMP', async () => {
    const { read, state } = setup({ alphaFails: 'forbidden' });
    state.yahooDown = true;

    const resolved = await read();

    expect(resolved.data.description).toBe('Old FMP text.');
    expect(resolved.fallbackUsed).toBe(true);
    expect(resolved.reasonCode).toBe('PREFERRED_UPSTREAM_UNAVAILABLE; PRIMARY_FORBIDDEN');
  });

  it.each([
    ['a day', 25 * HOUR],
    ['a month', 30 * 24 * HOUR],
  ])('never lets fallback text replace its stored profile, even one %s old', async (_name, age) => {
    const { read, state, store, fmp } = setup();
    await read();
    const before = store.rows.get('NVDA');
    vi.mocked(fmp.getCompanyProfile).mockClear();
    state.yahooDown = true;
    vi.setSystemTime(Date.now() + age);

    const resolved = await read();
    await vi.advanceTimersByTimeAsync(10);

    expect(resolved.data.description).toBe('Yahoo text.');
    expect(resolved.profileStatus).toBe('stale');
    expect(store.rows.get('NVDA')).toBe(before);
    expect(fmp.getCompanyProfile).not.toHaveBeenCalled();
  });

  it('does not write fallback text when the store could not be read', async () => {
    const { read, state, store } = setup();
    state.yahooDown = true;
    store.repository.get.mockRejectedValue(new Error('read failed'));

    expect((await read()).data.description).toBe('Old FMP text.');
    expect(store.repository.upsert).not.toHaveBeenCalled();
  });

  it('replaces a stored fallback profile within the hour and keeps its logo without asking again', async () => {
    const { read, state, store, fmp } = setup();
    state.yahooDown = true;
    await read();
    expect(store.rows.get('NVDA')?.provider).toBe('financial-modeling-prep');
    vi.mocked(fmp.getCompanyProfile).mockClear();
    state.yahooDown = false;

    vi.setSystemTime(Date.now() + 61 * 60_000);
    await read();
    await vi.waitFor(() => expect(store.rows.get('NVDA')?.profile.description).toBe('Yahoo text.'));

    expect(store.rows.get('NVDA')?.profile.logoUrl).toContain('NVDA.png');
    expect(fmp.getCompanyProfile).not.toHaveBeenCalled();
  });

  it('tells "no logo" apart from "the logo source did not answer"', async () => {
    const none = setup();
    none.state.fmpLogo = false;
    expect((await none.read()).reasonCode).toBe('SECONDARY_LOGO_MISSING');
    expect((await none.read()).reasonCode).toBeNull();

    const { read, state, store } = setup();
    state.fmpDown = true;
    expect((await read()).reasonCode).toBe('SECONDARY_UPSTREAM_UNAVAILABLE');
    expect((await read()).reasonCode).toBe('LOGO_SOURCE_NOT_ASKED');
    state.fmpDown = false;
    vi.setSystemTime(Date.now() + 61 * 60_000);
    await read();
    await vi.waitFor(() => expect(store.rows.get('NVDA')?.profile.logoUrl).toContain('NVDA.png'));
  });

  it('reports the keyed failure when nobody can answer and nothing is stored', async () => {
    const { read, state } = setup();
    state.yahooDown = true;
    state.fmpDown = true;

    await expect(read()).rejects.toMatchObject({ code: 'upstream-unavailable' });
  });
});
