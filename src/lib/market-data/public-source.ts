import 'server-only';

/**
 * Keeps the names of our market-data suppliers on the server.
 *
 * Everything a browser receives — a JSON body or the props of a client
 * component, which Next prints into the HTML — goes through `hideDataSources`.
 * Server logs are written before that and still carry the real ids, so an
 * incident can be traced.
 *
 * News is the exception, by the owner's decision: a story names its publisher.
 * The news routes do not use this module.
 *
 * `server-only` is part of the design. This file is the one list of supplier
 * names, and importing it from a client component would ship that list.
 */
export const PUBLIC_DATA_SOURCE = 'market-data';

/** A supplier's name and whatever adapter suffix follows it, as an id or as prose. */
const SUPPLIER = new RegExp(
  [
    'yahoo(?:[ -]finance)?(?:[ -]chart)?',
    'polygon(?:\\.io)?',
    'finnhub',
    'alpaca(?::[a-z]+)?(?: options data)?',
    'alpha[ -]?vantage',
    'financial[ -]?modeling[ -]?prep',
    'fmp',
    'frankfurter',
    'stooq',
    'nasdaq-trader',
    'sec[ -]company ?facts',
    // Only our own `supabase-…` ids: a stored logo lives on a supabase.co URL.
    'supabase(?=-)',
  ].map((name) => `\\b${name}(?:-[a-z0-9-]+)?\\b`).join('|'),
  'gi',
);

/** `a->a`, `a+a`, `a · a`: otherwise the text would still say how many suppliers there were. */
const REPEATED = new RegExp(`${PUBLIC_DATA_SOURCE}(?:\\s*(?:->|[+,;·])\\s*${PUBLIC_DATA_SOURCE})+`, 'g');

/**
 * Text that belongs to a company or to the reader, never to our plumbing. A
 * business description may mention Yahoo, a portfolio may be named after a
 * broker, and FMP could be a ticker.
 */
const LEAVE_ALONE = /(?:symbol|ticker|name|notes?|title|description|website|url)$/i;

const LOGO_URL = /logo(?:_?url)?$/i;

export function hideSourceNames(text: string): string {
  return text.replace(SUPPLIER, PUBLIC_DATA_SOURCE).replace(REPEATED, PUBLIC_DATA_SOURCE);
}

function isPlainObject(value: object): value is Record<string, unknown> {
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function hide(value: unknown, key: string): unknown {
  if (typeof value === 'string') {
    if (LOGO_URL.test(key)) return hideSourceNames(value) === value ? value : null;
    return LEAVE_ALONE.test(key) ? value : hideSourceNames(value);
  }
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((item) => hide(item, key));
  // Dates, Maps, promises and React elements are not ours to rebuild.
  if (!isPlainObject(value) || '$$typeof' in value) return value;
  return Object.fromEntries(Object.entries(value).map(([name, item]) => [
    name,
    // The feed tier (`indicative`, `opra`) identifies the supplier by itself.
    name === 'marketDataFeed' ? null : hide(item, name),
  ]));
}

/**
 * A copy of `value` with every supplier name replaced. The input is never
 * changed, because it is often the object sitting in a server cache.
 */
export function hideDataSources<T>(value: T): T {
  return hide(value, '') as T;
}
