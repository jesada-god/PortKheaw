import sharp from 'sharp';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  LOGO_INDEXING_MS, LOGO_MISSING_MS, LOGO_NO_CREDITS_MS,
  LOGO_RECHECK_MS,
  LOGO_UNAVAILABLE_MS,
  LogoFiles,
  type LogoStorage,
} from './logo-files';
import { LOGO_SIZE, MAX_LOGO_BYTES, normalizeLogoImage } from './logo-image';
import { createLogoSource, type LogoFetchResult } from './logo-source';
import { isCurrentLogoVersion, parseLogoSymbol } from './logo-url';

/** What the bucket keeps. It outlives any one `LogoFiles`, as a restart needs. */
class MemoryStorage implements LogoStorage {
  readonly objects = new Map<string, Uint8Array>();
  async read(path: string) { return this.objects.get(path) ?? null; }
  async write(path: string, bytes: Uint8Array) { this.objects.set(path, bytes); }
  async create(path: string) {
    if (this.objects.has(path)) return false;
    this.objects.set(path, new Uint8Array());
    return true;
  }
  async remove(paths: string[]) { for (const path of paths) this.objects.delete(path); }
}

function picture(color: string, width = 60, height = 60): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 4, background: color } }).png().toBuffer();
}

let storage: MemoryStorage;
let clock: number;
let source: ReturnType<typeof vi.fn<(symbol: string, heldEtag: string | null) => Promise<LogoFetchResult>>>;
let onStored: ReturnType<typeof vi.fn<(symbol: string, version: string) => Promise<void>>>;

function instance(overrides: { known?: boolean; withSource?: boolean } = {}) {
  return new LogoFiles({
    storage,
    source: overrides.withSource === false ? null : source,
    isKnownSymbol: async () => overrides.known ?? true,
    onStored,
    now: () => clock,
    wait: () => new Promise((resolve) => { setTimeout(resolve, 1); }),
  });
}

beforeEach(async () => {
  storage = new MemoryStorage();
  clock = Date.UTC(2026, 11, 24);
  const red = await picture('#cc0000');
  source = vi.fn(async (): Promise<LogoFetchResult> => ({ status: 'found', bytes: red, etag: 'red' }));
  onStored = vi.fn(async () => undefined);
});

