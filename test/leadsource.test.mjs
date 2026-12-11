// LSR-1: the Lead Sourcing engine: what it reads out of a page, which sites it will not touch, the caps, and the quota.
// No network: runSearch and startSearch take fake search/readRaw functions, and the quota runs on an in-memory store.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { chiefSearch, extractContacts, cleanEmail, cleanPhone, cfDecode, blockedHost, robotsAllows, runSearch, startSearch, quotaView, reserve, settle, limits, clampLimit, pickEmail, queriesFor } from '../lib/leadsource.js';
import { newWallet, WALLET } from '../lib/credits.js';

const NL = String.fromCharCode(10);
const lines = (...l) => l.join(NL);
function memStore() {
  const m = new Map();
  return {
    m,
    get: async (k) => (m.has(k) ? { v: m.get(k) } : undefined),
    put: async (k, v) => { m.set(k, v); },
    update: async (k, fn) => { const next = await fn(m.has(k) ? m.get(k) : null); if (next === undefined) return m.get(k); m.set(k, next); return next; },
  };
}
const cfEncode = (email, key = 0x5a) => key.toString(16).padStart(2, '0') + [...email].map((c) => (c.charCodeAt(0) ^ key).toString(16).padStart(2, '0')).join('');

const SAVED = {};
const KEYS = ['CREDITS_ENFORCE', 'LEADSRC_MONTHLY', 'LEADSRC_PER_DAY', 'LEADSRC_MAX_PER_SEARCH', 'LEADSRC_BUDGET_MS', 'OPENROUTER_API_KEY', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'XAI_API_KEY', 'GEMINI_API_KEY', 'TAVILY_API_KEY'];
beforeEach(() => { for (const k of KEYS) { SAVED[k] = process.env[k]; delete process.env[k]; } });
afterEach(() => { for (const k of KEYS) { if (SAVED[k] === undefined) delete process.env[k]; else process.env[k] = SAVED[k]; } });

// ---------------------------------------------------------------- reading a page
const PAGE = `<html><head><title>Home | Smile Dental Clinic</title>
<script type="application/ld+json">{"@context":"https://schema.org","@type":"Dentist","name":"Smile Dental Clinic","telephone":"+91 98765 43210","email":"hello@smiledental.in"}</script></head>
<body><a href="mailto:Info@smiledental.in?subject=Hi">Mail us</a> <a href="tel:+91-20-2567-8901">Call</a>
<a href="/contact-us">Contact</a> <a href="https://other.example.org/contact">elsewhere</a>
<p>Reception: 098765 11111. Copyright 2024 - 2025. Image logo@2x.png. Write to care [at] smiledental [dot] in or sales&#64;smiledental.in.</p>
<a class="__cf_email__" href="/cdn-cgi/l/email-protection#${cfEncode('hidden@smiledental.in')}">[email&#160;protected]</a>
<p>Placeholder: you@example.com, name@domain.com, no-reply@smiledental.in, id 1700000000.</p></body></html>`;

