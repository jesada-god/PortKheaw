/** The product's own logo address, and nothing else: no I/O, safe in any bundle. */

const LOGO_PATH = '/api/instruments/logo/';

/** Leads every version made by the current preparation rules in `logo-image.ts`. */
export const LOGO_REVISION = 'r2-';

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

export function isCurrentLogoVersion(version: string | null | undefined): boolean {
  return version?.startsWith(LOGO_REVISION) === true;
}

/** A stored file's URL whose picture was prepared by the current rules. */
export function isCurrentLogoFileUrl(value: string | null | undefined): boolean {
  return isLogoFileUrl(value) && isCurrentLogoVersion(value?.split('?v=')[1]);
}

export function isLogoFileUrl(value: string | null | undefined): boolean {
  return value?.startsWith(LOGO_PATH) === true;
}
