import 'server-only';

import { unstable_cache } from 'next/cache';

const DAY_SECONDS = 24 * 60 * 60;

/**
 * One answer for every server, kept when a server restarts.
 *
 * Put the date in `key` when yesterday's answer must not be served. A throw is
 * never stored. Where that store does not exist, as in a script, the work is
 * simply done.
 */
export async function onceAcrossServers<T>(key: string[], load: () => Promise<T>): Promise<T> {
  let started = false;
  try {
    return await unstable_cache(() => { started = true; return load(); }, key, { revalidate: DAY_SECONDS })();
  } catch (cause) {
    if (started) throw cause;
    return load();
  }
}