test('page reading: structured and visible contacts, year ranges and asset names are not contacts', () => {
  const r = extractContacts(PAGE, 'https://smiledental.in/');
  assert.equal(r.name, 'Smile Dental Clinic');
  for (const e of ['hello@smiledental.in', 'info@smiledental.in', 'care@smiledental.in', 'sales@smiledental.in', 'hidden@smiledental.in']) assert.ok(r.emails.includes(e), 'finds ' + e + ' in ' + r.emails);
  assert.equal(r.emails.length, 5, 'and nothing else: ' + r.emails);
  assert.deepEqual(r.phones, ['+919876543210', '+912025678901', '+919876511111'], 'JSON-LD and tel: first, then the visible one; the year range and the timestamp are not phones');
  assert.equal(r.contactHref, 'https://smiledental.in/contact-us', 'the same-site contact page, never another domain');
  for (const p of r.phones) assert.match(p, /^\+?[0-9 ()\-.]{6,24}$/, 'every phone passes the CRM phone rule');
});
test('email cleaning', () => {
  assert.equal(cleanEmail('Hello@Shop.IN.'), 'hello@shop.in');
  for (const bad of ['logo@2x.png', 'a@b.svg', 'you@example.com', 'name@domain.com', 'x@sentry.io', 'noreply@shop.in', 'no-reply@shop.in', 'abcdef0123456789abcdef01@wixpress.com', 'not an email', 'a@b']) assert.equal(cleanEmail(bad), '', bad);
  assert.equal(cfDecode(cfEncode('a.b@c.in')), 'a.b@c.in');
  assert.equal(cfDecode('zz'), '');
});
test('phone cleaning: country code, landlines, and numbers that are not phones', () => {
  assert.equal(cleanPhone('98765 43210'), '+919876543210');
  assert.equal(cleanPhone('+1 (415) 555-2671'), '+14155552671');
  assert.equal(cleanPhone('0044 20 7946 0958'), '+442079460958');
  assert.equal(cleanPhone('020 2567 8901'), '+912025678901', 'a 0-prefixed Indian landline');
  assert.equal(cleanPhone('4155552671', '1'), '+14155552671');
  for (const bad of ['2024 - 2025 1234', '1700000000', '5555555555', '12345', '+91 12345 67890', '123456789012345678', '']) assert.equal(cleanPhone(bad), null, bad);
});
test('the best email: own domain first, free mail last', () => {
  assert.equal(pickEmail(['x@gmail.com', 'info@clinic.in'], 'clinic.in'), 'info@clinic.in');
  assert.equal(pickEmail(['x@gmail.com', 'a@partner.com'], 'clinic.in'), 'a@partner.com');
  assert.equal(pickEmail(['x@gmail.com'], 'clinic.in'), 'x@gmail.com');
  assert.equal(pickEmail([], 'clinic.in'), '');
});
test('sites we never read are matched by host, not by substring', () => {
  for (const h of ['www.linkedin.com', 'in.linkedin.com', 'justdial.com', 'www.practo.com', 'maps.google.com', 'google.co.in', 'amazon.in', 'en.wikipedia.org', 'localhost', '']) assert.equal(blockedHost(h), true, h);
  for (const h of ['smiledental.in', 'notlinkedin.com', 'googleplex-dental.com', 'xray.example.org']) assert.equal(blockedHost(h), false, h);
  process.env.LEADSRC_BLOCK = 'smiledental.in'; assert.equal(blockedHost('www.smiledental.in'), true, 'the owner can add to the list'); delete process.env.LEADSRC_BLOCK;
});
test('robots.txt: the longest rule wins, grouped agents, wildcards, no file means allowed', () => {
  const r = (txt, p) => robotsAllows(txt, p);
  assert.equal(r(lines('User-agent: *', 'Disallow: /private', 'Allow: /private/ok'), '/private/x'), false);
  assert.equal(r(lines('User-agent: *', 'Disallow: /private', 'Allow: /private/ok'), '/private/ok/a'), true);
  assert.equal(r(lines('User-agent: googlebot', 'User-agent: *', 'Disallow: /'), '/'), false, 'a group with several agents');
  assert.equal(r(lines('User-agent: badbot', 'Disallow: /'), '/'), true, 'rules for another agent do not apply');
  assert.equal(r(lines('User-agent: *', 'Disallow: /*.pdf$'), '/a.pdf'), false);
  assert.equal(r(lines('User-agent: *', 'Disallow: /*.pdf$'), '/a.pdf.html'), true);
  assert.equal(r(lines('User-agent: *', 'Disallow:'), '/x'), true);
  assert.equal(r('', '/'), true);
});
test('queries and caps', () => {
  assert.deepEqual(queriesFor('dental clinics', 'Pune'), ['dental clinics Pune', 'dental clinics Pune contact us', 'dental clinics near Pune phone email']);
  assert.equal(clampLimit(1000), 25, 'never above 25'); assert.equal(clampLimit(5), 5); assert.equal(clampLimit('x'), 10); assert.equal(clampLimit(0), 10); assert.equal(clampLimit(-3), 10);
  process.env.LEADSRC_MAX_PER_SEARCH = '8'; assert.equal(clampLimit(25), 8, 'the server can lower the cap'); process.env.LEADSRC_MAX_PER_SEARCH = '500'; assert.equal(clampLimit(25), 25, 'but never raise it');
});

