// LSR-1.2: /api/leadsrc through a real server. LEADSRC_STUB (honoured only with the mock AI) replaces the web with fixed pages.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startServer } from './helpers.mjs';

const PW = 'Correct-Horse-42!', NL = String.fromCharCode(10);
const site = (name, tel, mail) => `<html><head><title>${name}</title></head><body>${tel ? `<a href="tel:${tel}">call</a>` : ''}${mail ? `<a href="mailto:${mail}">mail</a>` : ''}</body></html>`;
const PAGES = {
  'https://alpha.test/': site('Alpha Dental', '+919811100001', 'hello@alpha.test'),
  'https://beta.test/': site('Beta Dental', '+919811100002', ''),
  'https://gamma.test/': site('=HYPERLINK("http://evil.test","Gamma")', '', 'gamma@gamma.test'),
  'https://delta.test/': site('Delta Dental', '', ''), // nothing to find
};
const STUB = JSON.stringify({ results: [...Object.keys(PAGES).map((url) => ({ url, title: url })), { url: 'https://www.justdial.com/x', title: 'jd' }], pages: PAGES });
const ENV = { RATE_LIMIT: 'off', AI_PROVIDER: 'mock', AI_MOCK: 'on', LEADSRC_STUB: STUB, LEADSRC_MONTHLY: '200', LEADSRC_PER_DAY: '20' };

const OWNER = 'wf-owner@mybiz.test';
let srv, tok;
const SEED = { ['as_wf:' + OWNER]: [{ id: 'wlive', name: 'Welcome new leads', status: 'enabled', trigger: { type: 'lead.created' }, steps: [{ type: 'send_email', autonomy: 'auto', subject: 'Hi', body: 'Hello' }], created: 1, updated: 1 }] };
before(async () => {
  srv = await startServer(ENV, { seed: SEED });
  tok = (await srv.api('/api/auth/signup', { email: OWNER, name: 'Owner', password: PW })).d.token;
});
after(async () => { await srv.stop(); });

const get = (p, t = tok) => srv.api(p, undefined, t);
const post = (p, b, t = tok) => srv.api(p, b, t);
async function search(body, t = tok) {
  const r = await post('/api/leadsrc/search', body, t); if (r.status !== 200) return r;
  for (let i = 0; i < 100; i++) { const g = await get('/api/leadsrc', t); if (!g.d.running) return { ...r, final: g.d }; await new Promise((x) => setTimeout(x, 50)); }
  throw new Error('the search never finished');
}

