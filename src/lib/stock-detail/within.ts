/**
 * Waits at most `ms` for something the page can be shown without.
 *
 * `null` for a failure and for an answer that came too late, so an optional
 * supplier can neither break the page nor hold it back. The work itself is left
 * running: it fills its own cache for the next reader.
 */
export async function within<T>(work: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
  });
  try {
    return await Promise.race([work.catch(() => null), timeout]);
  } finally {
    clearTimeout(timer);
  }
}