// ---------------------------------------------------------------- the search loop, on fake sites
const site = (name, tel, mail, extra = '') => `<html><head><title>${name}</title></head><body>${tel ? `<a href="tel:${tel}">call</a>` : ''}${mail ? `<a href="mailto:${mail}">mail</a>` : ''}${extra}</body></html>`;
function fakeWeb(pages, results) {
  const fetched = [];
  return {
    fetched,
    search: async () => results,
    readRaw: async (url) => { fetched.push(url); const b = pages[url]; return b == null ? { status: 404, body: '', url } : { status: 200, body: b, url }; },
  };
}
const R = (url) => ({ url, title: url });
const WEB = {
  'https://a.test/': site('A Clinic', '+919811111111', 'hi@a.test'),
  'https://b.test/': site('B Clinic', '', '', '<a href="/contact">Contact</a>'),
  'https://b.test/contact': site('B Clinic', '+919822222222', ''),
  'https://c.test/': site('C Clinic', '', ''), // nothing to find
  'https://d.test/': site('D Clinic', '+919833333333', 'd@d.test'),
  'https://d.test/robots.txt': lines('User-agent: *', 'Disallow: /'),
  'https://e.test/': site('E Clinic', '+919811111111', 'e@e.test'), // same phone as A
  'https://f.test/': site('F Clinic', '+919844444444', 'f@gmail.com'),
};
const RESULTS = ['https://www.justdial.com/x', 'https://www.linkedin.com/in/y', 'https://a.test/page', 'https://b.test/', 'https://c.test/', 'https://d.test/', 'https://e.test/', 'https://f.test/', 'https://a.test/other'].map(R);

test('search: reads owners\' own sites, skips directories, robots Disallow and empty sites, keeps the source page', async () => {
  const w = fakeWeb(WEB, RESULTS);
  const r = await runSearch({ what: 'dental clinics', where: 'Pune', limit: 25 }, w);
  assert.deepEqual(r.leads.map((l) => l.name).sort(), ['A Clinic', 'B Clinic', 'F Clinic'], 'A, B (phone from its contact page), F; C has nothing, D forbids robots, E repeats A\'s phone');
  const b = r.leads.find((l) => l.name === 'B Clinic');
  assert.equal(b.source, 'https://b.test/contact', 'the exact page the number came from'); assert.equal(b.phone, '+919822222222'); assert.equal(b.email, '');
  const f = r.leads.find((l) => l.name === 'F Clinic'); assert.equal(f.flag, 'freemail');
  assert.ok(!w.fetched.some((u) => /justdial|linkedin/.test(u)), 'directories and social sites are never fetched');
  assert.ok(!w.fetched.includes('https://d.test/'), 'a site that disallows robots is not read');
  assert.equal(r.note, 'no_more_sites');
  for (const l of r.leads) assert.ok(l.email || l.phone, 'every kept lead has a phone or an email');
});
test('search: the per-search cap stops it, and a lead the owner already has is not found again', async () => {
  const w = fakeWeb(WEB, RESULTS);
  const two = await runSearch({ what: 'x', where: 'y', limit: 2 }, w);
  assert.equal(two.leads.length, 2); assert.equal(two.note, 'reached_limit');
  const skip = await runSearch({ what: 'x', where: 'y', limit: 25, skip: (l) => l.phone === '+919811111111' }, fakeWeb(WEB, RESULTS));
  assert.ok(!skip.leads.some((l) => l.name === 'A Clinic'), 'skipped by the CRM check');
  const many = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`https://s${i}.test/`, site('S' + i, `+9198${String(10000000 + i)}`, '')]));
  const big = await runSearch({ what: 'x', where: 'y', limit: 1000 }, fakeWeb(many, Object.keys(many).map(R)));
  assert.equal(big.leads.length, 25, 'asking for 1000 returns at most 25');
});
test('search: time and page limits end it with what it has, and say why', async () => {
  let t = 0; const w = fakeWeb(WEB, RESULTS), slow = async (u, o) => { t += 30000; return w.readRaw(u, o); };
  const r = await runSearch({ what: 'x', where: 'y', limit: 25 }, { search: w.search, readRaw: slow, now: () => t, budgetMs: 45000, concurrency: 1 });
  assert.equal(r.note, 'time_up'); assert.ok(r.leads.length < 3);
  const p = await runSearch({ what: 'x', where: 'y', limit: 25 }, { ...fakeWeb(WEB, RESULTS), maxPages: 2, concurrency: 1 });
  assert.equal(p.note, 'page_cap'); assert.ok(p.pages <= 3);
});
test('search: an empty or failing search engine is reported as that, not as "no leads"', async () => {
  assert.equal((await runSearch({ what: 'x', where: 'y' }, { search: async () => [], readRaw: async () => ({ status: 404, body: '' }) })).note, 'search_empty');
  const f = await runSearch({ what: 'x', where: 'y' }, { search: async () => { throw new Error('answered 429'); }, readRaw: async () => ({ status: 404, body: '' }) });
  assert.equal(f.note, 'search_failed'); assert.match(f.error, /429/);
});

