// SITE-1.0 (through the real server): Chief builds a page, the owner sees it and approves, the app publishes it.
// A fake Vercel API stands in for the real one (VERCEL_API_BASE), the same way test/chief-opendot.test.mjs fakes Composio.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { startServer } from './helpers.mjs';

const PW = 'Clinic-pass-123!';
const BASE_ENV = { RATE_LIMIT: 'off', AI_PROVIDER: 'mock', AI_MOCK: 'on', CLINIC_DEMO_PLATFORM_KEY: '1' };
const CONTENT = {
  headline: 'Gentle dental care for the whole family', tagline: 'Check-ups, cleaning and braces',
  about: 'A neighbourhood clinic that explains every step.',
  services: [{ name: 'Check-up', text: 'A full oral exam.' }, { name: 'Braces' }],
  highlights: [{ title: 'Friendly team', text: 'We explain each step.' }],
  faq: [{ q: 'Do I need to book?', a: 'Yes, message us and we will confirm a slot.' }],
  cta: 'Book a visit', theme: 'fresh', contact_channel: 'whatsapp',
};

function fakeVercel() {
  const calls = [];
  const srv = http.createServer(async (req, res) => {
    let body = ''; for await (const c of req) body += c;
    calls.push({ method: req.method, url: req.url, auth: req.headers.authorization, body: body ? JSON.parse(body) : null });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ id: 'dpl_' + calls.length, url: 'raw-' + calls.length + '.vercel.app', readyState: 'READY', alias: ['smile-site.vercel.app'] }));
  });
  return { srv, calls };
}

const ADMIN = 'sites-admin@example.com';
// plan: the owner's plan after signup ('standard' by default, so publishing works; null keeps the free trial)
async function boot(extra = {}, { plan = 'standard' } = {}) {
  const mediaDir = fs.mkdtempSync(path.join(os.tmpdir(), 'site-media-')); // pictures made during a test go here, never into the real data/ folder
  const v = fakeVercel(); await new Promise((r) => v.srv.listen(0, '127.0.0.1', r));
  const s = await startServer({ ...BASE_ENV, VERCEL_API_BASE: 'http://127.0.0.1:' + v.srv.address().port, VERCEL_TOKEN: 'test-token', DATA_DIR: mediaDir, ADMIN_EMAIL: ADMIN, ADMIN_PASSWORD: PW, ...extra });
  const email = 'owner@example.com';
  const tok = (await s.api('/api/auth/signup', { email, name: 'Dr Rao', password: PW })).d.token;
  const prof = await s.api('/api/clinic/profile', { biz: 'Smile Dental', city: 'Hyderabad', services: 'Check-up, Braces', prices: '₹500', audience: 'Families', offer: 'Free first visit', phone: '9876543210', contactEmail: 'hello@smile.example', address: 'Plot 12, Madhapur' }, tok);
  assert.equal(prof.status, 200, JSON.stringify(prof.d));
  assert.equal((await s.api('/api/clinic/role', { role: 'dental' }, tok)).status, 200);
  if (plan) { // publishing is a paid feature: give the owner a paid plan through the staff grant
    const admin = (await s.api('/api/auth/login', { email: ADMIN, password: PW })).d.token;
    assert.equal((await s.api('/api/credits/grant', { email, plan }, admin)).status, 200, 'paid plan granted');
  }
  const chat = (message, body = {}) => s.api('/api/workplace/chat', { message, ...body }, tok);
  const build = (patch = {}, say = 'make a web page for my business') => chat(`${say} [[mock:build_site ${JSON.stringify({ ...CONTENT, ...patch })}]]`);
  const pending = async () => (await s.api('/api/agents/approvals?status=pending', undefined, tok)).d.items.filter((a) => a.kind === 'site_deploy');
  const decide = (id, decision) => s.api('/api/agents/approval', { id, decision }, tok);
  const kvOf = () => JSON.parse(fs.readFileSync(path.join(s.dir, 'data', 'kv.json'), 'utf8'));
  const kv = kvOf;
  const rows = () => { const r = Object.values(kvOf()).find((x) => x && x.k === 'as_appr:' + email); return r ? JSON.parse(r.v).filter((x) => x.kind === 'site_deploy') : []; }; // the stored site approvals, parsed
  const made = () => { try { return fs.readdirSync(path.join(mediaDir, 'media')).filter((x) => x.endsWith('.png')).length; } catch { return 0; } }; // pictures generated so far
  const stop = async () => { await s.stop(); await new Promise((r) => v.srv.close(r)); fs.rmSync(mediaDir, { recursive: true, force: true }); };
  return { s, v, tok, email, chat, build, pending, decide, kv, rows, made, stop };
}

