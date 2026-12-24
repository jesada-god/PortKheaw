/*
 * After a deploy: is the live site the build we think it is, and do the doors
 * that must stay shut stay shut? Needs no account and sends no personal data.
 *
 *   node scripts/smoke-production.mjs [baseUrl] [expectedSha]
 *
 * Exits non-zero with the failing checks listed, so it can gate a pipeline.
 */
const base = (process.argv[2] ?? 'https://portkheaw.vercel.app').replace(/\/$/, '');
const expectedSha = process.argv[3] ?? null;

const checks = [];
async function check(name, run) {
  try {
    const detail = await run();
    checks.push({ name, ok: true, detail });
  } catch (error) {
    checks.push({ name, ok: false, detail: error instanceof Error ? error.message : String(error) });
  }
}
const get = (path, init = {}) => fetch(`${base}${path}`, { redirect: 'manual', ...init });

await check('version endpoint answers', async () => {
  const response = await get('/api/version');
  if (response.status !== 200) throw new Error(`status ${response.status}`);
  const body = await response.json();
  if (expectedSha && !String(body.commitSha).startsWith(expectedSha)) throw new Error(`serving ${body.commitSha}, expected ${expectedSha}`);
  return body.commitSha;
});
await check('sign-in page renders', async () => {
  const response = await get('/auth/sign-in');
  if (response.status !== 200) throw new Error(`status ${response.status}`);
  return 'ok';
});
await check('portfolio is behind sign-in', async () => {
  const response = await get('/portfolio');
  const location = response.headers.get('location') ?? '';
  if (![302, 303, 307, 308].includes(response.status) || !location.includes('/auth/sign-in')) {
    throw new Error(`status ${response.status} → ${location || 'no redirect'}`);
  }
  return location;
});
await check('ledger export never serves a signed-out visitor', async () => {
  const response = await get('/portfolio/export');
  if (response.status === 200 && (response.headers.get('content-type') ?? '').includes('text/csv')) throw new Error('CSV served without a session');
  return `status ${response.status}`;
});
await check('error reports refuse other origins', async () => {
  const response = await get('/api/client-errors', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
    body: JSON.stringify({ message: 'smoke' }),
  });
  if (response.status !== 403) throw new Error(`status ${response.status}`);
  return 'refused';
});

for (const item of checks) console.log(`${item.ok ? 'PASS' : 'FAIL'}  ${item.name} — ${item.detail}`);
if (checks.some((item) => !item.ok)) process.exit(1);
