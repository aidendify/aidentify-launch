// AIdentify Launch: site generation, host routing, domain checks, and CRM lead capture.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.mjs';
import { attachDomain, dnsRecords, verifyDns } from '../lib/launch/domains.js';
import { draftFromPrompt } from '../lib/launch/generate.js';

const PW = 'Launch-pass-123!';
const PROMPT = 'A neighbourhood cafe in Pune called Bright Bean that serves filter coffee and cardamom buns';

async function owner(s, email = 'owner@brightbean.example') {
  const signed = await s.api('/api/auth/signup', { email, name: 'Asha Rao', password: PW });
  assert.equal(signed.status, 200, JSON.stringify(signed.d));
  return signed.d.token;
}
function auth(token) { return { authorization: 'Bearer ' + token, 'content-type': 'application/json' }; }

test('a prompt becomes a cached site, then an edit keeps a version', async () => {
  const drafted = draftFromPrompt(PROMPT);
  assert.equal(drafted.template, 'cafe');
  assert.equal(drafted.businessName, 'Bright Bean');
  assert.equal(drafted.city, 'Pune');
  const s = await startServer({ RATE_LIMIT: 'off', AI_PROVIDER: 'mock', AI_MOCK: 'on', LAUNCH_WEBSITE_AI_CALLS: '2' });
  try {
    const token = await owner(s);
    const first = await s.api('/api/launch/generate', { prompt: PROMPT }, token);
    assert.equal(first.status, 200, JSON.stringify(first.d));
    assert.equal(first.d.site.content.businessName, 'Bright Bean');
    assert.equal(first.d.site.content.template, 'cafe');
    assert.equal(first.d.ai.used, true);
    assert.equal(first.d.ai.cached, false);
    const again = await s.api('/api/launch/generate', { prompt: PROMPT, template: 'cafe' }, token);
    assert.equal(again.d.ai.cached, true);
    assert.equal(again.d.ai.used, false);
    assert.equal(again.d.ai.calls, first.d.ai.calls);
    const preview = await fetch(s.base + '/api/launch/preview', { headers: auth(token) });
    assert.equal(preview.status, 200);
    assert.match(await preview.text(), /Bright Bean/);
    const edited = await s.api('/api/launch/edit', { text: 'change the headline to Morning light' }, token);
    assert.equal(edited.status, 200, JSON.stringify(edited.d));
    assert.equal(edited.d.site.content.headline, 'Morning light');
    assert.ok(edited.d.site.versions.length >= 1);
    const gallery = await s.api('/api/launch/edit', { text: 'add a gallery' }, token);
    assert.ok(gallery.d.site.content.gallery.length >= 1);
    const third = await s.api('/api/launch/generate', { prompt: 'A dental clinic in Kochi called Harbour Smile for gentle check-ups' }, token);
    assert.equal(third.d.ai.used, true);
    const capped = await s.api('/api/launch/generate', { prompt: 'A design studio in Mumbai called Paper Kite for brand work and portraits' }, token);
    assert.equal(capped.d.ai.capped, true);
    assert.equal(capped.d.ai.used, false);
    assert.equal(capped.d.site.content.businessName, 'Paper Kite');
  } finally { await s.stop(); }
});

test('publishing waits for approval, then the subdomain and /s/slug serve the site', async () => {
  const s = await startServer({ RATE_LIMIT: 'off', AI_PROVIDER: 'mock', AI_MOCK: 'on', PLATFORM_DOMAIN: 'localhost' });
  try {
    const token = await owner(s, 'host@brightbean.example');
    const made = await s.api('/api/launch/generate', { prompt: PROMPT }, token);
    const slug = made.d.site.slug;
    const host = slug + '.localhost';
    const early = await fetch(s.base + '/', { headers: { 'x-forwarded-host': host } });
    assert.equal(early.status, 404);
    const queued = await s.api('/api/launch/publish', {}, token);
    assert.equal(queued.status, 200, JSON.stringify(queued.d));
    assert.ok(queued.d.approvalId);
    const still = await fetch(s.base + '/', { headers: { 'x-forwarded-host': host } });
    assert.equal(still.status, 404, 'nothing is public before approval');
    const approved = await s.api('/api/agents/approval', { id: queued.d.approvalId, decision: 'approve' }, token);
    assert.equal(approved.status, 200, JSON.stringify(approved.d));
    assert.equal(approved.d.approval.status, 'done');
    const live = await fetch(s.base + '/', { headers: { 'x-forwarded-host': host } });
    assert.equal(live.status, 200);
    const html = await live.text();
    assert.match(html, /Bright Bean/);
    assert.match(html, /id="lead"/);
    const path = await fetch(s.base + '/s/' + slug);
    assert.match(await path.text(), /Bright Bean/);
    const home = await fetch(s.base + '/');
    assert.match(await home.text(), /Describe your business/);
    const other = await fetch(s.base + '/', { headers: { 'x-forwarded-host': 'missing.localhost' } });
    assert.equal(other.status, 404);
  } finally { await s.stop(); }
});

