// PLAN-1.0 / 1.1: the AI credit wallet. A free account gets a one-time trial; a paid account gets a monthly allowance that resets,
// plus extra credits that do not. AI stops when nothing is left (free: upgrade; paid: wait for the reset or buy extra credits).
// Credits are debited from the real cost the provider reports for each call (1 credit = CREDIT_USD).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { startServer } from './helpers.mjs';
import * as C from '../lib/credits.js';
import { SAAS_PLANS, EXTRA_PACKS, gstPrice } from '../lib/pricing.js';

const PW = 'Clinic-pass-123!';
const PLATFORM = 'sk-or-v1-platform-' + 'p'.repeat(30);
const ADMIN = 'credits-admin@example.com';

// ---------- the pure wallet rules (no server) ----------
test('plans: the four plans, prices and credits are exactly the ones on the pricing card', () => {
  assert.deepEqual(SAAS_PLANS.map((p) => p.id), ['free', 'standard', 'premium', 'agency', 'free_byok']);
  assert.deepEqual(SAAS_PLANS.map((p) => p.priceInr), [0, 499, 1499, 4999]);
  assert.deepEqual(SAAS_PLANS.map((p) => p.gstInr), [0, 589, 1769, 5899]);
  assert.equal(gstPrice(499), 589); assert.equal(gstPrice(1499), 1769); assert.equal(gstPrice(4999), 5899);
  assert.deepEqual(SAAS_PLANS.map((p) => p.credits.trial || 0), [150, 0, 0, 0]);
  assert.deepEqual(SAAS_PLANS.map((p) => p.credits.monthly), [0, 500, 2500, 5000]);
  assert.equal(SAAS_PLANS.find((p) => p.id === 'agency').workspaces, 5);
  assert.equal(SAAS_PLANS.filter((p) => p.popular).map((p) => p.id).join(), 'standard');
  assert.ok(EXTRA_PACKS.length >= 2 && EXTRA_PACKS.every((k) => k.credits > 0 && k.priceInr > 0));
});

test('wallet: new accounts get a one-time 150-credit trial; debits go trial, then monthly, then extra, and never below zero', () => {
  const w = C.newWallet(Date.UTC(2026, 11, 5, 6));
  assert.equal(w.plan, 'free'); assert.deepEqual(C.leftOf(w), { trial: 150, monthly: 0, extra: 0, total: 150 });
  C.debit(w, 20); assert.equal(C.leftOf(w).trial, 130);
  C.debit(w, 1000); assert.deepEqual(C.leftOf(w), { trial: 0, monthly: 0, extra: 0, total: 0 }, 'clamped, never negative');
  const p = C.newWallet(); p.plan = 'standard'; p.trial.used = 150; p.extra = 100; C.debit(p, 450);
  assert.deepEqual(C.leftOf(p), { trial: 0, monthly: 50, extra: 100, total: 150 });
  C.debit(p, 80); assert.deepEqual(C.leftOf(p), { trial: 0, monthly: 0, extra: 70, total: 70 }, 'extra credits are spent last');
});

test('wallet: a free account granted the old 50-credit trial is topped up to 150 and keeps what it already used', () => {
  const old = C.newWallet(Date.UTC(2026, 11, 5, 6)); old.trial.granted = 50; old.trial.used = 30;
  C.settle(old, Date.UTC(2026, 11, 5, 6));
  assert.equal(old.trial.granted, 150); assert.deepEqual(C.leftOf(old), { trial: 120, monthly: 0, extra: 0, total: 120 });
  const paid = C.newWallet(Date.UTC(2026, 11, 5, 6)); paid.plan = 'standard'; paid.trial.granted = 50;
  C.settle(paid, Date.UTC(2026, 11, 5, 6));
  assert.equal(paid.trial.granted, 50, 'only free wallets are topped up');
});

