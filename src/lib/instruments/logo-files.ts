import { normalizeLogoImage } from './logo-image';
import { LOGO_INDEXING, LOGO_NO_CREDITS, logoDomain, type LogoSource } from './logo-source';
import { isCurrentLogoVersion } from './logo-url';

/**
 * One stored logo per symbol, shared by every reader.
 *
 *   {SYMBOL}/{version}.webp  the picture; never rewritten, so a URL carrying its
 *                            version can be cached for as long as anyone likes
 *   {SYMBOL}/state.json      which version is current and when to look again
 *   {SYMBOL}/manual.json     a logo set by hand; when present it wins
 *   {SYMBOL}/lock-*          whichever instance is fetching right now
 *
 * `manual.json` is a separate object rather than a flag in `state.json` so the
 * refresh, which writes only `state.json`, has no way to overwrite it — not even
 * one that was already running when the manual logo was set.
 */

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** Every check costs the provider's credits, changed or not; our copy is the main one. */
export const LOGO_RECHECK_MS = 365 * DAY;
export const LOGO_MISSING_MS = 3 * DAY;
export const LOGO_UNAVAILABLE_MS = 5 * MINUTE;
/** Out of credits: nothing changes until they renew or somebody buys more. */
export const LOGO_NO_CREDITS_MS = 6 * 60 * MINUTE;
/**
 * A logo still being drawn is asked for again after 30 seconds, as the provider
 * says, for the five minutes it keeps that work open. Asking only after that
 * starts it over every time. Once the time is up it is left alone for an hour.
 */
export const LOGO_INDEXING_MS = 30_000;
const INDEXING_WINDOW_MS = 5 * MINUTE;
const LOGO_INDEXING_REST_MS = 60 * MINUTE;

/** Longer than any fetch (two calls of 11s) plus the writes that follow it. */
const LOCK_WINDOW_MS = 30_000;
const WAIT_STEP_MS = 400;
const WAIT_STEPS = 60;

export interface LogoStorage {
  /** `null` means "no such object". Any other failure throws. */
  read(path: string): Promise<Uint8Array | null>;
  write(path: string, bytes: Uint8Array, contentType: string): Promise<void>;
  /** Atomic: resolves `false` when the object already exists. */
  create(path: string): Promise<boolean>;
  remove(paths: string[]): Promise<void>;
}

interface LogoState {
  version: string | null;
  /** The source's own name for the picture, so an unchanged one is not downloaded. */
  etag?: string | null;
  checkedAt: number;
  nextCheckAt: number;
  /** Why the last check brought no picture. A short code, never a message or URL. */
  reason?: string | null;
  /** The website asked about instead of the ticker, if any. */
  domain?: string | null;
  /** When the provider first said it was still drawing this logo. */
  indexingSince?: number | null;
}

export type ResolvedLogo =
  | { status: 'found'; version: string; bytes: Uint8Array; refreshDue: boolean }
  | { status: 'none'; retryAfterMs: number; reason?: string | null };

export interface LogoFilesDependencies {
  storage: LogoStorage;
  source: LogoSource | null;
  /** Keeps an unlisted ticker from costing a fetch and an object in the bucket. */
  isKnownSymbol: (symbol: string) => Promise<boolean>;
  /** Told about each newly stored version so pages can put it in their URLs. */
  onStored?: (symbol: string, version: string) => Promise<void>;
  now?: () => number;
  wait?: (ms: number) => Promise<void>;
  log?: (entry: Record<string, unknown>) => void;
}

const statePath = (symbol: string) => `${symbol}/state.json`;
const manualPath = (symbol: string) => `${symbol}/manual.json`;
const filePath = (symbol: string, version: string) => `${symbol}/${version}.webp`;
const encodeJson = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));

export class LogoFiles {
  private readonly inFlight = new Map<string, Promise<void>>();
  private readonly now: () => number;
  private readonly wait: (ms: number) => Promise<void>;

