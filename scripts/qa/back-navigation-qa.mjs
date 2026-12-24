/*
 * Back, walked in a real browser at handset size.
 *
 * Unit tests cover the rules; this covers what only the real router and the real
 * browser can show: that both agree on every entry. Nothing here reaches a real
 * account: a stand-in for Supabase runs on this machine, with one made-up reader.
 *
 *   NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54329 \
 *   NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=qa-publishable  npx next build
 *   node scripts/qa/back-navigation-qa.mjs
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { chromium } from 'playwright-core';

const BACKEND_PORT = 54329;
const APP_PORT = 3137;
const base = `http://127.0.0.1:${APP_PORT}`;

/* ------------------------------------------------------- stand-in backend */

const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const USER_ID = '00000000-0000-4000-8000-000000000001';
const LIST_ID = '00000000-0000-4000-8000-000000000002';
const PORTFOLIO_ID = '00000000-0000-4000-8000-000000000003';
const user = {
  id: USER_ID, aud: 'authenticated', role: 'authenticated', email: 'qa@example.com',
  app_metadata: { provider: 'email' }, user_metadata: {}, identities: [], created_at: '2026-01-01T00:00:00Z',
};
const expiresAt = Math.floor(Date.now() / 1000) + 3600;
const token = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub: USER_ID, role: 'authenticated', exp: expiresAt })}.qa`;
const now = new Date().toISOString();
const newsId = (index) => `00000000-0000-4000-8000-0000000001${String(index).padStart(2, '0')}`;
const news = Array.from({ length: 12 }, (_, index) => ({
  id: newsId(index), title: `Story ${index}`, source: 'QA', url: `https://example.com/story-${index}`, image_url: null,
  published_at: new Date(Date.now() - (index + 1) * 600_000).toISOString(), status: 'ready', is_market: true, symbols: ['AAPL'],
  summary: {
    title_th: `ข่าวทดสอบ ${index}`, one_liner: 'สรุป', what_happened: 'เนื้อหา '.repeat(60), key_numbers: [],
    why_it_matters: null, watch_next: [], overall_impact: 'unclear', us_market_relevance: 'high', source_depth: 'full',
    affected: [{ name: 'Apple', ticker: 'AAPL', direction: 'unclear', reason: 'ทดสอบ', basis: 'source' }],
  },
}));
const tables = {
  watchlists: [{ id: LIST_ID, name: 'หลัก', created_at: now }],
  watchlist_items: ['AAPL', 'MSFT', 'NVDA', 'AMZN', 'GOOGL', 'META', 'TSLA', 'AMD', 'NFLX', 'INTC', 'KO', 'JPM', 'V', 'DIS'].map((symbol, index) => ({
    id: `00000000-0000-4000-8000-0000000002${String(index).padStart(2, '0')}`, watchlist_id: LIST_ID, symbol, created_at: now, pinned: false,
  })),
  portfolios: [{
    id: PORTFOLIO_ID, name: 'พอร์ตทดสอบ', base_currency: 'USD', portfolio_type: 'STOCK', is_legacy: false, archived_at: null,
    deleted_at: null, purge_after: null, target_value_usd: null, target_date: null, created_at: now,
  }],
  user_settings: [{ timezone: 'Asia/Bangkok', aggregate_target_value_usd: null, aggregate_target_date: null, overview_watchlist_id: LIST_ID }],
};
const routines = {
  get_or_create_default_watchlist: LIST_ID,
  get_or_create_default_portfolio: PORTFOLIO_ID,
  resolve_runtime_posture: [{ maintenance_enabled: false, security_lockdown_enabled: false, is_admin: false }],
  get_my_account_access: [{
    role: 'user', tier: 'elite', status: 'active', trial_ends_at: null, trial_used_at: null, account_status: 'active',
    current_period_end: new Date(Date.now() + 30 * 86_400_000).toISOString(), preview_mode: 'actual', preview_expires_at: null, database_now: now,
  }],
  list_news_articles: news,
};