// ---------------------------------------------------------------- the quota
const T0 = Date.UTC(2026, 11, 15, 6), T1 = Date.UTC(2027, 0, 15, 6); // 15 Dec 2026, 15 Jan 2027
const walletRow = (st, owner, plan) => st.put(WALLET + owner, JSON.stringify({ ...newWallet(T0), plan }), T0);

test('quota (credits not enforced): a flat monthly cap, reservations, give-back and a new month', async () => {
  process.env.LEADSRC_MONTHLY = '30'; const st = memStore();
  const a = await reserve(st, 'u@x.com', 25, 'j1', T0); assert.equal(a.hold, 25);
  const b = await reserve(st, 'u@x.com', 25, 'j2', T0); assert.equal(b.hold, 5, 'only what is left after the first reservation');
  await assert.rejects(() => reserve(st, 'u@x.com', 25, 'j3', T0), (e) => e.status === 402 && e.code === 'lead_limit');
  await settle(st, 'u@x.com', 'j1', 10, T0); // the first search kept only 10: 15 come back
  assert.equal((await quotaView(st, 'u@x.com', T0)).left, 30 - 10 - 5);
  await settle(st, 'u@x.com', 'j2', 5, T0);
  assert.equal((await quotaView(st, 'u@x.com', T0)).monthly.used, 15);
  const v = await quotaView(st, 'u@x.com', T1); assert.equal(v.monthly.used, 0, 'a new month refills'); assert.equal(v.monthly.resetsOn, '1 February');
});
test('quota: two searches started at the same moment never overspend', async () => {
  process.env.LEADSRC_MONTHLY = '30'; process.env.LEADSRC_PER_DAY = '99'; const st = memStore();
  const out = await Promise.allSettled(Array.from({ length: 10 }, (_, i) => reserve(st, 'u@x.com', 25, 'j' + i, T0)));
  const held = out.filter((o) => o.status === 'fulfilled').reduce((s, o) => s + o.value.hold, 0);
  assert.equal(held, 30, 'exactly the 30 that exist');
  assert.ok(out.filter((o) => o.status === 'rejected').every((o) => o.reason.code === 'lead_limit'));
});
test('quota: searches a day, and a crashed search\'s reservation is released', async () => {
  process.env.LEADSRC_PER_DAY = '2'; process.env.LEADSRC_MONTHLY = '100'; const st = memStore();
  await reserve(st, 'u@x.com', 5, 'j1', T0); await reserve(st, 'u@x.com', 5, 'j2', T0);
  await assert.rejects(() => reserve(st, 'u@x.com', 5, 'j3', T0), (e) => e.status === 429 && e.code === 'daily_limit');
  assert.equal((await quotaView(st, 'u@x.com', T0)).left, 90, 'both holds count while they are fresh');
  const later = T0 + 11 * 60e3; assert.equal((await quotaView(st, 'u@x.com', later)).left, 100, 'after 10 minutes a hold that never settled is released');
  const next = T0 + 36 * 3600e3; await reserve(st, 'u@x.com', 5, 'j4', next); // the next day has a fresh search count
});
test('quota by plan: Free is a one-time trial of 20, Standard 200 a month, Agency 2,500 shared', async () => {
  process.env.CREDITS_ENFORCE = '1'; process.env.LEADSRC_PER_DAY = '99'; const st = memStore();
  await walletRow(st, 'free@x.com', 'free');
  let v = await quotaView(st, 'free@x.com', T0); assert.deepEqual([v.plan, v.trial.limit, v.monthly.limit, v.left], ['free', 20, 0, 20]);
  const f = await reserve(st, 'free@x.com', 25, 'f1', T0); assert.equal(f.hold, 20, 'a Free search cannot hold more than the trial');
  await settle(st, 'free@x.com', 'f1', 20, T0);
  v = await quotaView(st, 'free@x.com', T1); assert.equal(v.state, 'exhausted', 'the trial does not refill next month'); assert.match(v.message, /free lead trial/);
  await assert.rejects(() => reserve(st, 'free@x.com', 5, 'f2', T1), (e) => e.code === 'lead_limit' && /free lead trial/.test(e.message));

  await walletRow(st, 'std@x.com', 'standard');
  const s = await reserve(st, 'std@x.com', 25, 's1', T0); assert.equal(s.hold, 25);
  await settle(st, 'std@x.com', 's1', 25, T0); v = await quotaView(st, 'std@x.com', T0); assert.deepEqual([v.monthly.limit, v.monthly.used, v.left], [200, 25, 175]);
  assert.equal((await quotaView(st, 'std@x.com', T1)).left, 200, 'Standard refills on the 1st');

  await walletRow(st, 'boss@agency.com', 'agency');
  st.m.set('as_users', JSON.stringify({ 'client@agency.com': { kind: 'client', agency: 'boss@agency.com' } }));
  assert.equal((await quotaView(st, 'client@agency.com', T0)).monthly.limit, 2500);
  const c = await reserve(st, 'client@agency.com', 25, 'c1', T0); await settle(st, c.owner, 'c1', 25, T0);
  assert.equal(c.owner, 'boss@agency.com'); assert.equal((await quotaView(st, 'boss@agency.com', T0)).monthly.used, 25, 'the client\'s leads are counted on the agency owner\'s counter');
});