  constructor(private readonly deps: LogoFilesDependencies) {
    this.now = deps.now ?? Date.now;
    this.wait = deps.wait ?? ((ms) => new Promise((resolve) => { setTimeout(resolve, ms); }));
  }

  /** The stored logo, fetching it first only when nothing is known yet. */
  async resolve(symbol: string): Promise<ResolvedLogo> {
    const stored = await this.readCurrent(symbol);
    if (stored) return stored;
    if (!this.deps.source || !(await this.deps.isKnownSymbol(symbol))) {
      return { status: 'none', retryAfterMs: LOGO_UNAVAILABLE_MS };
    }
    await this.refresh(symbol);
    return await this.readCurrent(symbol)
      ?? { status: 'none', retryAfterMs: LOGO_UNAVAILABLE_MS };
  }

  /** Ask the source again if it is due. Joined within a process, locked across them. */
  refresh(symbol: string): Promise<void> {
    const running = this.inFlight.get(symbol);
    if (running) return running;
    const work = this.refreshLocked(symbol).finally(() => this.inFlight.delete(symbol));
    this.inFlight.set(symbol, work);
    return work;
  }

  /** Store a logo chosen by a person. It wins until `clearManual` is called. */
  async setManual(symbol: string, input: Uint8Array) {
    const image = await normalizeLogoImage(input, { allowWide: true });
    if (!image.ok) return image;
    await this.deps.storage.write(filePath(symbol, image.version), image.bytes, 'image/webp');
    await this.deps.storage.write(
      manualPath(symbol), encodeJson({ version: image.version }), 'application/json',
    );
    await this.deps.onStored?.(symbol, image.version);
    return image;
  }

  async clearManual(symbol: string): Promise<void> {
    await this.deps.storage.remove([manualPath(symbol)]);
    const state = await this.readJson<LogoState>(statePath(symbol));
    if (state?.version) await this.deps.onStored?.(symbol, state.version);
  }

  private async readJson<T>(path: string): Promise<T | null> {
    const bytes = await this.deps.storage.read(path);
    if (!bytes) return null;
    try {
      return JSON.parse(new TextDecoder().decode(bytes)) as T;
    } catch {
      return null;
    }
  }

  private async readCurrent(symbol: string): Promise<ResolvedLogo | null> {
    const [manual, state] = await Promise.all([
      this.readJson<{ version: string }>(manualPath(symbol)),
      this.readJson<LogoState>(statePath(symbol)),
    ]);
    if (manual?.version) {
      const bytes = await this.deps.storage.read(filePath(symbol, manual.version));
      if (bytes) return { status: 'found', version: manual.version, bytes, refreshDue: false };
    }
    if (!state) return null;
    // A held logo counts from its last good check, so files stored under a shorter rule wait too.
    const dueAt = state.version && !state.reason
      ? Math.max(state.nextCheckAt, state.checkedAt + LOGO_RECHECK_MS) : state.nextCheckAt;
    const due = dueAt <= this.now();
    if (state.version) {
      const bytes = await this.deps.storage.read(filePath(symbol, state.version));
      if (bytes) {
        return {
          status: 'found', version: state.version, bytes,
          refreshDue: this.deps.source !== null
            && (due || (!isCurrentLogoVersion(state.version) && !state.reason)),
        };
      }
      return null;
    }
    // "No logo" was the answer to another question if the website has changed since.
    return due || (state.domain ?? null) !== logoDomain(symbol) ? null : {
      status: 'none', retryAfterMs: state.nextCheckAt - this.now(), reason: state.reason ?? null,
    };
  }

  /** Whether `state.json` still describes a file we hold and needs no visit. */
  private async isSettled(symbol: string): Promise<boolean> {
    const current = await this.readCurrent(symbol);
    return current !== null && !(current.status === 'found' && current.refreshDue);
  }

