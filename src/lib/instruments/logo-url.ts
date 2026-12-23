/** The product's own logo address, and nothing else: no I/O, safe in any bundle. */

const LOGO_PATH = '/api/instruments/logo/';

/**
 * What a logo may be requested for. Stricter than the market-data symbol rule
 * because this value becomes a storage path: no `^`, no slash, no leading dot.
 */
const LOGO_SYMBOL = /^[A-Z0-9][A-Z0-9.-]{0,19}$/;

export function parseLogoSymbol(value: string): string | null {
  const symbol = value.trim().toUpperCase();
  return LOGO_SYMBOL.test(symbol) ? symbol : null;
}

export function logoFileUrl(symbol: string, version?: string | null): string {
  const path = `${LOGO_PATH}${encodeURIComponent(symbol)}`;
  return version ? `${path}?v=${encodeURIComponent(version)}` : path;
}

export function isLogoFileUrl(value: string | null | undefined): boolean {
  return value?.startsWith(LOGO_PATH) === true;
}
