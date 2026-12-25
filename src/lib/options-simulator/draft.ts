import { rememberOnAccount, sameData } from '@/src/lib/account-state/client';

/** The simulation being worked on and not yet saved, on this browser and on the account. */

export const DRAFT_STORAGE_KEY = 'nexora-options-simulator-draft-v1';
export const DRAFT_ACCOUNT_KEY = 'simulator-draft';
/** Another device's draft has replaced the one this browser kept. */
export const DRAFT_CHANGED_EVENT = 'portkheaw:simulator-draft-changed';
/** Typing goes on for a while; the account needs only where it stopped. */
const ACCOUNT_DELAY_MS = 3_000;

export function sendDraft(draft: object): void {
  rememberOnAccount(DRAFT_ACCOUNT_KEY, draft, ACCOUNT_DELAY_MS);
}

export function clearDraft(): void {
  localStorage.removeItem(DRAFT_STORAGE_KEY);
  rememberOnAccount(DRAFT_ACCOUNT_KEY, null);
}

export function adoptDraft(value: unknown): void {
  let kept: unknown = null;
  try { kept = JSON.parse(localStorage.getItem(DRAFT_STORAGE_KEY) ?? 'null'); } catch { /* unreadable: replaced */ }
  if (sameData(kept, value)) return;
  if (value === null) localStorage.removeItem(DRAFT_STORAGE_KEY);
  else if (typeof value === 'object' && !Array.isArray(value)) localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(value));
  else return;
  window.dispatchEvent(new Event(DRAFT_CHANGED_EVENT));
}