// ---------------------------------------------------------------- a whole search through startSearch
const ROW = (st, email) => JSON.parse(st.m.get('as_lsrc:' + email));
test('startSearch: stores the leads with their source, charges only what was kept, and gives the rest back', async () => {
  process.env.LEADSRC_MONTHLY = '100'; const st = memStore();
  const { job, done } = await startSearch({ st, email: 'o@x.com', what: 'dental clinics', where: 'Pune', limit: 25 }, fakeWeb(WEB, RESULTS));
  assert.equal(job.reserved, 25);
  const fin = await done;
  assert.equal(fin.found, 3); assert.equal(ROW(st, 'o@x.com').leads.length, 3); assert.equal(ROW(st, 'o@x.com').running, null);
  assert.ok(ROW(st, 'o@x.com').leads.every((l) => /^https:\/\//.test(l.source) && l.id.startsWith('ls_')));
  const q = await quotaView(st, 'o@x.com'); assert.equal(q.monthly.used, 3, 'three leads charged, not 25'); assert.equal(q.left, 97);
  // the same search again finds nothing new (those leads are stored), so it costs nothing
  const again = await (await startSearch({ st, email: 'o@x.com', what: 'dental clinics', where: 'Pune', limit: 25 }, fakeWeb(WEB, RESULTS))).done;
  assert.equal(again.found, 0); assert.equal((await quotaView(st, 'o@x.com')).monthly.used, 3);
});
test('startSearch: one search at a time, the CRM is checked, and a failed search costs nothing', async () => {
  process.env.LEADSRC_MONTHLY = '100'; process.env.LEADSRC_PER_DAY = '99'; const st = memStore();
  st.m.set('as_data:o@x.com', JSON.stringify({ agents: [{ kind: 'crm', db: { lead: [{ id: 1, first_name: 'A', phone: '+91 98111 11111' }] } }] }));
  let release; const gate = new Promise((r) => { release = r; });
  const slow = { ...fakeWeb(WEB, RESULTS) }; const inner = slow.readRaw; slow.readRaw = async (u, o) => { await gate; return inner(u, o); };
  const first = await startSearch({ st, email: 'o@x.com', what: 'dental clinics', where: 'Pune' }, slow);
  await assert.rejects(() => startSearch({ st, email: 'o@x.com', what: 'dental clinics', where: 'Goa' }, fakeWeb(WEB, RESULTS)), (e) => e.status === 409 && e.code === 'search_running');
  release(); const fin = await first.done;
  assert.ok(!fin.leads.some((l) => l.name === 'A Clinic'), 'A is already in the CRM by phone');
  const bad = await (await startSearch({ st, email: 'o@x.com', what: 'dental clinics', where: 'Goa' }, { search: async () => { throw new Error('boom'); }, readRaw: async () => ({ status: 404, body: '' }) })).done;
  assert.equal(bad.found, 0); assert.equal(ROW(st, 'o@x.com').running, null, 'a failed search frees the slot');
  assert.equal((await quotaView(st, 'o@x.com')).monthly.used, fin.found, 'and costs no leads');
  await assert.rejects(() => startSearch({ st, email: 'o@x.com', what: 'a', where: '' }, fakeWeb(WEB, RESULTS)), (e) => e.status === 400);
});
test('startSearch: an over-limit account is refused before anything is read, and the slot is freed', async () => {
  process.env.LEADSRC_MONTHLY = '2'; process.env.LEADSRC_PER_DAY = '99'; const st = memStore(); const w = fakeWeb(WEB, RESULTS);
  await (await startSearch({ st, email: 'o@x.com', what: 'dental clinics', where: 'Pune', limit: 25 }, w)).done; // holds 2 and keeps 2
  const n = w.fetched.length;
  await assert.rejects(() => startSearch({ st, email: 'o@x.com', what: 'dental clinics', where: 'Goa', limit: 25 }, w), (e) => e.status === 402 && e.code === 'lead_limit');
  assert.equal(w.fetched.length, n, 'nothing was fetched'); assert.equal(ROW(st, 'o@x.com').running, null);
});

test('the answer Chief gets: the leads, what was not done, and what is left; a refused search says why', async () => {
  process.env.LEADSRC_MONTHLY = '4'; process.env.LEADSRC_PER_DAY = '99'; const st = memStore();
  const t = await chiefSearch({ st, email: 'o@x.com', input: { what: 'dental clinics', where: 'Pune', limit: 25 } }, fakeWeb(WEB, RESULTS));
  assert.ok(t.startsWith('Lead search "dental clinics in Pune": 3 leads found (limit 25)'), t.slice(0, 80));
  assert.ok(t.includes('A Clinic · hi@a.test · +919811111111 · https://a.test'), 'a lead line: name, email, phone, site');
  assert.ok(t.includes('Nothing was sent to anyone') && t.includes('1 lead left this month'));
  const none = await chiefSearch({ st, email: 'o@x.com', input: { what: 'dental clinics', where: 'Pune', limit: 1 } }, fakeWeb({}, []));
  assert.match(none, /The search engine returned nothing/);
  process.env.LEADSRC_MONTHLY = '3';
  assert.ok((await chiefSearch({ st, email: 'o@x.com', input: { what: 'dental clinics', where: 'Goa' } }, fakeWeb(WEB, RESULTS))).startsWith('Lead search not started: Monthly lead limit reached (3)'));
  assert.ok((await chiefSearch({ st, email: 'o@x.com', input: { what: 'x' } }, fakeWeb(WEB, RESULTS))).startsWith('Lead search not started: Say what kind of business'));
});

test('on a serverless host the search budget is shorter, and a chat search is shorter still', async () => {
  const keep = process.env.VERCEL; process.env.VERCEL = '1';
  try {
    assert.equal(limits().budgetMs, 35000, 'the tab search ends well inside the 60 s function limit');
    process.env.LEADSRC_MONTHLY = '100'; process.env.LEADSRC_PER_DAY = '99';
    let t = 0; const w = fakeWeb(WEB, RESULTS), slow = { search: w.search, now: () => t, concurrency: 1, readRaw: async (u, o) => { t += 2500; return w.readRaw(u, o); } };
    const text = await chiefSearch({ st: memStore(), email: 'o@x.com', input: { what: 'dental clinics', where: 'Pune', limit: 25 } }, slow);
    assert.ok(text.includes('time limit for one search was reached'), 'a chat search stops at 20 s there: ' + text.slice(0, 160));
    delete process.env.VERCEL; t = 0;
    const local = await chiefSearch({ st: memStore(), email: 'o@x.com', input: { what: 'dental clinics', where: 'Pune', limit: 25 } }, { ...slow, now: () => t });
    assert.ok(!local.includes('time limit for one search was reached'), 'but a local server keeps the full 45 s');
  } finally { if (keep === undefined) delete process.env.VERCEL; else process.env.VERCEL = keep; }
});
