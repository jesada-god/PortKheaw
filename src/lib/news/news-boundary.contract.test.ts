import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { newsIngestEnabled } from '@/src/config/features';
import { readMigration } from '@/src/test/news-db';

const root = process.cwd();
const slash = (path: string) => relative(root, path).replace(/\\/g, '/');

function resolveImport(from: string, specifier: string): string | null {
  const base = specifier.startsWith('@/') ? resolve(root, specifier.slice(2))
    : specifier.startsWith('.') ? resolve(dirname(from), specifier) : null;
  if (!base) return null;
  return [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx')]
    .find((path) => existsSync(path) && statSync(path).isFile()) ?? null;
}

const imports = new Map<string, string[]>();
function importsOf(file: string): string[] {
  let found = imports.get(file);
  if (!found) {
    found = [...readFileSync(file, 'utf8').matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)]
      .flatMap((match) => resolveImport(file, match[1]!) ?? []);
    imports.set(file, found);
  }
  return found;
}

/** Every project file reachable from `entry`, dynamic imports included. */
function reachable(entry: string): Set<string> {
  const seen = new Set<string>();
  const queue = [resolve(root, entry)];
  for (let file = queue.pop(); file; file = queue.pop()) {
    if (seen.has(file)) continue;
    seen.add(file);
    queue.push(...importsOf(file));
  }
  return new Set([...seen].map(slash));
}
const files = (directory: string): string[] => readdirSync(resolve(root, directory), { withFileTypes: true })
  .flatMap((entry) => entry.isDirectory() ? files(`${directory}/${entry.name}`) : [`${directory}/${entry.name}`]);

/** The news job, the one reader's request that may have a stock's summary written, and the valuation job, which borrows the same model call to sort a new company once. */
it('only the cron route can reach a news provider, and two more routes the summariser', () => {
  const provider = (path: string) => /^src\/lib\/news\/(provider\.ts|providers\/(alpaca|newsapi)\.ts|ingest\/run\.ts)$/.test(path);
  const summariser = (path: string) => path === 'src/lib/news/ingest/summarize.ts';
  const entries = files('app').filter((path) => /\/(page|route|layout)\.tsx?$/.test(path));
  expect(entries.length).toBeGreaterThan(20);
  const reaching = (match: (path: string) => boolean) => entries.filter((entry) => [...reachable(entry)].some(match)).sort();
  expect(reaching(provider)).toEqual(['app/api/cron/news/route.ts']);
  expect(reaching(summariser)).toEqual(['app/api/cron/news/route.ts', 'app/api/cron/valuation/route.ts', 'app/api/news/brief/[symbol]/route.ts']);
}, 60_000);

it('applying the schedule migration schedules nothing and copies no secret', () => {
  const sql = readMigration('202612240004_news_ingest_cron.sql').replace(/--.*$/gm, '');
  const outsideFunctions = sql.replace(/\$\$[\s\S]*?\$\$/g, '');
  expect(outsideFunctions).not.toMatch(/cron\.schedule|\bselect\b/i);
  expect(sql).toContain("'5,20,35,50 * * * *'");
  expect(sql).toContain('/api/cron/news');
  expect(sql).toContain('vault.decrypted_secrets');
});

afterEach(() => vi.unstubAllEnvs());
it('is off unless it is switched on', () => {
  for (const value of [undefined, '', 'false', '0']) {
    vi.stubEnv('NEWS_INGEST_ENABLED', value);
    expect(newsIngestEnabled(), String(value)).toBe(false);
  }
  vi.stubEnv('NEWS_INGEST_ENABLED', 'true');
  expect(newsIngestEnabled()).toBe(true);
});
