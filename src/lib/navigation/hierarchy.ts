import { primaryNavItems } from '@/src/config/navigation';
import { isAuthShellPath, withoutConsoleCode } from '@/src/lib/auth/paths';

/**
 * Where every page sits, and which page is one level above it.
 *
 * "Back" in this app means one level up. Browser history says where the reader
 * actually came from; this map only answers when there is no such page — a
 * shared link, a bookmark, a push notification.
 */

export const HOME_PATH = '/';

/** The dock's destinations: level one, and the only pages with no back arrow. */
const TAB_PATHS: ReadonlySet<string> = new Set(primaryNavItems.map((item) => item.href));

/** First match wins, so a child is listed before the page it belongs to. */
const PARENTS: ReadonlyArray<readonly [prefix: string, parent: string]> = [
  // Search is the public list of stocks; /watchlist would bounce a signed-out
  // reader who opened a shared stock link to the sign-in form.
  ['/stock/', '/search'],
  ['/tools/', '/tools'],
  ['/portfolio/', '/portfolio'],
  ['/settings/refunds/', '/settings/refunds'],
  ['/settings/refunds', '/settings/subscription'],
  ['/settings/', '/settings'],
  ['/alerts', '/settings'],
  ['/support/', '/support'],
  ['/admin/refunds/', '/admin/refunds'],
  ['/admin/support/', '/admin/support'],
  ['/admin/', '/admin'],
];

export function isTabPath(pathname: string): boolean {
  return TAB_PATHS.has(pathname);
}

export function isAuthPath(pathname: string): boolean {
  return isAuthShellPath(pathname);
}

export function parentPath(address: string): string {
  const pathname = withoutConsoleCode(address);
  const match = PARENTS.find(([prefix]) => (
    prefix.endsWith('/') ? pathname.startsWith(prefix) && pathname.length > prefix.length : pathname === prefix
  ));
  return match?.[1] ?? HOME_PATH;
}
