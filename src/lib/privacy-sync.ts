'use client';

import { getAccountPrivacyAction, setAccountPrivacyAction } from '@/app/settings/privacy-actions';
import { useStore } from '@/src/store/useStore';

/*
 * The eye button, shared by every device the owner signs in on.
 *
 * Writes go out only from an explicit press (`rememberPrivacyChoice`), never
 * from the store changing — the store also changes when a browser reads its own
 * old value back from local storage, and pushing that would let a stale device
 * overwrite the choice just made on another one.
 *
 * Reads come in on load and whenever the tab becomes visible again, and win
 * unless the owner pressed the button on THIS device after the read started.
 * Signed out, offline, or before the database column exists, every call here
 * quietly does nothing and the browser's own value stands.
 */
let lastLocalChoiceAt = 0;

export function rememberPrivacyChoice(hidden: boolean): void {
  lastLocalChoiceAt = Date.now();
  void setAccountPrivacyAction(hidden).catch(() => {});
}

export async function adoptAccountPrivacy(): Promise<void> {
  const startedAt = Date.now();
  let account: Awaited<ReturnType<typeof getAccountPrivacyAction>> = null;
  try {
    account = await getAccountPrivacyAction();
  } catch {
    return;
  }
  if (!account || lastLocalChoiceAt > startedAt) return;
  if (useStore.getState().privacyMode !== account.hidden) useStore.getState().setPrivacyMode(account.hidden);
}
