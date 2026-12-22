import Link from 'next/link';

/**
 * "Older items" for a cursor-paginated list. Carries the current filters so
 * the next page is the same query, and starts over from the newest via the
 * second link once the reader has paged back.
 */
export function OlderPageLink({
  basePath,
  nextCursor,
  params,
  paged,
}: {
  basePath: string;
  nextCursor: string | null;
  params: Record<string, string | null | undefined>;
  /** True when the current view is already past the first page. */
  paged: boolean;
}) {
  if (!nextCursor && !paged) return null;
  const query = (extra: Record<string, string>) => {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries({ ...params, ...extra })) {
      if (value) search.set(key, value);
    }
    const text = search.toString();
    return text ? `${basePath}?${text}` : basePath;
  };
  return (
    <nav aria-label="หน้ารายการ" className="flex flex-wrap items-center justify-between gap-3 text-sm">
      {paged ? (
        <Link href={query({})} className="text-[var(--accent)] underline-offset-4 hover:underline">
          กลับไปรายการล่าสุด
        </Link>
      ) : <span />}
      {nextCursor && (
        <Link href={query({ before: nextCursor })} className="text-[var(--accent)] underline-offset-4 hover:underline">
          ดูรายการก่อนหน้า
        </Link>
      )}
    </nav>
  );
}
