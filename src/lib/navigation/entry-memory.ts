/** Scroll position and list state per history entry, kept for this tab only. */
const STORAGE_KEY = 'portkheaw-nav';
const MAX_ENTRIES = 60;

interface Remembered { y?: number; state?: Record<string, unknown> }

let entries: Map<string, Remembered> | null = null;

function load(): Map<string, Remembered> {
  if (entries) return entries;
  entries = new Map();
  try {
    const stored: unknown = JSON.parse(window.sessionStorage.getItem(STORAGE_KEY) ?? '[]');
    if (Array.isArray(stored)) entries = new Map(stored as [string, Remembered][]);
  } catch {
    // Storage is unavailable or unreadable: memory still works until a reload.
  }
  return entries;
}

function update(key: string, patch: Remembered) {
  const all = load();
  const next = { ...all.get(key), ...patch };
  all.delete(key);
  all.set(key, next);
  while (all.size > MAX_ENTRIES) all.delete(all.keys().next().value as string);
}

export function persistEntryMemory() {
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify([...load()]));
  } catch {
    // Private mode or a full quota.
  }
}

export const rememberScroll = (key: string, y: number) => update(key, { y });
export const rememberedScroll = (key: string): number => load().get(key)?.y ?? 0;

export function rememberState(key: string, name: string, value: unknown) {
  update(key, { state: { ...load().get(key)?.state, [name]: value } });
}
export const rememberedState = (key: string, name: string): unknown => load().get(key)?.state?.[name];