test('build_site shows a preview card, calls Vercel zero times, and nothing is published yet', async () => {
  const t = await boot();
  try {
    const r = await t.build();
    assert.equal(r.status, 200, JSON.stringify(r.d));
    const a = (r.d.approvals || []).find((x) => x.kind === 'site_deploy');
    assert.ok(a, 'a site_deploy approval card: ' + JSON.stringify(r.d).slice(0, 400));
    assert.equal(a.status, 'pending');
    assert.match(a.preview, /^<!doctype html>/i);
    assert.match(a.preview, /Gentle dental care for the whole family/);
    assert.match(a.preview, /Smile Dental/);
    assert.match(a.preview, /href="https:\/\/wa\.me\/919876543210\?text=/);
    assert.doesNotMatch(a.preview, /<script/i);
    assert.match(a.hash, /^[a-f0-9]{64}$/);
    assert.equal(t.v.calls.length, 0, 'nothing is sent to Vercel before approval');
    const list = await t.pending();
    assert.equal(list.length, 1);
    assert.match(list[0].preview, /Gentle dental care/, 'the approvals list carries the preview for the pending card');
  } finally { await t.stop(); }
});

test('contact channel and values: refused without a channel, with an invented number, and with placeholders or links', async () => {
  const t = await boot();
  try {
    for (const [patch, say, re] of [
      [{ contact_channel: undefined }, 'make a page', /contact_channel|ask_user/i],
      [{ contact_channel: 'whatsapp', contact_value: '9123456780' }, 'make a page', /not the one saved|did not type|ask the owner/i],
      [{ contact_channel: 'email', contact_value: 'invented@nowhere.example' }, 'make a page', /not the one saved|did not type|ask the owner/i],
      [{ headline: 'Welcome to [Business name]' }, 'make a page', /placeholder/i],
      [{ about: 'Visit https://evil.example today' }, 'make a page', /link|contact/i],
    ]) {
      const r = await t.build(patch, say);
      assert.equal(r.status, 200, JSON.stringify(r.d));
      assert.equal((r.d.approvals || []).length, 0, 'no card for ' + JSON.stringify(patch));
      assert.match(String(r.d.answer), re, JSON.stringify(patch) + ' -> ' + r.d.answer);
    }
    // a number the owner typed in this very message is accepted
    const ok = await t.build({ contact_channel: 'whatsapp', contact_value: '+91 91234 56780' }, 'use WhatsApp 91234 56780 on the page');
    const a = (ok.d.approvals || []).find((x) => x.kind === 'site_deploy');
    assert.ok(a, JSON.stringify(ok.d).slice(0, 300));
    assert.match(a.preview, /wa\.me\/919123456780/);
    // email channel uses the saved address
    const em = await t.build({ contact_channel: 'email' });
    assert.match((em.d.approvals || []).find((x) => x.kind === 'site_deploy').preview, /href="mailto:hello@smile\.example\?subject=/);
    assert.equal(t.v.calls.length, 0);
  } finally { await t.stop(); }
});

test('Approve publishes exactly the previewed page to Vercel, once; the card ends done with the live address', async () => {
  const t = await boot();
  try {
    const a = (await t.build()).d.approvals.find((x) => x.kind === 'site_deploy');
    const ok = await t.decide(a.id, 'approve');
    assert.equal(ok.status, 200, JSON.stringify(ok.d));
    assert.equal(ok.d.approval.status, 'done', JSON.stringify(ok.d));
    assert.match(ok.d.approval.result, /https:\/\/smile-site\.vercel\.app/);
    assert.equal(t.v.calls.length, 1);
    const c = t.v.calls[0];
    assert.equal(c.method, 'POST'); assert.match(c.url, /^\/v13\/deployments/);
    assert.equal(c.auth, 'Bearer test-token');
    assert.equal(c.body.target, 'production');
    assert.equal(c.body.files.length, 1); assert.equal(c.body.files[0].file, 'index.html');
    assert.equal(c.body.files[0].data, a.preview, 'what was published is exactly what the owner saw');
    assert.match(c.body.name, /^site-smile-dental-[a-f0-9]{6}$/);
    // a second click changes nothing
    await t.decide(a.id, 'approve');
    assert.equal(t.v.calls.length, 1, 'one deploy per approval');
    // the page is no longer kept on the approval, the address and history are
    const done = (await t.s.api('/api/agents/approvals', undefined, t.tok)).d.items.find((x) => x.id === a.id);
    assert.equal(done.status, 'done'); assert.ok(!done.preview, 'the HTML is dropped once decided');
    const row = Object.values(t.kv()).find((r) => r && r.k === 'as_site:' + t.email);
    assert.ok(row, 'site row stored');
    assert.equal(JSON.parse(row.v).url, 'https://smile-site.vercel.app');
    assert.ok(!JSON.stringify(t.kv()).includes('test-token'), 'the platform token is never written to the data store');
    assert.ok(!JSON.stringify(ok.d).includes('test-token'), 'nor returned to the page');
  } finally { await t.stop(); }
});

test('Deny never calls Vercel and drops the page; a newer build replaces the older pending card', async () => {
  const t = await boot();
  try {
    const first = (await t.build()).d.approvals.find((x) => x.kind === 'site_deploy');
    const second = (await t.build({ headline: 'A calmer headline for the clinic' })).d.approvals.find((x) => x.kind === 'site_deploy');
    assert.notEqual(first.id, second.id);
    const list = await t.pending();
    assert.deepEqual(list.map((x) => x.id), [second.id], 'only the newest is waiting');
    const old = (await t.s.api('/api/agents/approvals', undefined, t.tok)).d.items.find((x) => x.id === first.id);
    assert.equal(old.status, 'declined'); assert.match(old.result, /replaced/i); assert.ok(!old.preview);
    // approving the replaced one does nothing
    assert.equal((await t.decide(first.id, 'approve')).d.approval.status, 'declined');
    assert.equal(t.v.calls.length, 0);
    const no = await t.decide(second.id, 'decline');
    assert.equal(no.d.approval.status, 'declined');
    assert.equal(t.v.calls.length, 0, 'declined: Vercel never called');
    assert.ok(!(await t.s.api('/api/agents/approvals', undefined, t.tok)).d.items.find((x) => x.id === second.id).preview);
  } finally { await t.stop(); }
});

test('an owner rule can block publishing, but an allow rule never skips the preview', async () => {
  const t = await boot();
  try {
    assert.equal((await t.s.api('/api/agents/rules', { action: 'publish a website', decision: 'allow' }, t.tok)).status, 200);
    const r = await t.build();
    const a = (r.d.approvals || []).find((x) => x.kind === 'site_deploy');
    assert.ok(a); assert.equal(a.status, 'pending', 'an allow rule does not publish on its own');
    assert.equal(t.v.calls.length, 0);
  } finally { await t.stop(); }
  const n = await boot();
  try {
    assert.equal((await n.s.api('/api/agents/rules', { action: 'publish a website', decision: 'never' }, n.tok)).status, 200);
    const r = await n.build();
    assert.equal((r.d.approvals || []).length, 0);
    assert.match(String(r.d.answer), /never|not allowed/i);
    assert.equal(n.v.calls.length, 0);
  } finally { await n.stop(); }
});

test('guardrails: kill switch, missing token, daily limit', async () => {
  const off = await boot({ APPROVAL_SITE: 'block' });
  try {
    const r = await off.build();
    assert.equal((r.d.approvals || []).length, 0);
    assert.match(String(r.d.answer), /turned off|Settings/i);
  } finally { await off.stop(); }

  const none = await boot({ VERCEL_TOKEN: '' });
  try {
    const a = (await none.build()).d.approvals.find((x) => x.kind === 'site_deploy');
    const r = await none.decide(a.id, 'approve');
    assert.equal(r.d.approval.status, 'failed');
    assert.match(r.d.approval.result, /not set up|VERCEL_TOKEN/i);
    assert.equal(none.v.calls.length, 0);
  } finally { await none.stop(); }

  const cap = await boot({ SITE_DAILY_LIMIT: '1' });
  try {
    const a1 = (await cap.build()).d.approvals.find((x) => x.kind === 'site_deploy');
    assert.equal((await cap.decide(a1.id, 'approve')).d.approval.status, 'done');
    const a2 = (await cap.build({ headline: 'Another fine headline for us' })).d.approvals.find((x) => x.kind === 'site_deploy');
    const r2 = await cap.decide(a2.id, 'approve');
    assert.equal(r2.d.approval.status, 'failed'); assert.match(r2.d.approval.result, /limit/i);
    assert.equal(cap.v.calls.length, 1);
  } finally { await cap.stop(); }
});

test('free plan: Chief builds and previews the page, but publishing waits for a paid plan; Vercel is never called on Free', async () => {
  const t = await boot({ CREDITS_ENFORCE: '1' }, { plan: null }); // billing on, owner stays on the free trial
  try {
    const r = await t.build();
    const a = (r.d.approvals || []).find((x) => x.kind === 'site_deploy');
    assert.ok(a, 'the preview card is still made on Free: ' + JSON.stringify(r.d).slice(0, 300));
    assert.equal(a.canPublish, false); assert.equal(a.planLocked, true);
    const no = await t.decide(a.id, 'approve');
    assert.equal(no.d.approval.status, 'failed', JSON.stringify(no.d));
    assert.match(no.d.approval.result, /paid plans/i);
    assert.equal(t.v.calls.length, 0, 'Vercel is not called for a Free account');
    // upgrading lets the next page go live
    const admin = (await t.s.api('/api/auth/login', { email: ADMIN, password: PW })).d.token;
    assert.equal((await t.s.api('/api/credits/grant', { email: t.email, plan: 'standard' }, admin)).status, 200);
    const b = (await t.build({ headline: 'A calmer headline for the clinic' })).d.approvals.find((x) => x.kind === 'site_deploy');
    assert.equal(b.planLocked, false);
    assert.equal((await t.decide(b.id, 'approve')).d.approval.status, 'done');
    assert.equal(t.v.calls.length, 1, 'published once the owner is on a paid plan');
  } finally { await t.stop(); }
});

test('customers cannot write site rows or approvals, and a site approval cannot be edited', async () => {
  const t = await boot();
  try {
    const put = (k, v) => fetch(t.s.base + '/api/kv', { method: 'PUT', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + t.tok }, body: JSON.stringify({ k, v }) });
    assert.equal((await put('as_site:' + t.email, JSON.stringify({ name: 'x' }))).status, 400);
    assert.equal((await put('as_appr:' + t.email, JSON.stringify([{ id: 'a1', kind: 'site_deploy', status: 'pending', preview: '<script>x</script>' }]))).status, 400);
    const a = (await t.build()).d.approvals.find((x) => x.kind === 'site_deploy');
    const ed = await t.s.api('/api/agents/approval/edit', { id: a.id, preview: '<script>alert(1)</script>' }, t.tok);
    assert.equal(ed.status, 400);
    assert.equal(t.v.calls.length, 0);
    // the stored row is not readable through the shared-data endpoint either
    const got = await t.s.api('/api/kv', undefined, t.tok);
    assert.ok(!JSON.stringify(got.d).includes('as_site:'));
  } finally { await t.stop(); }
});

test('only Chief in the workplace chat gets build_site: not an agent chat, not the owner-app chat', async () => {
  const t = await boot();
  try {
    // an agent's own chat
    const data = { agents: [{ id: 1, name: 'Helper', kind: 'custom', d: 'Writes replies.' }] };
    await fetch(t.s.base + '/api/kv', { method: 'PUT', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + t.tok }, body: JSON.stringify({ k: 'as_data:' + t.email, v: JSON.stringify(data) }) });
    const viaAgent = await t.chat(`make a page [[mock:build_site ${JSON.stringify(CONTENT)}]]`, { agent_id: 1 });
    assert.equal((viaAgent.d.approvals || []).length, 0);
    const viaOwnerApp = await t.s.api('/api/clinic/chat', { message: `make a page [[mock:build_site ${JSON.stringify(CONTENT)}]]` }, t.tok);
    assert.equal(viaOwnerApp.status, 200, JSON.stringify(viaOwnerApp.d));
    assert.equal((await t.pending()).length, 0, 'no site card was created from those surfaces');
    // the prompt: Chief has the website playbook, agents and the owner-app chat do not
    const chief = String((await t.chat('[[mock:echo_system]]')).d.answer);
    assert.match(chief, /build_site/); assert.match(chief, /ask_user/); assert.match(chief, /never write HTML/i);
    assert.match(chief, /Websites: when the user asks for a web page/);
    const ag = String((await t.chat('[[mock:echo_system]]', { agent_id: 1 })).d.answer);
    const oa = String((await t.s.api('/api/clinic/chat', { message: '[[mock:echo_system]]' }, t.tok)).d.answer);
    for (const p of [ag, oa]) {
      assert.doesNotMatch(p, /Websites: when the user asks for a web page/, 'no website playbook here');
      assert.match(p, /Websites: you cannot build or publish a website from here/, 'told to send the owner to the Chief panel');
      assert.match(p, /never write HTML/i);
    }
    // the scope rule explicitly allows this feature (the page is built by the app, not written as code by Chief)
    assert.match(chief, /So is building the business's own web page with the build_site tool/);
  } finally { await t.stop(); }
});

test('only the single-item approve route (which shows the page) can approve a website; batch and the owner-app route refuse', async () => {
  const t = await boot();
  try {
    const a = (await t.build()).d.approvals.find((x) => x.kind === 'site_deploy');
    const batch = await t.s.api('/api/agents/approvals/batch', { ids: [a.id], decision: 'approve' }, t.tok);
    assert.equal(batch.status, 200, JSON.stringify(batch.d));
    assert.equal(batch.d.results[0].status, 'pending', 'batch approve leaves it waiting');
    assert.match(batch.d.results[0].result, /review the page/i);
    const viaOwnerApp = await t.s.api('/api/clinic/decide', { id: a.id, decision: 'approve' }, t.tok);
    assert.equal(viaOwnerApp.d.approval.status, 'pending', JSON.stringify(viaOwnerApp.d));
    assert.equal(t.v.calls.length, 0, 'Vercel is not called from those routes');
    assert.equal((await t.pending()).length, 1, 'still waiting for the owner to look at it');
    // declining from anywhere is safe
    const rej = await t.s.api('/api/agents/approvals/batch', { ids: [a.id], decision: 'reject' }, t.tok);
    assert.equal(rej.d.results[0].status, 'declined');
    // the single route (chat card and Approvals page, both show the page) still works
    const b = (await t.build({ headline: 'A second headline for the clinic' })).d.approvals.find((x) => x.kind === 'site_deploy');
    const ok = await t.decide(b.id, 'approve');
    assert.equal(ok.d.approval.status, 'done', JSON.stringify(ok.d));
    assert.equal(t.v.calls.length, 1);
  } finally { await t.stop(); }
});

test('with no Vercel token the owner is told before they review: the tool result and the card both say publishing is not set up', async () => {
  const t = await boot({ VERCEL_TOKEN: '' });
  try {
    const r = await t.build();
    const a = (r.d.approvals || []).find((x) => x.kind === 'site_deploy');
    assert.ok(a, JSON.stringify(r.d).slice(0, 300));
    assert.equal(a.canPublish, false);
    assert.match(String(r.d.answer), /not set up|VERCEL_TOKEN/i, 'Chief is told, so it can tell the owner');
    assert.equal((await t.pending())[0].canPublish, false);
  } finally { await t.stop(); }
  const ok = await boot();
  try { assert.equal((await ok.build()).d.approvals.find((x) => x.kind === 'site_deploy').canPublish, true); } finally { await ok.stop(); }
});

test('the Approvals page shows the page for a website and does not send an empty edit', () => {
  const src = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const panel = src.match(/async function apprPanel\(\)\{[\s\S]*?\n  load\(\)\}/)[0];
  assert.match(panel, /site_deploy/, 'the list knows about websites');
  assert.match(panel, /<iframe[^>]*sandbox=""/, 'an empty-sandbox preview in the list');
  assert.match(panel, /Object\.keys\(edit\)\.length/, 'an edit is only sent when a field was changed');
});

// ---- SITE-1.2: pictures on the page ----
const IMG = /<img class="(?:himg|aimg|banner)" src="data:image\/jpeg;base64,[A-Za-z0-9+/=]+"/g;
const IDEAS = { hero: 'a bright treatment room', about: 'a friendly dentist', banner: 'clean instruments on a tray' };

test('SITE-1.2: the preview has three pictures; what is published is exactly that page; the picture copies never reach the browser or outlive the decision', async () => {
  const t = await boot();
  try {
    const r = await t.build({ images: IDEAS });
    const a = r.d.approvals.find((x) => x.kind === 'site_deploy');
    assert.equal((a.preview.match(IMG) || []).length, 3, 'hero, about and banner');
    assert.match(a.preview, /alt="a bright treatment room"/);
    assert.match(a.preview, /img-src data:;/);
    assert.ok(a.preview.length < 700_000, 'within the size cap: ' + a.preview.length);
    assert.ok(!('imgs' in a), 'the chat response does not carry the reuse copies');
    assert.ok(r.d.steps.some((s) => s.k === 'image' && /3 pictures/.test(s.t)), JSON.stringify(r.d.steps));
    assert.equal(t.made(), 3, 'three pictures were generated (mock provider)');
    const list = (await t.s.api('/api/agents/approvals?status=pending', undefined, t.tok)).d.items.find((x) => x.id === a.id);
    assert.ok(!('imgs' in list) && !JSON.stringify(list).includes('"imgs"'), 'the approvals list does not carry them either');
    assert.ok(t.rows().some((x) => x.status === 'pending' && x.imgs && Object.keys(x.imgs).length === 3), 'kept on the pending row so the next build can reuse them');
    assert.ok(!JSON.stringify(t.rows().map((x) => x.imgs)).includes('data:'), 'only the keys are kept; the bytes are in the preview and are not stored twice');
    const ok = await t.decide(a.id, 'approve');
    assert.equal(ok.d.approval.status, 'done', JSON.stringify(ok.d));
    assert.equal(t.v.calls[0].body.files[0].data, a.preview, 'the published bytes are the previewed page, pictures included');
    assert.equal(t.v.calls[0].body.files.length, 1);
    assert.ok(t.rows().length === 1 && t.rows().every((x) => !x.imgs && !x.preview), 'dropped once decided: ' + JSON.stringify(t.rows().map((x) => Object.keys(x))));
  } finally { await t.stop(); }
});

test('SITE-1.2: a text-only change keeps the pictures (no new image calls); a changed picture idea makes just that one again; declining drops the copies', async () => {
  const t = await boot();
  try {
    await t.build({ images: IDEAS });
    assert.equal(t.made(), 3);
    const r2 = await t.build({ images: IDEAS, headline: 'Dental care your whole family will like' });
    const a2 = r2.d.approvals.find((x) => x.kind === 'site_deploy');
    assert.match(a2.preview, /Dental care your whole family will like/);
    assert.equal(t.made(), 3, 'nothing was generated again');
    assert.ok(r2.d.steps.some((s) => s.k === 'image' && /3 kept from the last version/.test(s.t)), JSON.stringify(r2.d.steps));
    const r3 = await t.build({ images: { ...IDEAS, about: 'a smiling family in a waiting room' } });
    assert.equal(t.made(), 4, 'only the changed picture was made again');
    assert.ok(r3.d.steps.some((s) => s.k === 'image' && /2 kept from the last version/.test(s.t)), JSON.stringify(r3.d.steps));
    const a3 = r3.d.approvals.find((x) => x.kind === 'site_deploy');
    assert.equal((await t.pending()).length, 1, 'the older versions were replaced');
    await t.decide(a3.id, 'deny');
    assert.ok(t.rows().length >= 1 && t.rows().every((x) => !x.imgs && !x.preview), 'declined or replaced: no page and no copies are kept');
    assert.equal(t.v.calls.length, 0);
  } finally { await t.stop(); }
});

test('SITE-1.2: a picture idea with a link, phone number or placeholder is refused like any other words', async () => {
  const t = await boot();
  try {
    for (const [images, re] of [[{ hero: 'a shop at [shop name]' }, /placeholder/i], [{ about: 'see https://evil.example' }, /link|contact/i], [{ banner: 'call 98765 43210' }, /phone|number|contact/i]]) {
      const r = await t.build({ images });
      assert.equal((r.d.approvals || []).length, 0, JSON.stringify(images));
      assert.match(String(r.d.answer), re, JSON.stringify(images) + ' -> ' + r.d.answer);
    }
    assert.equal(t.made(), 0, 'nothing is generated for a request that is refused');
  } finally { await t.stop(); }
});