test('domain records, DNS verification, and provider adapters', async () => {
  const guide = dnsRecords('brightcafe.test');
  assert.equal(guide.records[0].type, 'CNAME');
  assert.equal(guide.records[0].host, 'www');
  assert.ok(guide.records.some((r) => r.type === 'A' && r.host === '@'));
  assert.ok(guide.records.some((r) => r.type === 'ALIAS'));
  assert.equal(dnsRecords('shop.brightcafe.test').records.length, 1);
  await assert.rejects(() => Promise.resolve().then(() => dnsRecords('not a domain')), /hostname/);
  const fixture = JSON.stringify({
    'www.brightcafe.test': { cname: ['sites.localhost'] },
    'brightcafe.test': { a: ['76.76.21.21'] },
    'www.other.test': { cname: ['example.net'] },
  });
  const s = await startServer({
    RATE_LIMIT: 'off', AI_PROVIDER: 'mock', AI_MOCK: 'on', PLATFORM_DOMAIN: 'localhost',
    PLATFORM_CNAME_TARGET: 'sites.localhost', LAUNCH_DNS_FIXTURE: fixture, NODE_ENV: 'test',
  });
  try {
    const token = await owner(s, 'dns@brightbean.example');
    await s.api('/api/launch/generate', { prompt: PROMPT }, token);
    const pub = await s.api('/api/launch/publish', {}, token);
    await s.api('/api/agents/approval', { id: pub.d.approvalId, decision: 'approve' }, token);
    const bad = await s.api('/api/launch/domain', { domain: 'other.test' }, token);
    assert.equal(bad.status, 200);
    await s.api('/api/agents/approval', { id: bad.d.approvalId, decision: 'approve' }, token);
    const miss = await s.api('/api/launch/domain/verify', {}, token);
    assert.equal(miss.d.verified, false);
    const good = await s.api('/api/launch/domain', { domain: 'brightcafe.test' }, token);
    assert.equal(good.d.records.find((r) => r.type === 'CNAME').value, 'sites.localhost');
    const before = await fetch(s.base + '/', { headers: { 'x-forwarded-host': 'brightcafe.test' } });
    assert.match(await before.text(), /Describe your business/, 'custom domain stays on the app until DNS verifies');
    await s.api('/api/agents/approval', { id: good.d.approvalId, decision: 'approve' }, token);
    const hit = await s.api('/api/launch/domain/verify', {}, token);
    assert.equal(hit.d.verified, true, JSON.stringify(hit.d));
    const site = await fetch(s.base + '/', { headers: { 'x-forwarded-host': 'www.brightcafe.test' } });
    assert.match(await site.text(), /Bright Bean/);
  } finally { await s.stop(); }
  const calls = [];
  const unconfigured = await attachDomain('brightcafe.test', { env: {}, fetchImpl: async () => { throw new Error('should not call'); } });
  assert.equal(unconfigured.provider, 'manual');
  const vercel = await attachDomain('brightcafe.test', {
    env: { DOMAIN_PROVIDER: 'vercel', VERCEL_TOKEN: 'test-token', VERCEL_PROJECT_ID: 'prj_1', VERCEL_API_BASE: 'https://vercel.example' },
    fetchImpl: async (url, opts) => { calls.push({ url, opts }); return { ok: true, status: 200, json: async () => ({ name: 'brightcafe.test', verified: false }) }; },
  });
  assert.equal(vercel.status, 'attached');
  assert.match(calls[0].url, /\/v10\/projects\/prj_1\/domains$/);
  assert.equal(calls[0].opts.headers.Authorization, 'Bearer test-token');
  assert.equal(JSON.parse(calls[0].opts.body).name, 'brightcafe.test');
  const cf = await attachDomain('brightcafe.test', { env: { DOMAIN_PROVIDER: 'cloudflare', CLOUDFLARE_API_TOKEN: 'tok', CLOUDFLARE_ZONE_ID: 'zone' }, fetchImpl: async () => { throw new Error('stub'); } });
  assert.equal(cf.status, 'stub');
  assert.equal(cf.configured, true);
  const prev = process.env.LAUNCH_DNS_FIXTURE;
  process.env.LAUNCH_DNS_FIXTURE = fixture;
  process.env.PLATFORM_DOMAIN = 'localhost';
  process.env.PLATFORM_CNAME_TARGET = 'sites.localhost';
  const checked = await verifyDns('brightcafe.test');
  assert.equal(checked.verified, true);
  if (prev == null) delete process.env.LAUNCH_DNS_FIXTURE; else process.env.LAUNCH_DNS_FIXTURE = prev;
});