test('wallet: a new month refills the allowance and the counter, but never the free trial or extra credits', () => {
  const w = C.newWallet(Date.UTC(2026, 10, 20, 6)); w.plan = 'standard'; w.trial.used = 150; w.extra = 40;
  C.debit(w, 500); w.tokens = { in: 9000, out: 800, calls: 12 };
  assert.equal(C.leftOf(w).monthly, 0);
  C.settle(w, Date.UTC(2026, 11, 2, 6));
  assert.equal(w.month, '2026-12');
  assert.deepEqual(C.leftOf(w), { trial: 0, monthly: 500, extra: 40, total: 540 });
  assert.deepEqual(w.tokens, { in: 0, out: 0, calls: 0 });
  const f = C.newWallet(Date.UTC(2026, 10, 20, 6)); C.debit(f, 150); C.settle(f, Date.UTC(2027, 2, 2, 6));
  assert.equal(C.leftOf(f).total, 0, 'the free trial is one time: it does not come back with a new month');
});

test('wallet: the message depends on the plan: free is asked to upgrade, paid waits for the reset or buys extra credits', () => {
  const f = C.newWallet(Date.UTC(2026, 11, 5, 6)); C.debit(f, 150);
  const fv = C.view(f, Date.UTC(2026, 11, 5, 6));
  assert.equal(fv.state, 'exhausted'); assert.equal(fv.reason, 'trial_used');
  assert.match(fv.message, /free trial/i); assert.match(fv.message, /upgrade/i); assert.doesNotMatch(fv.message, /reset/i);
  const p = C.newWallet(Date.UTC(2026, 11, 5, 6)); p.plan = 'standard'; p.trial.used = 150; C.debit(p, 500);
  const pv = C.view(p, Date.UTC(2026, 11, 5, 6));
  assert.equal(pv.state, 'exhausted'); assert.equal(pv.reason, 'month_used');
  assert.match(pv.message, /reset on 1 January/); assert.match(pv.message, /extra credits/i); assert.doesNotMatch(pv.message, /upgrade/i);
  assert.equal(pv.monthly.resetsOn, '2027-01-01');
});

test('wallet: a warning at 80% used, a stop below one credit, and the numbers shown are whole credits', () => {
  const w = C.newWallet(Date.UTC(2026, 11, 5, 6)); w.plan = 'standard'; w.trial.used = 150;
  assert.equal(C.view(w).state, 'ok');
  C.debit(w, 400); assert.equal(C.view(w).state, 'low');
  C.debit(w, 99.4); const v = C.view(w); assert.equal(v.state, 'exhausted', 'less than one credit left is a stop'); assert.equal(v.left, 0);
  const x = C.newWallet(); C.debit(x, 12.34); assert.equal(C.view(x).left, 137); assert.equal(C.view(x).meter.of, 150);
});

// ---------- through the real server ----------
function fakeProvider() {
  let cost = 0.01; const calls = [];
  const srv = http.createServer(async (req, res) => {
    let b = ''; for await (const c of req) b += c;
    calls.push(JSON.parse(b || '{}'));
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ id: 'x', object: 'chat.completion', model: 'mock/model', choices: [{ index: 0, message: { role: 'assistant', content: 'Hello.' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1000, completion_tokens: 200, cost } }));
  });
  return new Promise((ok) => srv.listen(0, '127.0.0.1', () => ok({ url: `http://127.0.0.1:${srv.address().port}/v1`, calls, setCost: (c) => { cost = c; }, close: () => new Promise((r) => srv.close(r)) })));
}
async function boot(extra = {}) {
  const prov = await fakeProvider();
  const s = await startServer({ AI_PROVIDER: 'openrouter', OPENROUTER_API_KEY: PLATFORM, OPENROUTER_BASE_URL: prov.url, OPENROUTER_MODEL: 'mock/model', CREDIT_USD: '0.001',
    PLATFORM_AI_USER_DAILY_CALLS: '1000', PLATFORM_AI_USER_DAILY_USD: '1000', RATE_LIMIT: 'off', ADMIN_EMAIL: ADMIN, ADMIN_PASSWORD: PW, ...extra });
  const signup = async (email) => { const r = await s.api('/api/auth/signup', { email, name: 'Owner', password: PW }); assert.equal(r.status, 200, JSON.stringify(r.d)); return r.d.token; };
  const admin = (await s.api('/api/auth/login', { email: ADMIN, password: PW })).d.token;
  assert.ok(admin, 'admin login');
  return { s, prov, signup, admin, stop: async () => { await s.stop(); await prov.close(); } };
}
const ask = (s, token, n = 'hi') => s.api('/api/ai', { prompt: 'hello ' + n }, token);