describe('LogoFiles', () => {
  it('fetches a logo it does not have, stores it as WebP 128x128, and reports the version', async () => {
    const logo = await instance().resolve('NVDA');
    if (logo.status !== 'found') throw new Error('expected a logo');
    const metadata = await sharp(logo.bytes).metadata();
    expect([metadata.format, metadata.width, metadata.height]).toEqual(['webp', 128, 128]);
    expect(onStored).toHaveBeenCalledWith('NVDA', logo.version);
    expect([...storage.objects.keys()].some((path) => path.includes('lock-'))).toBe(false);
  });

  it('serves a stored logo without asking the source, also after a restart', async () => {
    const first = await instance().resolve('NVDA');
    clock += LOGO_RECHECK_MS - 1;
    const afterRestart = await instance().resolve('NVDA');
    expect(afterRestart).toMatchObject({ status: 'found', refreshDue: false });
    expect(afterRestart).toEqual(first);
    expect(source).toHaveBeenCalledTimes(1);
  });

  it('remembers a 404 for three days, then asks again', async () => {
    source.mockResolvedValue({ status: 'missing' });
    expect((await instance().resolve('NVDA')).status).toBe('none');
    clock += LOGO_MISSING_MS - 1;
    expect((await instance().resolve('NVDA')).status).toBe('none');
    expect(source).toHaveBeenCalledTimes(1);
    clock += 1;
    await instance().resolve('NVDA');
    expect(source).toHaveBeenCalledTimes(2);
  });

  it('asks again at once when a symbol is now looked up by its website', async () => {
    const nextCheckAt = clock + LOGO_MISSING_MS;
    storage.objects.set('XOM/state.json', Buffer.from(JSON.stringify({ version: null, checkedAt: clock, nextCheckAt, reason: 'missing' })));
    source.mockResolvedValueOnce({ status: 'missing' });
    expect((await instance().resolve('XOM')).status).toBe('none');
    expect((await instance().resolve('XOM')).status).toBe('none');
    expect(source).toHaveBeenCalledTimes(1);
    clock = nextCheckAt;
    expect((await instance().resolve('XOM')).status).toBe('found');
  });

  it('asks again at once when that website is replaced by another', async () => {
    storage.objects.set('XOM/state.json', Buffer.from(JSON.stringify({
      version: null, checkedAt: clock, nextCheckAt: clock + LOGO_MISSING_MS, reason: 'unreadable-shape', domain: 'exxonmobil.com',
    })));
    expect((await instance().resolve('XOM')).status).toBe('found');
  });

  it('remembers an unavailable source for five minutes only, then recovers', async () => {
    source.mockResolvedValueOnce({ status: 'unavailable', reason: 'http-429' });
    expect(await instance().resolve('NVDA')).toMatchObject({ status: 'none', reason: 'http-429' });
    clock += LOGO_UNAVAILABLE_MS - 1;
    expect((await instance().resolve('NVDA')).status).toBe('none');
    expect(source).toHaveBeenCalledTimes(1);
    clock += 1;
    expect((await instance().resolve('NVDA')).status).toBe('found');
  });

  it('leaves the provider alone for six hours once the credits are spent', async () => {
    source.mockResolvedValueOnce({ status: 'unavailable', reason: 'lookup-http-402' });
    expect(await instance().resolve('NVDA')).toMatchObject({ status: 'none', retryAfterMs: LOGO_NO_CREDITS_MS });
    clock += LOGO_NO_CREDITS_MS - 1;
    expect((await instance().resolve('NVDA')).status).toBe('none');
    expect(source).toHaveBeenCalledTimes(1);
    clock += 1;
    expect((await instance().resolve('NVDA')).status).toBe('found');
  });

  it('keeps a logo stored under the old 60-day rule for a year too', async () => {
    await instance().resolve('NVDA');
    const state = JSON.parse(Buffer.from(storage.objects.get('NVDA/state.json')!).toString());
    storage.objects.set('NVDA/state.json', Buffer.from(JSON.stringify({ ...state, nextCheckAt: clock + 60 * 86_400_000 })));
    clock += 61 * 86_400_000;
    expect(await instance().resolve('NVDA')).toMatchObject({ status: 'found', refreshDue: false });
    clock += 305 * 86_400_000;
    expect(await instance().resolve('NVDA')).toMatchObject({ status: 'found', refreshDue: true });
  });

  it('asks for a logo still being drawn every 30 seconds for five minutes, then rests', async () => {
    source.mockResolvedValue({ status: 'unavailable', reason: 'lookup-http-202' });
    const files = instance();
    expect(await files.resolve('NEWCO')).toMatchObject({ status: 'none', retryAfterMs: LOGO_INDEXING_MS });
    for (let asked = 1; asked < 10; asked += 1) {
      clock += LOGO_INDEXING_MS;
      expect(await files.resolve('NEWCO')).toMatchObject({ retryAfterMs: LOGO_INDEXING_MS });
    }
    clock += LOGO_INDEXING_MS;
    expect(await files.resolve('NEWCO')).toMatchObject({ retryAfterMs: 60 * 60_000 });
    expect(source).toHaveBeenCalledTimes(11);
    clock += 60 * 60_000;
    expect(await files.resolve('NEWCO')).toMatchObject({ retryAfterMs: LOGO_INDEXING_MS });
  });

  it('asks the source once for concurrent readers, within and across instances', async () => {
    const [a, b] = [instance(), instance()];
    const logos = await Promise.all([a, a, a, b, b, b].map((files) => files.resolve('NVDA')));
    expect(logos.every((logo) => logo.status === 'found')).toBe(true);
    expect(source).toHaveBeenCalledTimes(1);
  });

  it('is due after a year, and keeps the old file when that check fails', async () => {
    const files = instance();
    const first = await files.resolve('NVDA');
    if (first.status !== 'found') throw new Error('expected a logo');
    for (const failure of [
      { status: 'unavailable', reason: 'timeout' }, { status: 'missing' },
    ] satisfies LogoFetchResult[]) {
      clock += LOGO_RECHECK_MS;
      expect(await files.resolve('NVDA')).toMatchObject({ status: 'found', refreshDue: true });
      source.mockResolvedValueOnce(failure);
      await files.refresh('NVDA');
      expect(await files.resolve('NVDA'))
        .toMatchObject({ status: 'found', version: first.version, refreshDue: false });
    }
  });

  it('tells the source which picture it holds, and settles for a year when unchanged', async () => {
    const files = instance();
    const first = await files.resolve('NVDA');
    expect(source).toHaveBeenLastCalledWith('NVDA', null);
    clock += LOGO_RECHECK_MS;
    source.mockResolvedValueOnce({ status: 'unchanged' });
    await files.refresh('NVDA');
    expect(source).toHaveBeenLastCalledWith('NVDA', 'red');
    clock += LOGO_RECHECK_MS - 1;
    expect(await files.resolve('NVDA')).toEqual(first);
  });

  it('remakes a file prepared by older rules, serving it meanwhile and asking once', async () => {
    const files = instance();
    await files.resolve('NVDA');
    const old = { version: 'abc123', etag: 'red', checkedAt: clock, nextCheckAt: clock + LOGO_RECHECK_MS };
    storage.objects.set('NVDA/state.json', new TextEncoder().encode(JSON.stringify(old)));
    storage.objects.set('NVDA/abc123.webp', new Uint8Array([1]));
    expect(await files.resolve('NVDA')).toMatchObject({ version: 'abc123', refreshDue: true });
    await files.refresh('NVDA');
    // No etag is offered: the source must send the picture again.
    expect(source).toHaveBeenLastCalledWith('NVDA', null);
    const remade = await files.resolve('NVDA');
    expect(remade).toMatchObject({ status: 'found', refreshDue: false });
    expect(remade.status === 'found' && isCurrentLogoVersion(remade.version)).toBe(true);
  });

  it('gives a changed picture a new version', async () => {
    const files = instance();
    const first = await files.resolve('NVDA');
    clock += LOGO_RECHECK_MS;
    source.mockResolvedValueOnce({ status: 'found', bytes: await picture('#0000cc'), etag: 'blue' });
    await files.refresh('NVDA');
    const second = await files.resolve('NVDA');
    if (first.status !== 'found' || second.status !== 'found') throw new Error('expected logos');
    expect(second.version).not.toBe(first.version);
    expect(onStored).toHaveBeenLastCalledWith('NVDA', second.version);
  });

  it('lets a manual logo win, and a refresh already due never replaces it', async () => {
    const files = instance();
    await files.resolve('ONDS');
    const manual = await files.setManual('ONDS', await picture('#00cc00'));
    if (!manual.ok) throw new Error('expected the manual logo to be accepted');
    clock += LOGO_RECHECK_MS;
    source.mockResolvedValueOnce({ status: 'found', bytes: await picture('#0000cc'), etag: 'blue' });
    await files.refresh('ONDS');
    expect(await files.resolve('ONDS'))
      .toMatchObject({ status: 'found', version: manual.version, refreshDue: false });
    expect(onStored).toHaveBeenLastCalledWith('ONDS', manual.version);
  });

  it('serves a manual logo with no source configured, and falls back when it is cleared', async () => {
    const files = instance({ withSource: false });
    expect((await files.resolve('ONDS')).status).toBe('none');
    await files.setManual('ONDS', await picture('#00cc00'));
    expect((await files.resolve('ONDS')).status).toBe('found');
    await files.clearManual('ONDS');
    expect((await files.resolve('ONDS')).status).toBe('none');
  });

  it('never fetches for a ticker that is not listed', async () => {
    expect((await instance({ known: false }).resolve('ZZZZZ')).status).toBe('none');
    expect(source).not.toHaveBeenCalled();
    expect(storage.objects.size).toBe(0);
  });

  it('treats a storage outage as an outage, not as a missing logo', async () => {
    storage.read = async () => { throw new Error('storage down'); };
    await expect(instance().resolve('NVDA')).rejects.toThrow('storage down');
    expect(source).not.toHaveBeenCalled();
  });
});