  /**
   * The lock is an object only one writer can create. Its name carries a time
   * window, and the previous window is honoured too, so a holder has at least
   * one full window to finish and a crashed one blocks nobody for longer than two.
   */
  private async acquireLock(symbol: string): Promise<string | null> {
    const window = Math.floor(this.now() / LOCK_WINDOW_MS);
    if (await this.deps.storage.read(`${symbol}/lock-${window - 1}`)) return null;
    const path = `${symbol}/lock-${window}`;
    return await this.deps.storage.create(path) ? path : null;
  }

  private async refreshLocked(symbol: string): Promise<void> {
    const source = this.deps.source;
    if (!source) return;
    const lock = await this.acquireLock(symbol);
    if (!lock) {
      // Another instance is fetching this very logo: wait for its answer.
      for (let step = 0; step < WAIT_STEPS; step += 1) {
        await this.wait(WAIT_STEP_MS);
        if (await this.isSettled(symbol)) return;
      }
      return;
    }
    try {
      // It may have been settled between our first read and winning the lock.
      if (await this.isSettled(symbol)) return;
      await this.fetchAndStore(symbol, source);
    } finally {
      await this.deps.storage.remove([lock]).catch(() => undefined);
    }
  }

  private async fetchAndStore(symbol: string, source: LogoSource): Promise<void> {
    const previous = await this.readJson<LogoState>(statePath(symbol));
    const held = previous?.version && isCurrentLogoVersion(previous.version)
      && await this.deps.storage.read(filePath(symbol, previous.version)) ? previous : null;
    const fetched = await source(symbol, held?.etag ?? null);
    const image = fetched.status === 'found' ? await normalizeLogoImage(fetched.bytes) : null;

    let version = previous?.version ?? null;
    let etag = previous?.etag ?? null;
    let recheckIn: number;
    if (image?.ok) {
      await this.deps.storage.write(filePath(symbol, image.version), image.bytes, 'image/webp');
      version = image.version;
      etag = fetched.status === 'found' ? fetched.etag : null;
      recheckIn = LOGO_RECHECK_MS;
    } else if (fetched.status === 'unchanged') {
      recheckIn = LOGO_RECHECK_MS;
    } else {
      // The file already held, if any, stays current whatever went wrong.
      recheckIn = fetched.status === 'unavailable' ? LOGO_UNAVAILABLE_MS : LOGO_MISSING_MS;
    }

    const checkedAt = this.now();
    let indexingSince: number | null = null;
    if (fetched.status === 'unavailable' && fetched.reason === LOGO_INDEXING) {
      const since = previous?.domain === logoDomain(symbol) ? previous.indexingSince ?? checkedAt : checkedAt;
      const open = checkedAt - since < INDEXING_WINDOW_MS;
      indexingSince = open ? since : null;
      recheckIn = open ? LOGO_INDEXING_MS : LOGO_INDEXING_REST_MS;
    }
    if (fetched.status === 'unavailable' && fetched.reason === LOGO_NO_CREDITS) recheckIn = LOGO_NO_CREDITS_MS;
    const outcome = image ? (image.ok ? 'stored' : image.reason) : fetched.status;
    const reason = fetched.status === 'unavailable' ? fetched.reason
      : image?.ok || fetched.status === 'unchanged' ? null : outcome;
    const state: LogoState = {
      version, etag, checkedAt, nextCheckAt: checkedAt + recheckIn, reason, domain: logoDomain(symbol), indexingSince,
    };
    await this.deps.storage.write(statePath(symbol), encodeJson(state), 'application/json');
    this.deps.log?.({
      event: 'instrument_logo_checked',
      symbol,
      outcome,
      reason,
      keptPrevious: !image?.ok && fetched.status !== 'unchanged' && version !== null,
    });
    if (image?.ok && image.version !== previous?.version
      && !(await this.deps.storage.read(manualPath(symbol)))) {
      await this.deps.onStored?.(symbol, image.version);
    }
  }
}