test('a new account starts on Free with 150 trial credits and a zero counter', async () => {
  const { s, signup, stop } = await boot();
  try {
    const t = await signup('fresh@example.com');
    const r = await s.api('/api/credits', undefined, t);
    assert.equal(r.status, 200, JSON.stringify(r.d));
    assert.equal(r.d.plan.id, 'free'); assert.equal(r.d.left, 150); assert.equal(r.d.trial.granted, 150);
    assert.deepEqual(r.d.tokens, { in: 0, out: 0, calls: 0 }); assert.equal(r.d.state, 'ok');
    assert.equal(r.d.monthly, null, 'free has no monthly allowance');
    assert.deepEqual(r.d.packs.map((k) => k.id), EXTRA_PACKS.map((k) => k.id));
    assert.equal((await s.api('/api/credits')).status, 401, 'signed-out callers get nothing');
  } finally { await stop(); }
});

test('every AI call is debited from the cost the provider reports, and the tokens are counted', async () => {
  const { s, prov, signup, stop } = await boot();
  try {
    const t = await signup('count@example.com');
    assert.equal((await ask(s, t)).status, 200);
    const r = (await s.api('/api/credits', undefined, t)).d;
    assert.equal(prov.calls.length, 1);
    assert.equal(r.left, 140, '$0.01 at $0.001 a credit is 10 credits');
    assert.deepEqual(r.tokens, { in: 1000, out: 200, calls: 1 });
    assert.equal(r.trial.left, 140);
  } finally { await stop(); }
});

test('free: when the trial is used up AI stops, asks to upgrade, never calls the provider, and the rest of the app still works', async () => {
  const { s, prov, signup, stop } = await boot();
  try {
    const t = await signup('trial@example.com');
    for (let i = 0; i < 15; i++) assert.equal((await ask(s, t, i)).status, 200, 'call ' + i);
    const before = prov.calls.length;
    const stopped = await ask(s, t, 'six');
    assert.equal(stopped.status, 402, JSON.stringify(stopped.d));
    assert.equal(stopped.d.error, 'credits_exhausted');
    assert.match(stopped.d.message, /free trial/i); assert.match(stopped.d.message, /upgrade/i);
    assert.equal(prov.calls.length, before, 'no provider call is made once the credits are gone');
    const r = (await s.api('/api/credits', undefined, t)).d;
    assert.equal(r.state, 'exhausted'); assert.equal(r.reason, 'trial_used'); assert.equal(r.left, 0);
    assert.equal((await s.api('/api/clinic', undefined, t)).status, 200, 'non-AI parts of the app keep working');
  } finally { await stop(); }
});

