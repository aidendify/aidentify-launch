// LSR-1.4: Chief and the Lead Sourcing agent can run a search from chat (tool source_leads), inside the same limits as the tab.
// The mock AI turns "[[mock:source_leads {...}]]" into a real tool call; LEADSRC_STUB stands in for the web (40 business sites).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.mjs';

const PW = 'Correct-Horse-42!';
const PAGES = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`https://biz${i}.test/`, `<html><head><title>Biz ${i}</title></head><body><a href="tel:+9198100${String(10000 + i)}">call</a></body></html>`]));
const STUB = JSON.stringify({ results: Object.keys(PAGES).map((url) => ({ url, title: url })), pages: PAGES });
const agent = (id, kind, name) => ({ id, kind, name, status: 'active', d: name, n: 0, r: null, group: 'work', sched: 'On demand', version: 1 });

let srv;
before(async () => { srv = await startServer({ RATE_LIMIT: 'off', AI_PROVIDER: 'mock', AI_MOCK: 'on', LEADSRC_STUB: STUB, LEADSRC_MONTHLY: '30', LEADSRC_PER_DAY: '20' }); });
after(async () => { await srv.stop(); });

async function account(email, agents) {
  const tok = (await srv.api('/api/auth/signup', { email, name: 'N', password: PW })).d.token;
  await fetch(srv.base + '/api/kv', { method: 'PUT', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tok }, body: JSON.stringify({ k: 'as_data:' + email, v: JSON.stringify({ agents, feed: [], tasks: [], nid: 10, wp: { convs: [], cur: null, profile: { business: 'Acme' } } }) }) });
  return tok;
}
const chat = (tok, message, agent_id) => srv.api('/api/workplace/chat', { message, ...(agent_id != null ? { agent_id } : {}) }, tok);
const state = async (tok) => (await srv.api('/api/leadsrc', undefined, tok)).d;
const call = (o) => `[[mock:source_leads ${JSON.stringify(o)}]]`;

test('Chief runs a search from chat: capped at 25, saved in the tab, counted against the month', async () => {
  const tok = await account('chief@mybiz.test', []);
  const r = await chat(tok, call({ what: 'dental clinics', where: 'Pune', limit: 2000 }));
  assert.equal(r.status, 200, JSON.stringify(r.d).slice(0, 300));
  assert.match(JSON.stringify(r.d), /25 leads found/, 'asking for 2000 gives 25');
  const s = await state(tok);
  assert.equal(s.leads.length, 25); assert.equal(s.quota.monthly.used, 25); assert.equal(s.quota.left, 5);
  assert.ok(s.leads.every((l) => l.phone && /^https:\/\/biz\d+\.test\/$/.test(l.source)), 'each with a phone and its source page');
  assert.deepEqual(r.d.steps.map((x) => x.t), ['Looking for leads: dental clinics in Pune'], 'the chat shows what it is doing');
  assert.equal(s.jobs[0].what, 'dental clinics');

  // the month has 5 leads left: the next search is held to 5, and the one after is refused in plain words
  const r2 = await chat(tok, call({ what: 'dental clinics', where: 'Goa', limit: 25 }));
  assert.match(JSON.stringify(r2.d), /5 leads found/); assert.equal((await state(tok)).leads.length, 30);
  const r3 = await chat(tok, call({ what: 'dental clinics', where: 'Goa', limit: 25 }));
  assert.match(JSON.stringify(r3.d), /Lead search not started: Monthly lead limit reached \(30\)/);
  assert.equal((await state(tok)).leads.length, 30, 'nothing more was stored');
});
test('the Lead Sourcing agent has the tool; another agent type does not', async () => {
  const tok = await account('agents@mybiz.test', [agent(1, 'leadsourcing', 'Lead Sourcing Agent'), agent(2, 'research', 'Research Agent')]);
  const other = await chat(tok, call({ what: 'dental clinics', where: 'Pune', limit: 5 }), 2);
  assert.equal(other.status, 200); assert.equal((await state(tok)).leads.length, 0, 'a Research agent cannot start a lead search');
  const mine = await chat(tok, call({ what: 'dental clinics', where: 'Pune', limit: 5 }), 1);
  assert.equal(mine.status, 200, JSON.stringify(mine.d).slice(0, 300)); assert.match(JSON.stringify(mine.d), /5 leads found/);
  assert.equal((await state(tok)).leads.length, 5);
});
test('a second account has its own limit', async () => {
  const tok = await account('second@mybiz.test', []);
  const s = await state(tok); assert.equal(s.quota.monthly.used, 0); assert.equal(s.quota.left, 30);
});
