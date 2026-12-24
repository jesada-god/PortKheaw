import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { primaryNavItems } from '@/src/config/navigation';

/**
 * Every page below the dock has a back arrow, and every arrow is the same one.
 *
 * The product is installable, so many visits have no browser chrome: a page with
 * no way back of its own is a dead end. Where the arrow leads is decided in
 * `src/lib/navigation`, not here and not by the page.
 */
const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');

function files(directory: string): string[] {
  return readdirSync(join(process.cwd(), directory), { recursive: true, encoding: 'utf8' })
    .map((file) => `${directory}/${file.replaceAll('\\', '/')}`)
    .filter((file) => file.endsWith('.tsx') && !file.includes('.test.'));
}

const TAB_PAGES = primaryNavItems.map((item) => (item.href === '/' ? 'app/page.tsx' : `app${item.href}/page.tsx`));

/** Pages whose arrow, or whole view, is drawn by the client component they render. */
const ARROW_ELSEWHERE: Readonly<Record<string, string>> = {
  'app/portfolio/transactions/page.tsx': 'src/components/portfolio/TransactionHistoryClient.tsx',
};

describe('back navigation', () => {
  it('gives every Header below the dock a back control', () => {
    const missing = files('app')
      .filter((file) => file.endsWith('/page.tsx') && !TAB_PAGES.includes(file) && !(file in ARROW_ELSEWHERE))
      .filter((file) => (read(file).match(/<Header\b[^>]*>/g) ?? []).some((header) => !/\sback\b/.test(header)));
    expect(missing).toEqual([]);
  });

  it('finds the arrow in the component for the pages that keep it there', () => {
    for (const component of [
      ...Object.values(ARROW_ELSEWHERE),
      'src/components/stock/StockDetailClient.tsx',
      'src/components/industry/IndustryDetailClient.tsx',
    ]) expect(read(component), component).toContain('<BackButton');
  });

  it('leaves the dock destinations without one', () => {
    for (const page of TAB_PAGES) expect(read(page), page).not.toMatch(/<Header\b[^>]*\sback\b/);
  });

  it('keeps every step through history in the one module that decides them', () => {
    const strays = [...files('app'), ...files('src')]
      .filter((file) => /router\.back\(|history\.(back|go|pushState|replaceState|length)\b/.test(read(file)));
    expect(strays).toEqual([]);
  });
});
