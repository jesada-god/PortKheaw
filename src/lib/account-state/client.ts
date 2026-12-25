/*
 * What the reader sets on one device, shared by every device they sign in on.
 *
 * Each feature keeps its own copy in the browser and reads that first, so a page
 * is never held up and still works signed out or offline. This adds two things:
 * a change the reader makes is sent to the account, and what the account holds is
 * handed to the features on load and on coming back to the tab.
 *
 * Only a change the reader makes is ever sent. A browser restoring its own old
 * value must not overwrite the choice just made on another device. A change that
 * has not reached the account yet beats whatever the account says.
 *
 * Plain requests rather than server actions: they do not queue behind a
 * navigation, and `keepalive` lets the last one outlive the page.
 */

export type AccountState = ReadonlyMap<string, unknown>;
type Listener = (state: AccountState) => void;

const URL = '/api/account-state';
const listeners = new Set<Listener>();
const unsaved = new Map<string, unknown>();
const changes = new Map<string, number>();
let signedIn = false;
/** Moves on every sign-in and sign-out, so an answer for one account never reaches another. */
let session = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
let sending: Promise<void> = Promise.resolve();

export function setAccountSignedIn(value: boolean): void {
  if (value === signedIn) return;
  signedIn = value;
  session += 1;
  clearTimeout(timer);
  unsaved.clear();
}

/** Keeps a change the reader just made. `waitMs` gathers a burst of them into one request. */
export function rememberOnAccount(key: string, value: unknown, waitMs = 0): void {
  if (!signedIn) return;
  changes.set(key, (changes.get(key) ?? 0) + 1);
  unsaved.set(key, value);
  clearTimeout(timer);
  timer = setTimeout(() => void sendUnsaved(), waitMs);
}

/** Sends what is waiting. Whatever fails is kept, and sent again before the next read. */
export function sendUnsaved(keepalive = false): Promise<void> {
  clearTimeout(timer);
  sending = sending.then(async () => {
    if (!unsaved.size) return;
    const startedIn = session;
    const batch = [...unsaved];
    const response = await fetch(URL, {
      method: 'PUT',
      keepalive,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ items: batch.map(([key, value]) => ({ key, value })) }),
    }).catch(() => null);
    // Refused (signed out, not acceptable): asking again would only be refused again.
    if (!response || response.status >= 500 || response.status === 429 || startedIn !== session) return;
    for (const [key, value] of batch) if (unsaved.get(key) === value) unsaved.delete(key);
  });
  return sending;
}

/** Hears what the account holds each time it is read. Returns the way to stop. */
export function onAccountState(listener: Listener): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Reads the account and hands it out. Returns its saved language, or null when nothing was read. */
export async function readAccountState(): Promise<string | null> {
  if (!signedIn) return null;
  await sendUnsaved();
  const startedIn = session;
  const before = new Map(changes);
  try {
    const response = await fetch(URL, { cache: 'no-store' });
    if (!response.ok) return null;
    const { data } = await response.json() as { data: { items: { key: string; value: unknown }[]; language: string | null } };
    if (startedIn !== session) return null;
    const state = new Map(data.items
      .filter(({ key }) => !unsaved.has(key) && changes.get(key) === before.get(key))
      .map(({ key, value }) => [key, value]));
    listeners.forEach((listener) => listener(state));
    return data.language;
  } catch {
    return null;
  }
}

/** Equal as data. The database does not keep the order of an object's fields. */
export function sameData(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b || Array.isArray(a) !== Array.isArray(b)) return false;
  const left = a as Record<string, unknown>, right = b as Record<string, unknown>;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every((key) => key in right && sameData(left[key], right[key]));
}