test('paid: used-up credits say wait for the reset or buy extra; extra credits are requested, granted, and spent last', async () => {
  const { s, prov, signup, admin, stop } = await boot();
  try {
    const t = await signup('paid@example.com');
    assert.equal((await s.api('/api/credits/grant', { email: 'paid@example.com', plan: 'standard' }, admin)).status, 200);
    assert.equal((await s.api('/api/credits', undefined, t)).d.monthly.allowance, 500);
    prov.setCost(2.5); // 2,500 credits in one call: more than the whole month
    assert.equal((await ask(s, t)).status, 200);
    const stopped = await ask(s, t, 'again');
    assert.equal(stopped.status, 402); assert.equal(stopped.d.error, 'credits_exhausted');
    assert.match(stopped.d.message, /reset on 1 /); assert.match(stopped.d.message, /extra credits/i); assert.doesNotMatch(stopped.d.message, /upgrade/i);
    const bad = await s.api('/api/credits/request', { kind: 'extra', pack: 'nope' }, t); assert.equal(bad.status, 400);
    const req = await s.api('/api/credits/request', { kind: 'extra', pack: EXTRA_PACKS[0].id }, t);
    assert.equal(req.status, 200, JSON.stringify(req.d)); assert.match(req.d.message, /nothing was charged/i);
    assert.equal((await s.api('/api/credits', undefined, t)).d.requests.length, 1);
    assert.equal((await s.api('/api/credits/grant', { email: 'paid@example.com', add: 250 }, t)).status, 403, 'only staff can grant');
    assert.equal((await s.api('/api/credits/grant', { email: 'paid@example.com', add: 250 }, admin)).status, 200);
    prov.setCost(0.01);
    assert.equal((await ask(s, t, 'after')).status, 200, 'extra credits let AI run again');
    const r = (await s.api('/api/credits', undefined, t)).d;
    assert.equal(r.extra.left, 240); assert.equal(r.monthly.left, 0);
  } finally { await stop(); }
});

test('upgrade requests are saved, never switch the plan, and free is not a valid upgrade', async () => {
  const { s, signup, stop } = await boot();
  try {
    const t = await signup('up@example.com');
    assert.equal((await s.api('/api/credits/request', { kind: 'upgrade', plan: 'free' }, t)).status, 400);
    assert.equal((await s.api('/api/credits/request', { kind: 'upgrade', plan: 'gold' }, t)).status, 400);
    const ok = await s.api('/api/credits/request', { kind: 'upgrade', plan: 'premium' }, t);
    assert.equal(ok.status, 200, JSON.stringify(ok.d)); assert.match(ok.d.message, /nothing was charged/i);
    const r = (await s.api('/api/credits', undefined, t)).d;
    assert.equal(r.plan.id, 'free', 'asking is not the same as having'); assert.equal(r.requests[0].plan, 'premium');
  } finally { await stop(); }
});

test('staff are never debited; an owner on their own provider key is not debited either', async () => {
  const { s, prov, signup, admin, stop } = await boot({ AI_KEY_CHECK: 'off' });
  try {
    prov.setCost(2.5);
    for (let i = 0; i < 3; i++) assert.equal((await ask(s, admin, i)).status, 200, 'staff call ' + i);
    assert.equal((await s.api('/api/credits', undefined, admin)).status, 403, 'staff have no wallet');
    const t = await signup('byok@example.com');
    const saved = await s.api('/api/ai/key', { provider: 'openrouter', key: 'sk-or-v1-own-' + 'o'.repeat(30) }, t);
    assert.equal(saved.status, 200, JSON.stringify(saved.d));
    assert.equal((await ask(s, t)).status, 200);
    const r = (await s.api('/api/credits', undefined, t)).d;
    assert.equal(r.left, 150); assert.deepEqual(r.tokens, { in: 0, out: 0, calls: 0 });
  } finally { await stop(); }
});

test('a burst of parallel calls can overshoot by a call but the balance never goes negative and every finished call is counted once', async () => {
  const { s, signup, stop } = await boot();
  try {
    const t = await signup('burst@example.com');
    const rs = await Promise.all(Array.from({ length: 12 }, (_, i) => ask(s, t, 'p' + i)));
    const ok = rs.filter((r) => r.status === 200).length;
    assert.ok(ok >= 12 && ok <= 12, 'between the 12 the trial pays for and all 12: ' + ok);
    assert.ok(rs.every((r) => r.status === 200 || r.d.error === 'credits_exhausted'));
    const r = (await s.api('/api/credits', undefined, t)).d;
    assert.ok(r.left >= 0 && r.trial.left >= 0);
    assert.equal(r.tokens.calls, ok, 'every call that ran is in the counter exactly once');
    assert.equal(r.tokens.in, ok * 1000);
  } finally { await stop(); }
});

