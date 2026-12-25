import { rememberOnAccount } from '@/src/lib/account-state/client';

/**
 * The fee the reader last paid, offered as the next order's starting point.
 * Commission is a property of the broker, not of the contract, so the same
 * number is right nearly every time and re-typing it is pure friction.
 *
 * Storage is read defensively: it is absent during SSR and throws outright in
 * private-browsing modes, and neither is a reason to fail to open the sheet.
 */
const FEE_STORAGE_KEY = 'options_default_fee';
export const OPTION_FEE_ACCOUNT_KEY = 'option-fee';

const parseFee = (value: unknown): string | null =>
  typeof value === 'string' && /^\d+(?:\.\d{1,8})?$/.test(value.trim()) ? value.trim() : null;

export function readStoredFee(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return parseFee(window.localStorage.getItem(FEE_STORAGE_KEY));
  } catch {
    return null;
  }
}

export function writeStoredFee(value: string): void {
  rememberOnAccount(OPTION_FEE_ACCOUNT_KEY, value);
  try {
    window.localStorage.setItem(FEE_STORAGE_KEY, value);
  } catch {
    // A reader who blocks storage simply starts from 0 next time.
  }
}

export function adoptOptionFee(value: unknown): void {
  const fee = parseFee(value);
  if (fee !== null) window.localStorage.setItem(FEE_STORAGE_KEY, fee);
}
