import type { ReactNode } from 'react';

/**
 * Holds something the server rendered. Never put it straight inside an HTML element.
 *
 * It reaches the browser as a stream and can still be loading when React starts
 * hydrating. An element that has to wait for its own child is started again, but
 * React does not go back to that element in the server's HTML, so it reports a
 * mismatch (error #418) and redraws the whole page. A component can wait safely.
 */
export function ServerSlot({ children }: { children: ReactNode }) {
  return children;
}