test('agency: client workspaces spend the agency owner\'s shared credits, and the Agency plan holds 5 workspaces', async () => {
  const { s, signup, admin, stop } = await boot();
  try {
    const owner = await signup('agency-owner@example.com');
    assert.equal((await s.api('/api/agency', { name: 'North Desk' }, owner)).status, 200);
    assert.equal((await s.api('/api/credits/grant', { email: 'agency-owner@example.com', plan: 'agency' }, admin)).status, 200);
    const made = await s.api('/api/agency/clients', { email: 'client-1@example.com', name: 'Client One', password: PW }, owner);
    assert.equal(made.status, 200, JSON.stringify(made.d));
    const login = await s.api('/api/auth/login', { email: 'client-1@example.com', password: PW });
    assert.equal(login.status, 200, JSON.stringify(login.d));
    assert.equal((await ask(s, login.d.token)).status, 200);
    const o = (await s.api('/api/credits', undefined, owner)).d, c = (await s.api('/api/credits', undefined, login.d.token)).d;
    assert.equal(o.left, 5140, 'the client\'s 10-credit call came off the owner\'s wallet (150 trial + 5,000 monthly, trial spent first)'); assert.equal(o.monthly.allowance, 5000);
    assert.equal(o.tokens.calls, 1);
    assert.equal(c.shared, true); assert.equal(c.left, o.left);
    for (let i = 2; i <= 5; i++) assert.equal((await s.api('/api/agency/clients', { email: `client-${i}@example.com`, name: 'Client ' + i, password: PW }, owner)).status, 200, 'workspace ' + i);
    const sixth = await s.api('/api/agency/clients', { email: 'client-6@example.com', name: 'Client 6', password: PW }, owner);
    assert.equal(sixth.status, 402, JSON.stringify(sixth.d)); assert.equal(sixth.d.error, 'workspace_limit');
  } finally { await stop(); }
});

test('with no real server key and no CREDITS_ENFORCE nothing is counted (the placeholder key spends nothing)', async () => {
  const s = await startServer({ AI_PROVIDER: 'openrouter', OPENROUTER_API_KEY: 'keyyy', RATE_LIMIT: 'off' });
  try {
    const t = (await s.api('/api/auth/signup', { email: 'off@example.com', name: 'O', password: PW })).d.token;
    const r = await s.api('/api/credits', undefined, t);
    assert.equal(r.status, 200); assert.equal(r.d.enforced, false); assert.equal(r.d.left, 150);
  } finally { await s.stop(); }
});

// ---------- the owner app (static checks; the screens were also run in a real browser, see docs/FIX-REPORT.md) ----------
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers.mjs';
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