test('a published form stores the lead and creates a CRM business', async () => {
  const s = await startServer({ RATE_LIMIT: 'off', AI_PROVIDER: 'mock', AI_MOCK: 'on', CRM_DATABASE_URL: 'pglite:memory', CRM_DB_SCHEMA: 'launchlead' });
  try {
    const token = await owner(s, 'leads@brightbean.example');
    const made = await s.api('/api/launch/generate', { prompt: PROMPT }, token);
    const slug = made.d.site.slug;
    const pub = await s.api('/api/launch/publish', {}, token);
    await s.api('/api/agents/approval', { id: pub.d.approvalId, decision: 'approve' }, token);
    const page = await fetch(s.base + '/s/' + slug);
    const html = await page.text();
    const sig = html.match(/b\.sig="([a-f0-9]+)"/)[1];
    const spam = await fetch(s.base + '/api/launch/public/lead', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Bot', email: 'bot@example.com', website_url: 'http://spam.example', slug, sig }) });
    assert.equal(spam.status, 400);
    const sent = await fetch(s.base + '/api/launch/public/lead', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-host': slug + '.localhost' }, body: JSON.stringify({ name: 'Meera Nair', email: 'meera@example.com', phone: '9848012345', message: 'Table for two on Friday' }) });
    const body = await sent.json();
    assert.equal(sent.status, 200, JSON.stringify(body));
    assert.equal(body.crm, true);
    const dash = await s.api('/api/launch', undefined, token);
    assert.equal(dash.d.leads[0].name, 'Meera Nair');
    assert.equal(dash.d.leads[0].crm.business_id > 0, true);
    assert.equal(dash.d.plan, 'website');
    assert.equal(dash.d.unlocked, true);
    assert.equal(dash.d.team.every((t) => t.locked), false, 'AI Team is open unless AI_TEAM_UNLOCKED is false');
    const crm = await fetch(s.base + '/api/crm/v1/businesses?q=Meera', { headers: auth(token) });
    const rows = await crm.json();
    assert.equal(crm.status, 200, JSON.stringify(rows));
    assert.ok(rows.items.some((b) => /Meera/.test(b.name)));
    const up = await s.api('/api/launch/upgrade', {}, token);
    assert.equal(up.d.plan, 'team');
    assert.equal(up.d.payment.mode, 'test');
    assert.equal(up.d.payment.charged, false);
    assert.equal(up.d.team.every((t) => t.locked), false);
    const pages = await Promise.all(['/projects', '/account', '/team', '/studio'].map((p) => fetch(s.base + p)));
    for (const r of pages) assert.equal(r.status, 200);
    const teamHtml = await (await fetch(s.base + '/team')).text();
    assert.match(teamHtml, /AI Team/);
    assert.match(teamHtml, /Bot Mode/);
    assert.match(await (await fetch(s.base + '/account')).text(), /Plan and usage/);
    assert.match(await (await fetch(s.base + '/projects')).text(), /Projects/);
  } finally { await s.stop(); }
});

test('the AI Team lock returns only when AI_TEAM_UNLOCKED is false', async () => {
  const s = await startServer({ RATE_LIMIT: 'off', AI_PROVIDER: 'mock', AI_MOCK: 'on', AI_TEAM_UNLOCKED: 'false' });
  try {
    const token = await owner(s, 'locked@brightbean.example');
    const dash = await s.api('/api/launch', undefined, token);
    assert.equal(dash.d.unlocked, false);
    assert.equal(dash.d.team.every((t) => t.locked), true);
    const up = await s.api('/api/launch/upgrade', {}, token);
    assert.equal(up.d.plan, 'team');
    assert.equal(up.d.team.every((t) => t.locked), false);
  } finally { await s.stop(); }
});
