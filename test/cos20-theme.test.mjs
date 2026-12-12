// COS-20 (v2.21.0): the dashboard theme is a CSS token layer loaded last, nothing the JS depends on moved,
// the approval card keeps every control, text colours pass WCAG AA, and every owner page renders without console errors.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const read = (f) => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const CHROME = ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) => fs.existsSync(p));
let pw = null; try { pw = await import('playwright'); } catch { /* not installed */ }

test('theme file is shipped, served and loaded last by the owner app and Bot Mode', async () => {
  const css = read('dashboard-theme.css');
  assert.match(css, /--d-primary: #4f46e5/); assert.match(css, /Plus\+Jakarta\+Sans/); assert.match(css, /:root\[data-theme="dark"\]/);
  const h = read('clinic.html');
  assert.ok(h.indexOf('<link rel="stylesheet" href="/dashboard-theme.css">') > h.lastIndexOf('</style>', h.indexOf('</head>')), 'linked after the inline styles');
  assert.match(read('index.html'), /<link rel="stylesheet" href="\/dashboard-theme.css">/);
  assert.match(read('scripts/vercel-build.mjs'), /'dashboard-theme\.css'/);
  const { startServer } = await import('./helpers.mjs');
  const s = await startServer({ RATE_LIMIT: 'off', AI_PROVIDER: 'mock', AI_MOCK: 'on', SAMPLE_DATA: 'off' });
  try { const r = await fetch(s.base + '/dashboard-theme.css'); assert.equal(r.status, 200); assert.match(r.headers.get('content-type'), /text\/css/); } finally { await s.stop(); }
});

test('approval card keeps every control and selector (Edit, Save edit, Approve, Reject, placeholder warning)', () => {
  const h = read('clinic.html'); const card = h.slice(h.indexOf('function draftCard(d)'), h.indexOf('// ---- festival calendar'));
  for (const s of ['data-act="${d.ext ? \'edit-appr\' : \'edit-draft\'}" class="draft-edit"', 'name="id"', 'name="body" class="grow"', 'aria-label="Edit before approving"', '>Save edit</button>', 'data-decision="approve">Approve</button>', 'data-decision="reject">Reject</button>', 'class="btn-danger"', '${phWarn(d)}', '${phOf(d) ?', 'data-act="appr-edit">Edit</button>', 'Send it yourself', '${destLine(d)}', 'd.waStatus', 'd.result'])
    assert.ok(card.includes(s.replace('${phWarn(d)}', 'phWarn(d)')), 'missing ' + s);
  assert.match(h, /textarea\.grow \{ display:block; width:100%/);
  assert.match(h, /if \(name === 'appr-edit'\)/);
  const ix = read('index.html');
  assert.match(ix, /class="wp-msg" aria-label="Message you are approving"/);
  assert.match(ix, /data-d="approve">Approve<\/button>/); assert.match(ix, /data-d="decline">Deny<\/button>/);
});

test('token text colours pass WCAG AA on their surfaces', () => {
  const lum = (hex) => { const c = hex.match(/\w\w/g).map((x) => parseInt(x, 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
  const css = read('dashboard-theme.css'); const tok = (n) => css.match(new RegExp('--d-' + n + ': (#[0-9a-f]{6})'))[1];
  for (const [fg, bg] of [['ink', 'surface'], ['ink-2', 'surface'], ['ink-3', 'surface'], ['ink-3', 'bg'], ['ink-3', 'surface-2'], ['primary-text', 'surface'], ['primary-text', 'primary-soft'], ['success', 'success-soft'], ['warn', 'warn-soft'], ['danger', 'danger-soft'], ['danger', 'surface'], ['ink', 'sunken']])
    assert.ok(ratio(tok(fg), tok(bg)) >= 4.5, `${fg} on ${bg} is ${ratio(tok(fg), tok(bg)).toFixed(2)}:1`);
  assert.ok(ratio('#ffffff', tok('primary')) >= 4.5, 'white on primary');
});

test('smoke: every owner page, a modal, the Chief panel and Bot Mode render without console errors (desktop + phone)', { skip: !CHROME || !pw ? 'no Chrome or Playwright' : false, timeout: 240000 }, async () => {
  const { startServer } = await import('./helpers.mjs');
  const s = await startServer({ RATE_LIMIT: 'off', AI_PROVIDER: 'mock', AI_MOCK: 'on', SAMPLE_DATA: 'off' });
  const browser = await pw.chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] });
  try {
    const email = 'cos20@example.com', password = 'Passw0rd!long';
    const tok = (await s.api('/api/auth/signup', { email, name: 'Owner', password })).d.token;
    await s.api('/api/clinic/profile', { biz: 'Sun Realty', role: 'realestate', city: 'Hyderabad', services: '3BHK flats, Villa plots' }, tok);
    await s.api('/api/clinic/role', { role: 'realestate' }, tok);
    await s.api('/api/clinic/enquiries', { name: 'Ravi Kumar', phone: '9876543210', channel: 'Referral', message: '3BHK in Kokapet' }, tok);
    await s.api('/api/clinic/summary/weekly', {}, tok);
    for (const vp of [{ width: 1440, height: 900 }, { width: 390, height: 844, isMobile: true }]) {
      const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, isMobile: !!vp.isMobile, hasTouch: !!vp.isMobile });
      const p = await ctx.newPage(); const errs = []; let cur = 'login';
      const note = (m) => { if (/favicon|fonts\.(googleapis|gstatic)|net::ERR_|status of 40[134]/.test(m)) return; errs.push(cur + ': ' + m.slice(0, 200)); };
      p.on('console', (m) => { if (m.type() === 'error') note(m.text()); }); p.on('pageerror', (e) => note('pageerror: ' + e.message));
      await p.goto(s.base + '/start');
      await p.click('[data-act="mode"][data-mode="signin"]').catch(() => {});
      await p.fill('input[name="email"]', email); await p.fill('#auth-password', password); await p.click('button[type="submit"]');
      await p.waitForSelector('[data-act="go"][data-screen="dash"]', { state: 'attached', timeout: 30000 });
      assert.match(await p.evaluate(() => getComputedStyle(document.body).fontFamily), /Inter/); // the signed-in app now uses the landing page's fonts (app-theme.css: Inter body, Geist headings)
      for (const scr of ['dash', 'website', 'front', 'crm', 'social', 'billing', 'approvals', 'skills', 'guide', 'settings']) {
        cur = scr; await p.evaluate((x) => document.querySelector(`[data-act="go"][data-screen="${x}"]`).click(), scr); await p.waitForTimeout(700);
        assert.ok(await p.$('h1'), scr + ' has a heading');
      }
      cur = 'approvals-card'; await p.evaluate(() => document.querySelector('[data-act="go"][data-screen="approvals"]').click()); await p.waitForSelector('.appr textarea.grow');
      await p.evaluate(() => document.querySelector('[data-act="appr-edit"]').click()); assert.equal(await p.evaluate(() => document.activeElement && document.activeElement.name), 'body');
      assert.ok(await p.$('.appr [data-decision="approve"].btn')); assert.ok(await p.$('.appr [data-decision="reject"].btn-danger'));
      const box = await p.evaluate(() => { const t = document.querySelector('.appr textarea.grow'); return { sh: t.scrollHeight, ch: t.clientHeight }; });
      assert.ok(box.sh <= box.ch + 2, 'the whole message shows without an inner scroll: ' + JSON.stringify(box));
      cur = 'modal'; await p.evaluate(() => document.querySelector('[data-act="go"][data-screen="front"]').click()); await p.waitForTimeout(400);
      await p.evaluate(() => { const el = document.querySelector('[data-act="modal"][data-kind="enquiry"]'); if (el) el.click(); }); await p.waitForTimeout(400);
      await p.evaluate(() => { const c = document.querySelector('[data-act="modal-close"]'); if (c) c.click(); });
      cur = 'chief-panel'; await p.evaluate(() => { const el = document.querySelector('[data-act="chief-mini"]'); if (el) el.click(); }); await p.waitForTimeout(2500);
      cur = 'botmode'; await p.evaluate(() => { const el = document.querySelector('[data-act="bot-mode"]'); if (el) el.click(); }); await p.waitForTimeout(2500);
      assert.deepEqual(errs, [], 'console errors at ' + vp.width + 'px');
      await ctx.close();
    }
  } finally { await browser.close(); await s.stop(); }
});