const backend = createServer(async (request, response) => {
  let body = '';
  for await (const chunk of request) body += chunk;
  const url = new URL(request.url, base);
  const send = (value, status = 200) => {
    response.writeHead(status, { 'content-type': 'application/json' });
    response.end(JSON.stringify(value));
  };
  if (url.pathname === '/auth/v1/token') return send({ access_token: token, refresh_token: 'qa', token_type: 'bearer', expires_in: 3600, expires_at: expiresAt, user });
  if (url.pathname === '/auth/v1/user') return request.headers.authorization === `Bearer ${token}` ? send(user) : send({ message: 'no session' }, 401);
  if (url.pathname === '/auth/v1/logout') { response.writeHead(204); return response.end(); }
  if (url.pathname === '/auth/v1/settings') return send({ external: {} });
  const routine = url.pathname.match(/^\/rest\/v1\/rpc\/(\w+)/)?.[1];
  if (routine === 'get_news_article') return send(news.find((row) => row.id === JSON.parse(body).p_id) ?? null);
  if (routine) return routine in routines ? send(routines[routine]) : send(null);
  const rows = (tables[url.pathname.split('/').pop()] ?? []).filter((row) => !(url.searchParams.get('deleted_at') ?? '').startsWith('not.') || row.deleted_at);
  return send(String(request.headers.accept).includes('pgrst.object') ? rows[0] ?? null : rows);
});

/* ------------------------------------------------------------------- walk */