describe('normalizeLogoImage', () => {
  it('refuses what is not a picture, is too large, or is SVG', async () => {
    const text = new TextEncoder().encode('<html>not found</html>');
    expect(await normalizeLogoImage(text)).toEqual({ ok: false, reason: 'not-an-image' });
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>');
    expect(await normalizeLogoImage(svg)).toEqual({ ok: false, reason: 'not-an-image' });
    expect(await normalizeLogoImage(new Uint8Array(MAX_LOGO_BYTES + 1)))
      .toEqual({ ok: false, reason: 'too-large' });
  });

  it('keeps proportions and keeps every corner inside the circle', async () => {
    const image = await normalizeLogoImage(await picture('#cc0000', 200, 100));
    if (!image.ok) throw new Error('expected an image');
    const { data, info } = await sharp(image.bytes).raw().toBuffer({ resolveWithObject: true });
    let [left, right, top, bottom] = [LOGO_SIZE, 0, LOGO_SIZE, 0];
    for (let y = 0; y < LOGO_SIZE; y += 1) {
      for (let x = 0; x < LOGO_SIZE; x += 1) {
        if (data[(y * LOGO_SIZE + x) * info.channels + 3]! < 128) continue;
        left = Math.min(left, x); right = Math.max(right, x + 1);
        top = Math.min(top, y); bottom = Math.max(bottom, y + 1);
      }
    }
    expect((right - left) / (bottom - top)).toBeCloseTo(2, 1);
    expect(Math.hypot(right - left, bottom - top)).toBeLessThanOrEqual(LOGO_SIZE);
  });

  /** A 100x100 tile with a block of another colour on it, prepared and read back. */
  async function prepared(tile: string, mark: string, size: number, at: number) {
    const input = await sharp(await picture(tile, 100, 100))
      .composite([{ input: await picture(mark, size, size), left: at, top: at }]).png().toBuffer();
    const image = await normalizeLogoImage(input);
    if (!image.ok) throw new Error('expected an image');
    const { data, info } = await sharp(image.bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    return (x: number, y: number) => [...data.subarray((y * info.width + x) * 4, (y * info.width + x) * 4 + 4)];
  }
  const isBlue = ([r, , b, alpha]: number[]) => alpha === 255 && b! > 150 && r! < 80;

  it('carries a coloured tile to the edge of the circle, with the mark uncut', async () => {
    // The mark fills the tile corner to corner, so a plain crop would cut it.
    const at = await prepared('#0000cc', '#ffffff', 90, 5);
    for (const [x, y] of [[0, 0], [127, 127], [64, 2], [2, 64], [18, 18], [109, 109]]) {
      expect(isBlue(at(x!, y!))).toBe(true);
    }
    expect(at(64, 64)[0]).toBeGreaterThan(240);
  });

  it('enlarges a small mark lost on a white tile', async () => {
    const at = await prepared('#ffffff', '#0000cc', 20, 40);
    expect(isBlue(at(30, 30))).toBe(true);
    expect(at(4, 64)[0]).toBeGreaterThan(240);
  });

  it('lets a mark that is a disc fill the circle', async () => {
    const disc = await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><circle cx="100" cy="100" r="60" fill="#0000cc"/></svg>')).png().toBuffer();
    const image = await normalizeLogoImage(disc);
    if (!image.ok) throw new Error('expected an image');
    const { data } = await sharp(image.bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    expect(data[(64 * LOGO_SIZE + 2) * 4 + 3]).toBeGreaterThan(200);
  });

  it('refuses a strip of lettering from a source but accepts it by hand', async () => {
    const strip = await picture('#cc0000', 250, 41);
    expect(await normalizeLogoImage(strip)).toEqual({ ok: false, reason: 'unreadable-shape' });
    expect((await normalizeLogoImage(strip, { allowWide: true })).ok).toBe(true);
  });

  it('darkens white lettering so it is visible on the white tile', async () => {
    const white = await sharp({ create: { width: 100, height: 100, channels: 4, background: '#0000' } })
      .composite([{ input: await picture('#ffffff', 40, 60), left: 0, top: 0 },
        { input: await picture('#ffffff', 40, 60), left: 60, top: 40 }]).png().toBuffer();
    const image = await normalizeLogoImage(white);
    if (!image.ok) throw new Error('expected an image');
    const { data, info } = await sharp(image.bytes).raw().toBuffer({ resolveWithObject: true });
    for (let offset = 0; offset < data.length; offset += info.channels) {
      if (data[offset + 3]! > 250) expect(data[offset]!).toBeLessThan(100);
    }
  });
});

describe('createLogoSource', () => {
  const found = (url = 'https://img.logo.dev/assets/SIGNED?x=1') =>
    Response.json({ data: { url, etag: 'e1' } });
  /** Answers the lookup, then the download, and records what was sent. */
  function answering(...responses: Array<Response | Error>) {
    const calls: Array<{ url: string; authorization: string | null }> = [];
    const request = vi.fn(async (url: string | URL, init?: RequestInit) => {
      calls.push({ url: String(url), authorization: new Headers(init?.headers).get('authorization') });
      const next = responses.shift()!;
      if (next instanceof Error) throw next;
      return next;
    });
    return { calls, source: createLogoSource('sk_secret', request as unknown as typeof fetch)! };
  }

  it('is off without a key', () => {
    expect(createLogoSource(undefined)).toBeNull();
    expect(createLogoSource('')).toBeNull();
  });

  it('looks up by ticker with the key, then downloads without it', async () => {
    const { calls, source: ask } = answering(found(), new Response(new Uint8Array([1, 2])));
    expect(await ask('NVDA', null)).toMatchObject({ status: 'found', etag: 'e1' });
    expect(calls[0]).toEqual({
      url: 'https://api.logo.dev/v2/brands/logo?ticker=NVDA', authorization: 'Bearer sk_secret',
    });
    expect(calls[1]!.url).toContain('https://img.logo.dev/assets/SIGNED?x=1&format=png&size=256');
    expect(calls[1]!.authorization).toBeNull();
  });

  it('looks up by website a company the provider does not know by ticker', async () => {
    const { calls, source: ask } = answering(found(), new Response(new Uint8Array([1])));
    expect(await ask('XOM', null)).toMatchObject({ status: 'found' });
    expect(calls[0]!.url).toBe('https://api.logo.dev/v2/brands/logo?domain=exxon.com');
  });

  it('uses the current website for Rocket Lab', async () => {
    const { calls, source: ask } = answering(found(), new Response(new Uint8Array([1])));
    await ask('RKLB', null);
    expect(calls[0]!.url).toBe('https://api.logo.dev/v2/brands/logo?domain=rocketlabcorp.com');
  });

  it('does not download a picture it already holds', async () => {
    const { calls, source: ask } = answering(found());
    expect(await ask('NVDA', 'e1')).toEqual({ status: 'unchanged' });
    expect(calls).toHaveLength(1);
  });

  it('tells "no logo" apart from "could not answer"', async () => {
    for (const status of [400, 404]) {
      expect(await answering(Response.json({}, { status })).source('X', null)).toEqual({ status: 'missing' });
    }
    // 202 still indexing, 401 bad key, 402 out of credits, 429 rate limit.
    for (const status of [202, 401, 402, 429, 500, 503]) {
      expect(await answering(Response.json({}, { status })).source('X', null))
        .toEqual({ status: 'unavailable', reason: `lookup-http-${status}` });
    }
    expect(await answering(new DOMException('slow', 'TimeoutError') as unknown as Error).source('X', null))
      .toEqual({ status: 'unavailable', reason: 'lookup-timeout' });
    expect(await answering(found(), new TypeError('refused')).source('X', null))
      .toEqual({ status: 'unavailable', reason: 'download-network' });
    expect(await answering(found(), new Response(null, { status: 503 })).source('X', null))
      .toEqual({ status: 'unavailable', reason: 'download-http-503' });
  });

  it('downloads only from the provider, and never more than a logo may weigh', async () => {
    const elsewhere = answering(found('https://169.254.169.254/latest'));
    expect(await elsewhere.source('X', null)).toEqual({ status: 'unavailable', reason: 'lookup-invalid' });
    expect(elsewhere.calls).toHaveLength(1);
    expect(await answering(found(), new Response(new Uint8Array(MAX_LOGO_BYTES + 1))).source('X', null))
      .toEqual({ status: 'missing' });
  });
});

describe('parseLogoSymbol', () => {
  it('accepts tickers and refuses anything that could be a path', () => {
    expect(parseLogoSymbol(' brk.b ')).toBe('BRK.B');
    for (const bad of ['', '../NVDA', 'NV/DA', '^GSPC', '.NVDA', 'NV DA', 'A'.repeat(21), 'NVDA%2F']) {
      expect(parseLogoSymbol(bad)).toBeNull();
    }
  });
});
