import { HOME_PATH, isAuthPath, isTabPath } from './hierarchy';

/**
 * What this app knows about one browser-history entry. It is stored in the
 * entry's own `history.state`, so it survives a refresh and is never confused
 * by other sites in the same tab, which `history.length` counts.
 */
export interface NavEntry {
  /** Identity of the page entry; scroll and list state are remembered under it. */
  readonly key: string;
  /** Popups open above the page. Each one owns one extra history entry. */
  readonly layers: number;
  /** Pathnames of the app's pages up to and including this one, oldest first. */
  readonly trail: readonly string[];
}

export interface NavPlan {
  /** Entries to step back, silently, before writing. Zero or negative. */
  readonly go: number;
  readonly method: 'push' | 'replace';
  readonly entry: NavEntry;
}

/** The page's position among this app's history entries. */
export function entryIndex(entry: NavEntry): number {
  return entry.trail.length - 1 + entry.layers;
}

/** Steps from here back to the Home entry underneath, or 0 when there is none. */
export function stepsToHome(entry: NavEntry): number {
  const home = entry.trail.lastIndexOf(HOME_PATH);
  return home < 0 || home === entry.trail.length - 1 ? 0 : home - entryIndex(entry);
}

/**
 * The position the destination should occupy, given what is underneath.
 *
 *  - a tab sits directly on Home, or takes the bottom entry when Home was never
 *    opened, so Back from any tab is Home or the way out;
 *  - finishing sign-in drops every sign-in page behind it;
 *  - replacing a page with the one already underneath does not leave it twice.
 */
function slotFor(trail: readonly string[], kind: 'push' | 'replace', path: string): number {
  const base = trail.length - 1;
  if (isTabPath(path)) {
    const home = trail.lastIndexOf(HOME_PATH);
    if (home < 0) return 0;
    return path === HOME_PATH ? home : home + 1;
  }
  if (isAuthPath(path) && isAuthPath(trail[base])) {
    // sign-in -> forgot -> "back to sign-in" returns to the form already there.
    let slot = base;
    while (slot >= 0 && isAuthPath(trail[slot])) {
      if (trail[slot] === path) return slot;
      slot -= 1;
    }
  }
  if (kind === 'push') return base + 1;
  let slot = base;
  if (isAuthPath(trail[base]) && !isAuthPath(path)) {
    while (slot > 0 && isAuthPath(trail[slot - 1])) slot -= 1;
  }
  return slot > 0 && trail[slot - 1] === path ? slot - 1 : slot;
}

export function planNavigation(
  current: NavEntry,
  kind: 'push' | 'replace',
  path: string,
  newKey: () => string,
): NavPlan {
  const base = current.trail.length - 1;
  // A filter, a range, a sub-tab, a hash: the same page, so the same entry.
  if (path === current.trail[base]) return { go: 0, method: 'replace', entry: current };

  const slot = slotFor(current.trail, kind, path);
  const entry: NavEntry = { key: newKey(), layers: 0, trail: [...current.trail.slice(0, slot), path] };
  const from = entryIndex(current);
  if (slot === from + 1) return { go: 0, method: 'push', entry };
  if (slot === from) return { go: 0, method: 'replace', entry };
  // Step to just before the slot and push, which also drops what was above it.
  if (slot > 0) return { go: slot - 1 - from, method: 'push', entry };
  return { go: -from, method: 'replace', entry };
}