const app = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '-p', String(APP_PORT)], {
  env: {
    ...process.env, NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${BACKEND_PORT}`,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'qa-publishable', SUPABASE_SERVICE_ROLE_KEY: 'qa-service-role',
  },
  stdio: process.env.QA_LOG ? 'inherit' : 'ignore',
});
await new Promise((resolve) => { backend.listen(BACKEND_PORT, '127.0.0.1', resolve); });

async function launch() {
  for (const channel of ['chrome', 'msedge']) {
    try { return await chromium.launch({ channel, headless: true }); } catch { /* next */ }
  }
  return chromium.launch({ headless: true });
}

const results = [];
let hydrationMisses = 0;
let browser;
/** Signed in once and shared: the app limits sign-in attempts per address. */
let session;

/** One reader in one tab. Each walk gets its own, so they can run side by side. */
async function reader({ signedIn = true, reducedMotion = 'no-preference' } = {}) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'th-TH', reducedMotion, serviceWorkers: 'block',
    storageState: signedIn ? session : undefined,
  });
  context.setDefaultTimeout(20_000);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => {
    // Home now and then fails to hydrate on a first load. It did before Back was
    // reworked (seen on c8602ea too), so it is reported here and fails nothing.
    if (error.message.includes('error #418')) { hydrationMisses += 1; return; }
    // What that leaves behind: React's own streaming script finds its placeholder gone.
    if (/at \$RS /.test(error.stack ?? '')) return;
    errors.push(`${error.message} at ${page.url()}`);
  });
  const path = () => new URL(page.url()).pathname;
  const at = async (expected, what = '') => {
    await page.waitForURL((url) => url.pathname === expected, { timeout: 15_000, waitUntil: 'commit' })
      .catch(() => { throw new Error(`${what} expected ${expected}, on ${path()}`); });
    await page.waitForTimeout(700);
    if (path() !== expected) throw new Error(`${what} expected to stay on ${expected}, moved to ${path()}`);
  };
  const open = async (url) => { await page.goto(base + url, { waitUntil: 'load' }); await page.waitForTimeout(800); };
  // Deferred, so leaving the app does not cut the call itself short.
  const back = () => page.evaluate(() => { setTimeout(() => window.history.back(), 0); });
  const arrow = () => page.locator('button[aria-label="ย้อนกลับ"], button[aria-label="กลับ"]').first().click();
  const tab = (href) => page.evaluate((target) => document.querySelector(`.dock a[href="${target}"]`).click(), href);
  const signIn = async () => {
    await page.fill('input[name="email"]', 'qa@example.com');
    await page.fill('input[name="password"]', 'qa-password-1');
    await page.click('form button[type="submit"]');
  };
  return { context, page, errors, path, at, open, back, arrow, tab, signIn, close: () => context.close() };
}

async function walk(name, options, run) {
  let tabOfReader;
  try {
    tabOfReader = await reader(options);
    const detail = await run(tabOfReader);
    if (tabOfReader.errors.length) throw new Error(`page error: ${tabOfReader.errors[0]}`);
    results.push([true, name, detail ?? '']);
  } catch (error) {
    results.push([false, name, String(error.message).split('\n')[0]]);
    if (process.env.QA_SHOTS) await tabOfReader?.page.screenshot({ path: `${process.env.QA_SHOTS}/${parseInt(name, 10)}.png`, fullPage: true }).catch(() => undefined);
  } finally {
    await tabOfReader?.close();
  }
}

const scrollY = (page) => page.evaluate(() => Math.round(window.scrollY));
const historyLength = (page) => page.evaluate(() => window.history.length);
const stockLink = (page, symbol = 'AAPL') => page.locator(`main a[href="/stock/${symbol}"], main button:has-text("${symbol}")`).first();
/** Home's stories load once they are scrolled near. */
async function storyOnHome(page, index) {
  const story = page.locator(`a[href="/news/${newsId(index)}"]`).first();
  for (let step = 0; step < 25 && !(await story.count()); step += 1) {
    await page.evaluate(() => window.scrollBy(0, 500));
    await page.waitForTimeout(200);
  }
  await story.scrollIntoViewIfNeeded();
  await page.waitForTimeout(500);
  return story;
}
/** One expiry with a few strikes, in the shape the options API answers. */
async function stubOptions(page) {
  const expiration = new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10);
  const head = { underlyingSymbol: 'AAPL', expirations: [expiration], provider: 'qa', asOf: now, timestampKind: 'receipt', status: 'delayed', delayedMinutes: 15, warnings: [] };
  const contract = (type) => (strike) => ({
    contractSymbol: `AAPL${expiration.slice(2).replaceAll('-', '')}${type === 'call' ? 'C' : 'P'}${String(strike * 1000).padStart(8, '0')}`,
    underlyingSymbol: 'AAPL', type, expiration, strike, bid: 4.9, ask: 5.1, last: 5, mark: null, volume: 10, openInterest: strike * 10,
    inTheMoney: null, multiplier: 100, currency: 'USD', provider: 'qa', marketDataProvider: null, marketDataFeed: null, asOf: now, oiAsOf: null,
    timestampKind: 'receipt', status: 'delayed', delayedMinutes: 15, impliedVolatility: 0.3, delta: 0.5, gamma: 0.02, theta: -0.04, vega: null, rho: null, valuationSource: null,
  });
  const strikes = [180, 190, 200, 210, 220];
  await page.route('**/api/**/options/expirations**', (route) => route.fulfill({ json: { data: head } }));
  await page.route('**/api/**/options/chain**', (route) => route.fulfill({
    json: { data: { ...head, spot: 200, expiration, completeness: 0.9, calls: strikes.map(contract('call')), puts: strikes.map(contract('put')) } },
  }));
}
/** The fresh start every walk needs: Home with nothing of the app beneath it. */
const home = async ({ open, at }) => { await open('/'); await at('/'); };

const WALKS = [
  ['1. หน้าแรก -> 3 แท็บ -> กลับ = หน้าแรก', {}, async (session) => {
    const { tab, at, back } = session;
    await home(session);
    for (const href of ['/watchlist', '/portfolio', '/tools']) { await tab(href); await at(href); }
    await back(); await at('/');
  }],
  ['2. ข่าว -> อ่าน -> หุ้น -> กลับ 2 ครั้ง = รายการข่าว ตำแหน่งเดิม', {}, async (session) => {
    const { page, at, back, arrow } = session;
    await home(session);
    const story = await storyOnHome(page, 3);
    const before = await scrollY(page);
    if (before < 200) throw new Error(`list was not scrolled (${before})`);
    await story.click(); await at(`/news/${newsId(3)}`);
    await page.locator('main a[href="/stock/AAPL"]').first().click(); await at('/stock/AAPL');
    await back(); await at(`/news/${newsId(3)}`);
    await arrow(); await at('/'); await page.waitForTimeout(1200);
    const after = await scrollY(page);
    if (Math.abs(after - before) > 40) throw new Error(`scroll ${before} -> ${after}`);
    return `scroll ${before} -> ${after}`;
  }],
  ['3. แท็บ -> หุ้น -> เปลี่ยนช่วงกราฟ 4 ครั้ง -> กลับ 1 ครั้ง = แท็บ', {}, async (session) => {
    const { page, tab, at, back } = session;
    await home(session); await tab('/watchlist'); await at('/watchlist');
    await stockLink(page).click(); await at('/stock/AAPL');
    await page.getByRole('button', { name: 'กราฟ', exact: true }).first().click();
    const length = await historyLength(page);
    for (let turn = 0; turn < 4; turn += 1) {
      await page.getByTestId('timeframe-trigger').click();
      await page.waitForTimeout(250);
      await page.locator('[data-timeframe-option]:not([disabled])').nth(turn + 2).click();
      await page.waitForTimeout(350);
    }
    const added = await historyLength(page) - length;
    if (added > 1) throw new Error(`${added} entries added`);
    await back(); await at('/watchlist');
  }],
  ['4. ลิงก์หุ้นตรง -> ลูกศร = หน้าแม่ (ค้นหา)', { signedIn: false }, async ({ page, open, at, arrow }) => {
    await page.goto('about:blank');
    await open('/stock/AAPL'); await arrow(); await at('/search');
  }],
  ['5. เปิด popup -> กลับ = ปิด อยู่หน้าเดิม', {}, async (session) => {
    const { page, tab, at, back } = session;
    await home(session); await tab('/portfolio'); await at('/portfolio');
    await page.getByTestId('portfolio-add-asset').click();
    await page.getByRole('dialog').waitFor(); await page.waitForTimeout(200);
    await back(); await page.getByRole('dialog').waitFor({ state: 'detached' });
    await at('/portfolio'); await back(); await at('/');
  }],
  ['6. ปิด popup ด้วย X / พื้นหลัง / Esc -> กลับ = หน้าก่อนหน้า', {}, async (session) => {
    const { page, tab, at, back } = session;
    for (const close of [
      () => page.getByRole('dialog').getByRole('button', { name: 'ปิดหน้าต่าง' }).click(),
      () => page.mouse.click(195, 5),
      () => page.keyboard.press('Escape'),
    ]) {
      await home(session); await tab('/portfolio'); await at('/portfolio');
      await page.getByTestId('portfolio-add-asset').click();
      await page.getByRole('dialog').waitFor(); await page.waitForTimeout(200);
      await close(); await page.getByRole('dialog').waitFor({ state: 'detached' });
      await at('/portfolio'); await back(); await at('/');
    }
  }],
  ['7. ล็อกอินเสร็จ -> กลับ = ไม่เจอหน้าล็อกอิน', { signedIn: false }, async ({ page, open, at, back, tab, signIn }) => {
    await open('/search'); await open('/stock/AAPL');
    await page.evaluate(() => document.querySelector('.dock a[href^="/auth/sign-in"]').click());
    await at('/auth/sign-in');
    await page.locator('a[href^="/auth/sign-up"]').first().click(); await at('/auth/sign-up');
    await page.locator('a[href^="/auth/sign-in"]').first().click(); await at('/auth/sign-in');
    await signIn(); await at('/stock/AAPL');
    await back(); await at('/search');
    await tab('/'); await at('/');
  }],
  ['8. รีเฟรชในหน้าหุ้น -> ลูกศร = หน้าที่เปิดมา', {}, async (session) => {
    const { page, tab, at, arrow, back } = session;
    await home(session); await tab('/watchlist'); await at('/watchlist');
    await stockLink(page).click(); await at('/stock/AAPL');
    await page.reload(); await page.waitForTimeout(800);
    await arrow(); await at('/watchlist'); await back(); await at('/');
  }],
  ['9. แตะหน้าแรกจากหน้าลึก แล้วกลับ = ออกจากแอพ', {}, async (session) => {
    const { page, tab, back, at } = session;
    await page.goto('about:blank'); await home(session);
    await (await storyOnHome(page, 1)).click(); await page.waitForURL(/\/news\//); await page.waitForTimeout(700);
    await tab('/'); await tab('/'); await at('/');
    await back(); await page.waitForURL('about:blank');
  }],
  ['10. กดรัวๆ: แถวหุ้น 2 ครั้ง ลูกศร 2 ครั้ง = ทีละชั้น', {}, async (session) => {
    const { page, tab, at } = session;
    await home(session); await tab('/watchlist'); await at('/watchlist');
    await stockLink(page).evaluate((row) => { row.click(); row.click(); }); await at('/stock/AAPL');
    await page.locator('button[aria-label="กลับ"]').evaluate((button) => { button.click(); button.click(); });
    await at('/watchlist');
  }],
  ['11. ค้นหา -> หุ้น -> กลับ = คำค้นและแท็บย่อยยังอยู่', {}, async (session) => {
    const { page, tab, at, back } = session;
    await home(session); await tab('/search'); await at('/search');
    await page.route('**/api/market/search**', (route) => route.fulfill({ json: { data: [{ symbol: 'AAPL', name: 'Apple', assetType: 'Stock', exchange: 'NASDAQ', status: 'active' }] } }));
    await page.getByRole('button', { name: 'STOCKS' }).click();
    await page.getByLabel('ค้นหา Symbol หรือชื่อบริษัท').fill('apple');
    await page.getByTestId('search-result-AAPL').click(); await at('/stock/AAPL');
    await back(); await at('/search');
    if (await page.getByLabel('ค้นหา Symbol หรือชื่อบริษัท').inputValue() !== 'apple') throw new Error('query lost');
    if (await page.getByRole('button', { name: 'STOCKS' }).getAttribute('aria-current') !== 'true') throw new Error('sub-tab lost');
  }],
  ['12. พอร์ต -> พอร์ตย่อย -> ประวัติ -> กลับทีละชั้น', {}, async (session) => {
    const { page, tab, at, back } = session;
    await home(session); await tab('/portfolio'); await at('/portfolio');
    await page.getByRole('tab', { name: 'แยกพอร์ต' }).click();
    await page.getByTestId('portfolio-card-list').getByTestId(`portfolio-card-${PORTFOLIO_ID}`).click();
    const drill = page.getByLabel('กลับไปหน้าสินทรัพย์ของฉัน');
    await drill.waitFor(); await page.waitForTimeout(300);
    await page.locator('a[href^="/portfolio/transactions"]').first().click(); await at('/portfolio/transactions');
    await back(); await at('/portfolio'); await drill.waitFor();
    await drill.click(); await page.getByTestId('portfolio-card-list').waitFor();
    await at('/portfolio'); await back(); await at('/');
  }],
  ['13. ออกจากระบบ -> กลับ = ไม่วนไปหน้าโปรไฟล์', {}, async (session) => {
    const { page, at, back, path } = session;
    await home(session); await page.getByLabel('โปรไฟล์').click(); await at('/profile');
    await page.getByRole('button', { name: /ออกจากระบบ/ }).first().click(); await at('/auth/sign-in');
    await back(); await page.waitForTimeout(1500);
    if (path() === '/profile') throw new Error('back on /profile');
    return path();
  }],
  ['14. แอนิเมชัน: เข้าลึกเลื่อน กลับเลื่อน แท็บไม่เลื่อน', {}, async (session) => {
    const { page, tab, at, arrow, back } = session;
    await home(session);
    await page.evaluate(() => {
      window.moves = [];
      const animate = Element.prototype.animate;
      Element.prototype.animate = function record(...input) { if (this.hasAttribute('data-page-content')) window.moves.push('in'); return animate.apply(this, input); };
      const start = document.startViewTransition;
      document.startViewTransition = function record(...input) { window.moves.push('out'); return start.apply(this, input); };
    });
    await tab('/watchlist'); await at('/watchlist'); await back(); await at('/'); await tab('/watchlist'); await at('/watchlist');
    const tabs = await page.evaluate(() => window.moves.splice(0).join());
    await stockLink(page).click(); await at('/stock/AAPL'); await arrow(); await at('/watchlist');
    const deep = await page.evaluate(() => window.moves.splice(0).join());
    if (tabs !== '' || deep !== 'in,out') throw new Error(`tabs [${tabs}] deep [${deep}]`);
    if (await page.evaluate(() => document.documentElement.hasAttribute('data-nav-back'))) throw new Error('transition never ended');
  }],
  ['15. prefers-reduced-motion = ไม่เลื่อนเลย', { reducedMotion: 'reduce' }, async (session) => {
    const { page, tab, at, arrow } = session;
    await home(session); await tab('/watchlist'); await at('/watchlist');
    await page.evaluate(() => {
      window.moves = 0;
      document.startViewTransition = () => { window.moves += 1; throw new Error('must not run'); };
      document.querySelector('[data-page-content]').animate = () => { window.moves += 1; };
    });
    await stockLink(page).click(); await at('/stock/AAPL'); await arrow(); await at('/watchlist');
    if (await page.evaluate(() => window.moves)) throw new Error('something moved');
  }],
  ['16. หุ้น -> บทวิเคราะห์ -> ออปชันเชน -> กลับทีละชั้น รีเฟรชแล้วยังอยู่', {}, async (session) => {
    const { page, tab, at, back } = session;
    await stubOptions(page);
    await home(session); await tab('/watchlist'); await at('/watchlist');
    await stockLink(page).click(); await at('/stock/AAPL');
    await page.getByRole('button', { name: 'บทวิเคราะห์', exact: true }).first().click();
    const opener = page.getByTestId('open-options-chain');
    const chain = page.getByTestId('options-chain-panel');
    // The card is drawn again when its signal answers.
    await opener.waitFor(); await page.waitForTimeout(1500);
    await opener.scrollIntoViewIfNeeded(); await page.waitForTimeout(300);
    const before = await scrollY(page);
    await opener.click(); await chain.waitFor(); await page.waitForTimeout(300);
    if (await scrollY(page) !== 0) throw new Error('options page did not open at its top');
    await back(); await chain.waitFor({ state: 'detached' }); await at('/stock/AAPL');
    const after = await scrollY(page);
    if (Math.abs(after - before) > 40) throw new Error(`scroll ${before} -> ${after}`);
    await opener.click(); await chain.waitFor(); await page.waitForTimeout(300);
    await page.reload(); await chain.waitFor(); await page.waitForTimeout(800);
    await page.getByLabel('กลับไปบทวิเคราะห์').click(); await opener.waitFor(); await at('/stock/AAPL');
    await back(); await at('/watchlist');
    return `scroll ${before} -> ${after}`;
  }],
  ['17. ออปชันเชน -> จำลองกำไร–ขาดทุน -> กลับ = ออปชันเชน', {}, async (session) => {
    const { page, at, open, back } = session;
    await stubOptions(page);
    await open('/stock/AAPL');
    await page.getByRole('button', { name: 'บทวิเคราะห์', exact: true }).first().click();
    await page.getByTestId('open-options-chain').click();
    const chain = page.getByTestId('options-chain-panel');
    await chain.waitFor();
    if (process.env.QA_SHOTS) { await page.waitForTimeout(1500); await page.screenshot({ path: `${process.env.QA_SHOTS}/17-chain.png` }); }
    const row = page.getByTestId('options-strike-row').first();
    if (!await row.waitFor().then(() => true, () => false)) throw new Error('no strikes on screen');
    await row.locator('button').first().click();
    await page.getByRole('button', { name: /ลองจำลองกำไร/ }).click(); await at('/tools/monte-carlo');
    await back(); await at('/stock/AAPL'); await chain.waitFor();
  }],
];

let failed = true;
try {
  for (let attempt = 0; ; attempt += 1) {
    if (await fetch(`${base}/auth/sign-in`).then((response) => response.ok, () => false)) break;
    if (attempt > 60) throw new Error('the app did not start: was it built?');
    await new Promise((resolve) => { setTimeout(resolve, 500); });
  }
  browser = await launch();
  const first = await reader({ signedIn: false });
  await first.open('/auth/sign-in?next=%2Fsettings');
  await first.signIn();
  await first.at('/settings', 'sign in');
  session = await first.context.storageState();
  // The first Home after a start waits for live market data; no walk should time that.
  await first.page.goto(`${base}/`, { waitUntil: 'load', timeout: 90_000 });
  await first.close();
  const only = process.argv[2]?.split(',');
  const queue = WALKS.filter(([name]) => !only || only.includes(name.split('.')[0]));
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (queue.length) await walk(...queue.shift());
  }));
  results.sort((a, b) => parseInt(a[1], 10) - parseInt(b[1], 10));
  for (const [ok, name, detail] of results) console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
  if (hydrationMisses) console.log(`NOTE  ${hydrationMisses} page load(s) hit React hydration error #418`);
  failed = results.some(([ok]) => !ok);
} finally {
  await browser?.close();
  app.kill();
  backend.close();
  backend.closeAllConnections();
}
process.exit(failed ? 1 : 0);
