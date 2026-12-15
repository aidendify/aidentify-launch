// One dashboard and one theme: the owner dashboard (clinic.html) holds Website, AI credits and, for platform staff, the Admin section.
// /app on its own sends people to the dashboard; only Bot Mode (?bot=1) and the Admin tab (?embed=admin) still use it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startServer, ROOT } from './helpers.mjs';

const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const PW = 'Unified-Dash-Test-Pass-2026!';

test('the owner dashboard has the Funnel tab (the website builder, renamed Dec 15 2026), AI credits in Settings and an Admin section for staff', () => {
  const c = read('clinic.html');
  assert.match(c, /const NAV = \[\['dash', 'Dashboard'\], \['website', 'Funnel'\], \['front', 'Front Desk'\], \['crm', 'CRM'\], \['outreach', 'Outreach'\], \['social', 'Social Media'\]/);
  assert.match(c, /\['credits', 'AI credits'\]/);
  assert.match(c, /const ADMIN_TABS = \['Overview', 'Customers', 'Payments', 'AI credits', 'Quote requests', 'Plans & pricing', 'Agents & usage', 'Support', 'Team & roles', 'Settings'\]/);
  assert.match(c, /'\/app\?embed=admin&tab='/);
  assert.match(c, /e\.code !== 'customers_only'/, 'a staff account falls back to the Admin section instead of an error');
  assert.match(c, /sessionStorage\.getItem\('launch_prompt'\)/);
  assert.match(c, /peekPendingPrompt\(\)/, 'the idea typed on the home page reaches the Funnel builder after sign-up');
  assert.match(c, /\/api\/clinic\/chat', \{ message, history: \[\](, welcome: true)? \}/, 'and Chief gets the idea too');
});

test('/app is only the Bot Mode frame and the Admin tab; everything uses theme.css, light by default', () => {
  const ix = read('index.html');
  assert.match(ix, /const embedMode=!botMode&&/);
  assert.match(ix, /if\(!botMode&&!embedMode\)\{location\.replace\('\/start'\+location\.hash\);return\}/);
  assert.match(ix, /<html lang="en" data-theme="light">/);
  for (const f of ['home.html', 'pricing.html', 'clinic.html', 'index.html', 'settings.html', 'setup.html']) assert.match(read(f), /href="\/theme\.css"/, f + ' uses the one global theme');
  const t = read('theme.css');
  assert.match(t, /--ai-primary:\s*#4F46E5/i);
  assert.match(t, /\[data-theme="dark"\]/);
});

test('server: pricing page, theme, staff see the Admin section, branding never errors on localhost', async () => {
  const s = await startServer({ ADMIN_EMAIL: 'boss@example.com', ADMIN_PASSWORD: PW });
  try {
    for (const [p, re] of [['/pricing', /id="tiers"|PRICING|pricing\.js/], ['/theme.css', /--ai-bg/], ['/pricing.js', /const PRICING/]]) {
      const r = await fetch(s.base + p); assert.equal(r.status, 200, p); assert.match(await r.text(), re, p);
    }
    assert.match(await (await fetch(s.base + '/app?embed=admin&tab=Customers')).text(), /const embedMode=/);
    const login = await s.api('/api/auth/login', { email: 'boss@example.com', password: PW });
    assert.equal(login.status, 200);
    const me = await s.api('/api/auth/me', undefined, login.d.token);
    assert.equal(me.d.user.role, 'admin', 'the dashboard asks /api/auth/me first and shows Admin for staff');
    assert.equal((await s.api('/api/clinic', undefined, login.d.token)).d.error, 'customers_only');
    const admin = await s.api('/api/admin/credits', undefined, login.d.token);
    assert.equal(admin.status, 200, 'Admin › AI credits is reachable for the admin');
    const b = await fetch(s.base + '/api/branding', { headers: { host: '127.0.0.1:9' } });
    assert.equal(b.status, 200);
  } finally { await s.stop(); }
});