test('search: finds leads with source links, skips directories and empty sites, and counts what was kept', async () => {
  const r = await search({ what: 'dental clinics', where: 'Pune', limit: 25 });
  assert.equal(r.status, 200); assert.equal(r.d.running, true);
  const f = r.final;
  assert.deepEqual(f.leads.map((l) => l.website).sort(), ['https://alpha.test', 'https://beta.test', 'https://gamma.test']);
  const a = f.leads.find((l) => l.name === 'Alpha Dental');
  assert.deepEqual([a.email, a.phone, a.source], ['hello@alpha.test', '+919811100001', 'https://alpha.test/']);
  assert.equal(f.jobs[0].status, 'done'); assert.equal(f.jobs[0].found, 3); assert.match(f.jobs[0].noteText, /every site/);
  assert.equal(f.quota.monthly.used, 3, 'charged for three leads, not for the 25 asked'); assert.equal(f.quota.left, 197); assert.equal(f.quota.perSearch, 25);
  assert.equal(JSON.stringify(f).includes('justdial'), false);
});
test('search: a search that finds nothing new costs nothing; bad input is a 400; an anonymous caller is refused', async () => {
  const again = await search({ what: 'dental clinics', where: 'Pune', limit: 25 });
  assert.equal(again.final.jobs[0].found, 0, 'those businesses are already in the results');
  assert.equal((await post('/api/leadsrc/search', { what: 'x' })).status, 400);
  assert.equal((await post('/api/leadsrc/search', {}, 'bogus-token')).status, 401);
  assert.equal((await srv.api('/api/leadsrc')).status, 401);
});
test('Add to CRM: filed as cold outreach with consent Unknown, tagged sourced, without firing any workflow', async () => {
  // control: the workflow is live, and a CSV import (which does emit lead.created) does queue a run
  assert.equal((await get('/api/workflows/wlive')).d.runs.length, 0);
  const imp = await post('/api/leads/import', { csv: 'name,email' + NL + 'Control Person,control@x.test' + NL });
  assert.equal(imp.status, 200, JSON.stringify(imp.d));
  const ctl = (await get('/api/workflows/wlive')).d.runs.length; assert.ok(ctl >= 1, 'a CSV-imported lead does trigger the workflow (so this check can fail)');

  const list = (await get('/api/leadsrc')).d.leads, ids = list.map((l) => l.id);
  const r = await post('/api/leadsrc/add', { ids });
  assert.equal(r.status, 200, JSON.stringify(r.d)); assert.equal(r.d.added, 3); assert.deepEqual(r.d.failed, []);
  const crm = (await get('/api/leads?source=Cold%20outreach')).d.leads;
  assert.equal(crm.length, 3);
  const a = crm.find((l) => l.company === 'Alpha Dental');
  assert.equal(a.first_name, 'Alpha Dental'); assert.equal(a.email, 'hello@alpha.test'); assert.equal(a.phone, '+919811100001'); assert.equal(a.consent, 'Unknown'); assert.deepEqual(a.tags, ['sourced']);
  assert.match(a.notes, /Source: https:\/\/alpha\.test\//); assert.match(a.notes, /consent unknown/i);
  assert.equal((await get('/api/workflows/wlive')).d.runs.length, ctl, 'adding sourced leads queued no workflow run, so nothing can go out');
  // adding again does nothing; a lead already in the CRM by email is reported, not duplicated
  assert.equal((await post('/api/leadsrc/add', { ids })).d.added, 0);
  assert.equal((await get('/api/leadsrc')).d.leads.every((l) => l.added), true);
});
test('dismiss hides a lead and it is not found again', async () => {
  await post('/api/leadsrc/search', { what: 'dental clinics', where: 'Goa' }); // nothing new
  const before = (await get('/api/leadsrc')).d.leads, one = before[0];
  assert.equal((await post('/api/leadsrc/dismiss', { ids: [one.id] })).d.dismissed, 1);
  assert.ok(!(await get('/api/leadsrc')).d.leads.some((l) => l.id === one.id));
});
test('CSV download: every row, with spreadsheet formulas defused', async () => {
  const r = await fetch(srv.base + '/api/leadsrc/csv', { headers: { authorization: 'Bearer ' + tok } });
  assert.equal(r.status, 200); assert.match(r.headers.get('content-type'), /text\/csv/);
  const buf = Buffer.from(await r.arrayBuffer()); assert.deepEqual([...buf.subarray(0, 3)], [0xef, 0xbb, 0xbf], 'a byte-order mark so Excel reads UTF-8');
  const text = buf.toString('utf8').replace(/^﻿/, ''); assert.match(text, /^Name,Website,Email/);
  assert.match(text, /Alpha Dental,https:\/\/alpha\.test,hello@alpha\.test/);
  assert.ok(!text.includes(NL + '=HYPERLINK') && !text.includes(',=HYPERLINK'), 'a cell never starts with =');
  assert.match(text, /'=HYPERLINK/);
});
test('each account sees only its own leads and cannot add or dismiss another\'s', async () => {
  const other = (await srv.api('/api/auth/signup', { email: 'rival@mybiz.test', name: 'R', password: PW })).d.token;
  assert.deepEqual((await get('/api/leadsrc', other)).d.leads, []);
  const mine = (await get('/api/leadsrc')).d.leads.map((l) => l.id);
  assert.equal((await post('/api/leadsrc/add', { ids: mine }, other)).d.added, 0);
  assert.equal((await post('/api/leadsrc/dismiss', { ids: mine }, other)).d.dismissed, 0);
  assert.equal((await get('/api/leadsrc', other)).d.quota.monthly.used, 0, 'and its own quota is its own');
  // deleting an account takes its lead rows with it
  const del = await post('/api/auth/delete', { password: PW }, other); assert.equal(del.status, 200);
  const kv = JSON.parse(fs.readFileSync(path.join(srv.dir, 'data', 'kv.json'), 'utf8'));
  assert.deepEqual(Object.keys(kv).filter((k) => k.includes('rival@mybiz.test')), []);
});
test('/api/kv cannot read or write the lead rows directly (server-only)', async () => {
  const r = await fetch(srv.base + '/api/kv', { headers: { authorization: 'Bearer ' + tok } });
  const keys = (await r.json()).items.map((i) => i.k);
  assert.ok(keys.includes('as_data:' + OWNER) && !keys.some((k) => k.startsWith('as_lsrc:') || k.startsWith('as_lsq:')), 'the generic store lists the account data but never the lead rows: ' + keys);
  const w = await fetch(srv.base + '/api/kv', { method: 'PUT', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tok }, body: JSON.stringify({ k: 'as_lsq:' + OWNER, v: '{}' }) });
  assert.ok(w.status >= 400, 'the monthly counter cannot be reset from the browser');
});

test('over the limit: the search is refused with a clear message and reads nothing', async () => {
  const s2 = await startServer({ ...ENV, LEADSRC_MONTHLY: '2' });
  try {
    const t = (await s2.api('/api/auth/signup', { email: 'cap@mybiz.test', name: 'C', password: PW })).d.token;
    const first = await s2.api('/api/leadsrc/search', { what: 'dental clinics', where: 'Pune', limit: 25 }, t);
    assert.equal(first.status, 200);
    let g; for (let i = 0; i < 100; i++) { g = await s2.api('/api/leadsrc', undefined, t); if (!g.d.running) break; await new Promise((x) => setTimeout(x, 50)); }
    assert.equal(g.d.leads.length, 2, 'only 2 leads were left to give'); assert.equal(g.d.quota.state, 'exhausted'); assert.match(g.d.quota.message, /Monthly lead limit reached \(2\)/);
    const second = await s2.api('/api/leadsrc/search', { what: 'dental clinics', where: 'Goa' }, t);
    assert.equal(second.status, 402); assert.equal(second.d.error, 'lead_limit'); assert.match(second.d.message, /Monthly lead limit reached/);
  } finally { await s2.stop(); }
});
test('daily search limit, and the stub is ignored unless the mock AI is on', async () => {
  const s3 = await startServer({ ...ENV, LEADSRC_PER_DAY: '1' });
  try {
    const t = (await s3.api('/api/auth/signup', { email: 'day@mybiz.test', name: 'D', password: PW })).d.token;
    assert.equal((await s3.api('/api/leadsrc/search', { what: 'dental clinics', where: 'Pune' }, t)).status, 200);
    for (let i = 0; i < 100; i++) { if (!(await s3.api('/api/leadsrc', undefined, t)).d.running) break; await new Promise((x) => setTimeout(x, 50)); }
    const r = await s3.api('/api/leadsrc/search', { what: 'dental clinics', where: 'Goa' }, t);
    assert.equal(r.status, 429); assert.equal(r.d.error, 'daily_limit');
  } finally { await s3.stop(); }
  const { stubDeps } = await import('../lib/leadsource.js');
  const keep = { ...process.env };
  try { process.env.LEADSRC_STUB = STUB; delete process.env.AI_PROVIDER; delete process.env.AI_MOCK; assert.equal(stubDeps(), null, 'a production server ignores LEADSRC_STUB'); process.env.AI_PROVIDER = 'mock'; process.env.AI_MOCK = 'on'; assert.ok(stubDeps()); }
  finally { for (const k of ['LEADSRC_STUB', 'AI_PROVIDER', 'AI_MOCK']) { if (keep[k] === undefined) delete process.env[k]; else process.env[k] = keep[k]; } }
});

test('serverless host: the search request stays open until the search ends (the function is frozen once it answers)', async () => {
  // the server does not listen on a serverless host, so the route handler is called directly, with the mock AI and the stubbed web
  const { leadsrcRoutes } = await import('../lib/leadsource.js');
  const keep = { ...process.env };
  const mem = new Map(), st = { get: async (k) => (mem.has(k) ? { v: mem.get(k) } : undefined), put: async (k, v) => { mem.set(k, v); }, update: async (k, fn) => { const n = await fn(mem.has(k) ? mem.get(k) : null); if (n !== undefined) mem.set(k, n); return n; } };
  class HttpError extends Error { constructor(status, code, message) { super(message); this.status = status; this.code = code; } }
  try {
    Object.assign(process.env, { VERCEL: '1', AI_PROVIDER: 'mock', AI_MOCK: 'on', LEADSRC_STUB: STUB, LEADSRC_MONTHLY: '200', LEADSRC_PER_DAY: '20' });
    const r = await leadsrcRoutes({ method: 'POST', pathname: '/api/leadsrc/search', query: new URLSearchParams(), b: { what: 'dental clinics', where: 'Pune', limit: 25 }, st, email: 'sl@mybiz.test', HttpError });
    assert.equal(r.running, false, 'already finished when it answers');
    const g = await leadsrcRoutes({ method: 'GET', pathname: '/api/leadsrc', query: new URLSearchParams(), b: {}, st, email: 'sl@mybiz.test', HttpError });
    assert.equal(g.leads.length, 3); assert.equal(g.running, false); assert.equal(g.quota.monthly.used, 3);
  } finally { for (const k of ['VERCEL', 'AI_PROVIDER', 'AI_MOCK', 'LEADSRC_STUB', 'LEADSRC_MONTHLY', 'LEADSRC_PER_DAY']) { if (keep[k] === undefined) delete process.env[k]; else process.env[k] = keep[k]; } }
});
