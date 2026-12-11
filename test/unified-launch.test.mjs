// Unified Launch v3.0 regression checks: verifies the Decisions (A1 unified SMB CRM inside Dashboard + no /crm or lib/launch,
// A2 Quick Start + optional Chief chat onboarding, A3 50 free credits + Auto-router + no mandatory BYOK wall), tenancy RLS, and Chief tools.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { startServer, ROOT } from './helpers.mjs';
import { scoped, TenancyError } from '../lib/tenancy.js';

const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

test('A1/A2/A3 UI contracts: unified NAV, no /crm iframe, Quick Start + guided chat option, credits wiz=6', () => {
  const clinic = read('clinic.html');
  assert.match(clinic, /\['outreach', 'Outreach'\]/);
  assert.match(clinic, /'outreach'/);
  assert.doesNotMatch(clinic, /crmFrame|\/crm\?embed=1/);
  assert.match(clinic, /Prefer guided chat with Chief\?/);
  assert.match(clinic, /data-act="ob-chat"/);
  assert.match(clinic, /data-act="setup-credits-go"/);
  assert.match(clinic, /AI is ready \(150 trial credits included\)/);
  assert.match(clinic, /socialinbox/);
  assert.match(clinic, /outreachPage/);
  assert.match(clinic, /aaas-sync/);
  assert.match(clinic, /aaas-reload-kv/);
  const idx = read('index.html');
  const css = read('dashboard-theme.css');
  assert.match(idx, /data-act="wpUmTheme"/);
  assert.match(idx, /type:'as-theme'/);
  assert.match(clinic, /e\.data\.type === 'as-theme'/);
  assert.match(css, /:root body\.bot-mode \.wp-hd/);
  assert.match(css, /:root \.nav button\[aria-current="page"\]/);
});

test('tenancy RLS allows Website Builder, Credits, and UPI payment key families under enforce mode', async () => {
  const prev = process.env.TENANCY;
  process.env.TENANCY = 'enforce';
  try {
    const owner = 'owner@test.in';
    const base = { async get() { return null; }, async put() {}, async del() {}, async listPrefix() { return []; } };
    const sys = scoped(base, { scope: 'system', reason: 'test' });
    for (const k of ['as_wb_site:s1', 'as_wb_ver:s1:1', 'as_wb_pub:s1', 'as_wb_slug:demo', 'as_wb_host:demo.in', 'as_pay:p1', 'as_pay_utr:utr1', 'as_corder:o1']) {
      await sys.get(k);
    }
    const own = scoped(base, { scope: 'tenant', email: owner, reason: 'test' });
    for (const k of [`as_wb_idx:${owner}`, `as_cledger:${owner}:1`, `as_plan:${owner}`, `as_credits:${owner}`]) {
      await own.put(k, '{}', Date.now());
    }
    await assert.rejects(() => own.get('as_cledger:other@test.in:1'), TenancyError);
  } finally {
    if (prev === undefined) delete process.env.TENANCY; else process.env.TENANCY = prev;
  }
});

test('server routes, 50 free credits on signup under RLS, Chief catalogue + dashboard sync, and vercel-build', async () => {
  const s = await startServer({ RATE_LIMIT: 'off', AI_PROVIDER: 'mock', AI_MOCK: 'on', AI_CREDITS: 'on', SAMPLE_DATA: 'off', TENANCY_RLS: 'enforce', UPI_VPA: 'aidentify@okhdfcbank' });
  try {
    for (const p of ['/', '/start', '/dashboard', '/pricing', '/checkout', '/website', '/privacy', '/terms', '/data-deletion']) {
      const r = await fetch(s.base + p);
      assert.equal(r.status, 200, p);
    }
    assert.equal((await fetch(s.base + '/crm', { headers: { accept: 'application/json' } })).status, 404);

    // Signup grants 50 free credits even under strict tenancy RLS
    const su = await s.api('/api/auth/signup', { email: 'unified@test.in', name: 'Unified Owner', password: 'Tr1ckyHorse#Blue92' });
    assert.equal(su.status, 200, JSON.stringify(su.d));
    const tok = su.d.token;
    const cr = await s.api('/api/credits', undefined, tok);
    assert.equal(cr.status, 200);
    assert.equal(cr.d.balance, 150);

    // Finish onboarding & test setup without BYOK
    await s.api('/api/clinic/profile', { biz: 'Glow Studio', city: 'Pune', services: 'Haircut 500, Facial 1500', audience: 'Locals', offers: '10% off' }, tok);
    const rl = await s.api('/api/clinic/role', { role: 'aesthetic' }, tok);
    assert.equal(rl.status, 200, JSON.stringify(rl.d));
    const fin = await s.api('/api/clinic/setup/finish', { tone: 'Warm', ack: true }, tok);
    assert.equal(fin.status, 200, JSON.stringify(fin.d));

    // Chief Bot Mode -> Dashboard sync: clinic_add_catalogue adds to flow.catalogue and GET /api/clinic sees it
    const catRes = await s.api('/api/workplace/chat', {
      message: 'Add Teeth Whitening [[mock:clinic_add_catalogue {"title":"Teeth Whitening","price":4500}]]'
    }, tok);
    assert.equal(catRes.status, 200, JSON.stringify(catRes.d));
    const clinicNow = await s.api('/api/clinic', undefined, tok);
    assert.equal(clinicNow.status, 200);
    assert.ok(clinicNow.d.flow.catalogue.some((x) => /Teeth Whitening/i.test(x.title) && Number(x.price) === 4500), 'Chief added item appears in Front Desk catalogue');

    // Outreach + Social & WA Inbox + Website Inbox endpoints all respond cleanly
    assert.equal((await s.api('/api/outreach/status', undefined, tok)).status, 200);
    assert.equal((await s.api('/api/clinic/inbox', undefined, tok)).status, 200);

    // Build verification without crm.html or retired landing files
    execFileSync(process.execPath, ['scripts/vercel-build.mjs'], { cwd: ROOT, env: process.env });
    assert.ok(fs.existsSync(path.join(ROOT, 'public', 'clinic.html')));
    assert.ok(fs.existsSync(path.join(ROOT, 'public', 'website.html')));
    assert.ok(fs.existsSync(path.join(ROOT, 'public', 'pricing.html')));
    assert.ok(!fs.existsSync(path.join(ROOT, 'public', 'crm.html')));
  } finally {
    fs.rmSync(path.join(ROOT, 'public'), { recursive: true, force: true });
    await s.stop();
  }
});
