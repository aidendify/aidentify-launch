// Browser check of the Google apps card (CMP-1). Not part of `npm test`: needs Playwright and an installed Edge (channel: msedge).
//   node test/e2e/composio-google.browser.mjs
// Real server + a fake Composio API (server key mode). The page's `user.google` is set in the browser to stand in for a Google sign-in
// (the real Google consent and Composio round trip are not exercised). Exit code 1 on any FAIL.
import { pathToFileURL, fileURLToPath } from 'node:url';
import path from 'node:path';
import http from 'node:http';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const U = (p) => pathToFileURL(path.join(ROOT, p)).href;
const { startServer } = await import(U('test/helpers.mjs'));
const { chromium } = await import(U('node_modules/playwright/index.mjs'));

const links = []; let n = 0;
const fake = http.createServer(async (req, res) => {
  let body = ''; for await (const c of req) body += c; const b = body ? JSON.parse(body) : {};
  const p = new URL(req.url, 'http://x').pathname.replace(/^\/api\/v3\.1/, '');
  const send = (j) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(j)); };
  if (p === '/auth_configs' && req.method === 'POST') return send({ auth_config: { id: 'ac_' + b.toolkit.slug } });
  if (p === '/connected_accounts/link') { const id = 'ca_' + (++n); links.push(b); return send({ redirect_url: 'https://connect.example/' + id, connected_account_id: id }); }
  res.writeHead(404, { 'content-type': 'application/json' }); res.end('{}');
});
await new Promise((r) => fake.listen(0, '127.0.0.1', r));
const srv = await startServer({ RATE_LIMIT: 'off', COMPOSIO_API_KEY: 'k', COMPOSIO_BASE_URL: 'http://127.0.0.1:' + fake.address().port + '/api/v3.1', APP_URL: 'https://aaas.example' });
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const errors = []; let browser;
try {
  const token = (await srv.api('/api/auth/signup', { email: 'gg@mybiz.test', name: 'Gee', password: 'Correct-Horse-42!' })).d.token;
  await fetch(srv.base + '/api/kv', { method: 'PUT', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token }, body: JSON.stringify({ k: 'as_data:gg@mybiz.test', v: JSON.stringify({ agents: [], feed: [], tasks: [], nid: 4, wp: { convs: [], cur: null, profile: { business: 'Acme' } } }) }) });
  browser = await chromium.launch({ channel: 'msedge' });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await ctx.route('https://connect.example/**', (r) => r.fulfill({ contentType: 'text/html', body: '<p>fake consent page</p>' }));
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message + (process.env.DEBUG_STACK ? ' | ' + String(e.stack).split('\n').slice(0, 4).join(' | ') : '')));
  page.on('response', async (r) => { if (process.env.DEBUG_STACK && r.url().includes('/api/connectors/start')) console.log('START', r.status(), await r.text().catch(() => '')); });
  await page.addInitScript((a) => { localStorage.setItem('as_tok', a.t); localStorage.setItem('as_session', a.e); }, { t: token, e: 'gg@mybiz.test' });
  const load = async () => { await page.goto(srv.base + '/app'); await page.waitForFunction(() => typeof user !== 'undefined' && user && typeof wpGoogleCard === 'function'); await page.waitForFunction(() => wpCnSrv); await page.evaluate(() => go('My Workplace')); await page.waitForSelector('#wpGoogleStrip', { state: 'attached' }); };
  await load();
  const text = () => page.textContent('#wpGoogleStrip');

  ok((await text()).trim() === '', 'an email (non-Google) user sees no card');
  await page.evaluate(() => { user.google = 'google-sub-123'; wpGoogleRepaint(); });
  ok(/Connect your Google apps/.test(await text()) && /Connect Gmail/.test(await text()) && /Connect Calendar/.test(await text()) && /Connect Drive/.test(await text()), 'a Google user sees the card with Gmail, Calendar and Drive');
  await page.screenshot({ path: process.env.TMPDIR ? process.env.TMPDIR + '/cmp-card.png' : 'cmp-card.png' });

  // one click: a pop-up opens on the Composio link for this user
  const popup = ctx.waitForEvent('page');
  await page.click('[data-act="wpGoogleGo"][data-k="gmail"]');
  const pu = await popup; await pu.waitForLoadState().catch(() => {}); await pu.waitForURL(/connect\.example\/ca_1/, { timeout: 15000 }).catch(() => {});
  ok(/connect\.example\/ca_1/.test(pu.url()), 'clicking Connect Gmail opens the Composio link in a pop-up: ' + pu.url());
  ok(links.length === 1 && /^as_[0-9a-f]{32}$/.test(links[0].user_id), 'Composio was asked for this user only, with a hashed id: ' + links[0]?.user_id);
  await pu.close();

  // progress: once Gmail is connected its button turns into a check and the others stay
  await page.evaluate(() => { wpCnSrv.on.set('gmail', { id: 'gmail', at: Date.now() }); wpGoogleRepaint(); });
  const t2 = await text();
  ok(/Gmail connected/.test(t2) && /Connect Calendar/.test(t2) && !/Connect Gmail/.test(t2), 'after Gmail connects the card shows it done and keeps Calendar and Drive');
  await page.evaluate(() => { wpCnSrv.on.set('gcal', { id: 'gcal' }); wpCnSrv.on.set('gdrive', { id: 'gdrive' }); wpGoogleRepaint(); });
  ok((await text()).trim() === '', 'the card disappears when all three are connected');
  await page.evaluate(() => { wpCnSrv.on.clear(); wpGoogleRepaint(); localStorage.removeItem(wpGKey()); wpGoogleRepaint(); });

  // key mode off: no card
  await page.evaluate(() => { wpCnSrv.composio = false; wpGoogleRepaint(); });
  ok((await text()).trim() === '', 'no card when the server has no Composio key');
  await page.evaluate(() => { wpCnSrv.composio = true; wpGoogleRepaint(); });

  // Not now is remembered across a reload
  await page.click('[data-act="wpGoogleNo"]');
  ok((await text()).trim() === '', 'Not now hides the card');
  await load(); await page.evaluate(() => { user.google = 'google-sub-123'; wpGoogleRepaint(); });
  ok((await text()).trim() === '', 'and it stays hidden after a reload');
} catch (e) { console.log('ERROR', e.message); process.exitCode = 1; }
finally {
  console.log('PAGE ERRORS:', errors.length ? errors.join('\n') : 'none');
  if (browser) await browser.close();
  await srv.stop(); fake.close();
}