test('owner app: a credits meter on every page, a Plan and credits card, request buttons, and a refresh when AI is refused', () => {
  const h = read('clinic.html');
  assert.match(h, /\$\{creditsBar\(\)\}\$\{withTools\(page\(\)\)\}/, 'the meter sits above every screen (UI-7: the page title row carries the Bot Mode / theme controls)');
  assert.match(h, /aria-label="Chief">\$\{creditsBar\(\)\}/, 'and above Chief');
  assert.match(h, /return `\$\{plansCard\(\)\}<h2>AI usage and cost<\/h2>/, 'the plan card is the top of Settings > Usage');
  assert.match(h, /data-act="credits-request" data-kind="upgrade"/); assert.match(h, /data-act="credits-request" data-kind="extra"/);
  assert.match(h, /d\.error === 'credits_exhausted'[^\n]*loadCredits\(\)/, 'a refused AI call refreshes the meter');
  assert.doesNotMatch(h, /Choose this plan|Plan saved\. No card was charged/, 'no button switches a paid plan by itself');
  assert.match(h, /\.plans\.four/);
});

test('opening the owner app must not spend credits: the background knowledge-base seed no longer calls the AI', () => {
  const h = read('index.html');
  assert.match(h, /a\.kbSeeded='pending';kbBuild\(a,true\)/, 'the sign-in seed passes auto');
  assert.match(h, /async function kbBuild\(a,auto\)/);
  assert.match(h, /if\(auto\)\{text=''\}\s*else if\(SYNC\.token\)\{const r=await SYNC\.api\('\/api\/agents\/kb\/generate'/, 'auto never reaches kb/generate');
  assert.match(h, /setTimeout\(\(\)=>kbBuild\(a\),0\);log\(a\.kind,a\.name\+' created'/, 'an agent the owner creates still gets an AI-written base');
});

// ---------- PLAN-2.1: COMPLIMENTARY_EMAILS (company test accounts carry the Agency plan) ----------
test('complimentary: the list is trimmed, lower-cased, tolerant of blanks, and unset means nobody', async () => {
  const was = process.env.COMPLIMENTARY_EMAILS;
  try {
    delete process.env.COMPLIMENTARY_EMAILS;
    assert.deepEqual(C.complimentaryEmails(), []); assert.equal(C.isComplimentary('a@example.com'), false);
    process.env.COMPLIMENTARY_EMAILS = ' Team@Example.com , ,other@example.com,';
    assert.deepEqual(C.complimentaryEmails(), ['team@example.com', 'other@example.com']);
    assert.equal(C.isComplimentary('TEAM@example.com'), true); assert.equal(C.isComplimentary('someone@example.com'), false);
    assert.equal(C.isComplimentary(''), false);
    const none = { get: async () => null };
    assert.equal(await C.workspaceCap(none, 'team@example.com'), 5, 'a listed account gets the Agency workspace cap');
    assert.equal(await C.workspaceCap(none, 'someone@example.com'), null);
  } finally { if (was === undefined) delete process.env.COMPLIMENTARY_EMAILS; else process.env.COMPLIMENTARY_EMAILS = was; }
});

test('complimentary: a listed account signs up as a normal customer and reads as Agency; others stay Free', async () => {
  const { s, signup, stop } = await boot({ COMPLIMENTARY_EMAILS: ' Team@Example.com ,x@example.com' });
  try {
    const t = await signup('team@example.com'), f = await signup('plain@example.com');
    const r = (await s.api('/api/credits', undefined, t)).d;
    assert.equal(r.plan.id, 'agency'); assert.equal(r.monthly.allowance, 5000);
    assert.ok(r.left >= 5000, 'the Agency allowance is available');
    const free = (await s.api('/api/credits', undefined, f)).d;
    assert.equal(free.plan.id, 'free'); assert.equal(free.left, 150); assert.equal(free.monthly, null);
  } finally { await stop(); }
});

test('complimentary: the allowance is normal, not unlimited: spending past it stops with credits_exhausted', async () => {
  const { s, prov, signup, stop } = await boot({ COMPLIMENTARY_EMAILS: 'team@example.com' });
  try {
    const t = await signup('team@example.com');
    prov.setCost(10); // 10,000 credits in one call: more than the 150 trial + 5,000 month
    assert.equal((await ask(s, t)).status, 200);
    const stopped = await ask(s, t, 'again');
    assert.equal(stopped.status, 402, JSON.stringify(stopped.d)); assert.equal(stopped.d.error, 'credits_exhausted');
    const r = (await s.api('/api/credits', undefined, t)).d;
    assert.equal(r.plan.id, 'agency'); assert.equal(r.reason, 'month_used');
    assert.equal((await s.api('/api/credits/grant', { email: 'team@example.com', add: 250 }, (await s.api('/api/auth/login', { email: ADMIN, password: PW })).d.token)).status, 200, 'staff can still add extra credits');
    prov.setCost(0.01);
    assert.equal((await ask(s, t, 'after')).status, 200, 'extra credits let it run again');
  } finally { await stop(); }
});
