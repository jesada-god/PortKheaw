/*
 * A signed-in walk through the portfolio in a real browser — the check no unit
 * test can make: that the pages a holder actually sees render, export and keep
 * their privacy setting after sign-in.
 *
 *   E2E_EMAIL=... E2E_PASSWORD=... node scripts/e2e-signed-in.mjs [baseUrl]
 *
 * USE A TEST ACCOUNT, never a real one. The walk writes NO ledger rows; the only
 * thing it changes is the eye button, and it puts that back the way it found it.
 * Without the two variables it says so and exits 0, so it can sit in a pipeline
 * before the account exists.
 *
 * Needs a Chromium-family browser on the machine (Chrome or Edge), driven
 * through the `playwright-core` already in devDependencies.
 */
import { chromium } from 'playwright-core';

const base = (process.argv[2] ?? process.env.E2E_BASE_URL ?? 'https://portkheaw.vercel.app').replace(/\/$/, '');
const email = process.env.E2E_EMAIL;
const password = process.env.E2E_PASSWORD;
if (!email || !password) {
  console.log('SKIP  signed-in walk — set E2E_EMAIL and E2E_PASSWORD (a test account) to run it');
  process.exit(0);
}

const results = [];
async function step(name, run) {
  try {
    results.push({ name, ok: true, detail: (await run()) ?? 'ok' });
  } catch (error) {
    results.push({ name, ok: false, detail: error instanceof Error ? error.message.split('\n')[0] : String(error) });
    throw error;
  }
}

async function launch() {
  for (const channel of ['chrome', 'msedge']) {
    try { return await chromium.launch({ channel, headless: true }); } catch { /* next */ }
  }
  return chromium.launch({ headless: true });
}

const browser = await launch();
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'th-TH', acceptDownloads: true });
const page = await context.newPage();
const pageErrors = [];
page.on('pageerror', (error) => pageErrors.push(error.message));

try {
  await step('sign in', async () => {
    await page.goto(`${base}/auth/sign-in?next=%2Fportfolio`, { waitUntil: 'domcontentloaded' });
    await page.fill('input[name="email"]', email);
    await page.fill('input[name="password"]', password);
    await Promise.all([
      page.waitForURL(/\/portfolio(?:[/?#]|$)/, { timeout: 30_000 }),
      page.click('form button[type="submit"]'),
    ]);
    return page.url().replace(base, '');
  });

  await step('portfolio hero renders', async () => {
    await page.waitForSelector('[data-testid="portfolio-hero"]', { timeout: 30_000 });
    return 'visible';
  });

  await step('eye button is remembered across a reload', async () => {
    const button = page.locator('[data-testid="portfolio-hero"] button[aria-label*="ยอดเงิน"]').first();
    const before = await button.getAttribute('aria-label');
    await button.click();
    const after = await button.getAttribute('aria-label');
    if (after === before) throw new Error('the eye button did not change');
    await page.waitForTimeout(1_500); // let the account write land
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('[data-testid="portfolio-hero"]');
    await page.waitForTimeout(1_500);
    const reloaded = await page.locator('[data-testid="portfolio-hero"] button[aria-label*="ยอดเงิน"]').first().getAttribute('aria-label');
    // Put it back the way it was.
    await page.locator('[data-testid="portfolio-hero"] button[aria-label*="ยอดเงิน"]').first().click();
    await page.waitForTimeout(1_500);
    if (reloaded !== after) throw new Error(`after reload it read "${reloaded}", expected "${after}"`);
    return `${before} → ${after}, kept after reload, restored`;
  });

  await step('history page renders and exports CSV', async () => {
    await page.goto(`${base}/portfolio/transactions`, { waitUntil: 'domcontentloaded' });
    const link = page.locator('[data-testid="transaction-history-export"]');
    await link.waitFor({ timeout: 30_000 });
    const [download] = await Promise.all([page.waitForEvent('download'), link.click()]);
    const path = await download.path();
    const { readFile } = await import('node:fs/promises');
    const text = (await readFile(path, 'utf8')).replace(/^\uFEFF/, '');
    if (!text.startsWith('date,time,type,symbol')) throw new Error('the file is not the ledger CSV');
    return `${text.trim().split(/\r?\n/).length - 1} rows`;
  });

  await step('no uncaught errors in the page', async () => {
    if (pageErrors.length) throw new Error(pageErrors.slice(0, 3).join(' | '));
    return 'none';
  });
} catch {
  // The failing step is already recorded; fall through to the report.
} finally {
  await browser.close();
}

for (const item of results) console.log(`${item.ok ? 'PASS' : 'FAIL'}  ${item.name} — ${item.detail}`);
if (results.some((item) => !item.ok)) process.exit(1);
