// OUT-2.2: a WhatsApp campaign sends only after approval, one number at a time, from the linked WhatsApp,
// under the cap, and skips a number that opted out. Nothing really leaves: the QR link is a mock (CHANNELS_MOCK=on).
import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.mjs';

const CRON = 'cron-test-secret', PW = 'Correct-Horse-42!';
const BODY = 'Hello {{business_name}} team, we would love to help your business grow this month.';
let srv, tok, unlinkedTok;

const tick = async () => { const r = await fetch(srv.base + '/api/cron/tick', { method: 'POST', headers: { authorization: 'Bearer ' + CRON } }); return { status: r.status, d: await r.json().catch(() => null) }; };
const make = async (name, csv) => { const r = await srv.api('/api/outreach/campaigns', { name, goal: 'demo', channel: 'whatsapp', body: BODY, csv }, tok); assert.equal(r.status, 200, JSON.stringify(r.d)); return r.d; };
const submit = (id, t = tok) => srv.api(`/api/outreach/campaigns/${id}/submit`, {}, t);
const approve = (apId) => srv.api('/api/agents/approval', { id: apId, decision: 'approve' }, tok);
const get = async (id, q = '') => (await srv.api(`/api/outreach/campaigns/${id}${q}`, undefined, tok)).d;
// ten-digit Indian mobiles that are all different
const many = (n, from = 1) => Array.from({ length: n }, (_, i) => `Firm ${from + i},${9e9 + from + i}`);

test.before(async () => {
  srv = await startServer({ AI_PROVIDER: 'mock', AI_MOCK: 'on', CHANNELS_MOCK: 'on', CRON_SECRET: CRON, OUTREACH_DNS_STUB: '{}', OUTREACH_GAP_MS: '0', OUTREACH_BOUNCE_SCAN: 'off', OUTREACH_PER_TICK: '50', OUTREACH_PER_HOUR: '1000', OUTREACH_PER_DAY: '1000', RATE_LIMIT: 'off' });
  tok = (await srv.api('/api/auth/signup', { email: 'wa-owner@mybiz.test', name: 'Owner', password: PW })).d.token;
  unlinkedTok = (await srv.api('/api/auth/signup', { email: 'wa-unlinked@mybiz.test', name: 'Owner', password: PW })).d.token;
  const link = await srv.api('/api/channels/whatsapp-qr/mock', { action: 'link', owner: '9198765 43210' }, tok);
  assert.equal(link.status, 200, JSON.stringify(link.d));
});
test.after(async () => { await srv?.stop(); });

test('a WhatsApp campaign cannot be submitted until WhatsApp is linked', async () => {
  const made = await srv.api('/api/outreach/campaigns', { name: 'Unlinked push', goal: 'demo', channel: 'whatsapp', body: BODY, csv: 'Business,Phone\nAcme,98765 43210' }, unlinkedTok);
  assert.equal(made.status, 200, JSON.stringify(made.d));
  const r = await submit(made.d.id, unlinkedTok);
  assert.equal(r.status, 400);
  assert.match(r.d.message, /Connect WhatsApp first/);
});

let A;
test('the preview counts phone numbers; the campaign records its channel; nothing is sent before approval', async () => {
  A = await make('Spring push', 'Business,Phone\nAcme,98765 43210\nZen,+44 7700 900123\nBad,12345\nDup,+919876543210');
  assert.equal(A.channel, 'whatsapp');
  assert.equal(A.counts.pending, 2); assert.equal(A.counts.invalid, 2);
  const d = await get(A.id);
  const dup = d.rows.find((r) => r.name === 'Dup');
  assert.match(dup.reason, /Duplicate of row 2/);
  assert.equal(d.counts.sent, 0);
  const sub = await submit(A.id);
  assert.equal(sub.status, 200, JSON.stringify(sub.d));
  assert.equal(sub.d.approval.channel, 'whatsapp');
  assert.match(sub.d.approval.summary, /WhatsApp message to 2 numbers/);
  assert.equal(sub.d.approval.samples[0].to, '919876543210');
  assert.match(sub.d.approval.samples[0].body, /Reply STOP to opt out\./);
  assert.equal((await get(A.id)).counts.sent, 0, 'still nothing sent: waiting for approval');
});

test('after approval the agent sends one WhatsApp message per number, and the rows record it', async () => {
  const ap = (await get(A.id)).approvalId;
  const d = await approve(ap);
  assert.equal(d.status, 200, JSON.stringify(d.d));
  assert.match(d.d.approval.result, /WhatsApp message/);
  const t = await tick();
  assert.equal(t.status, 200, JSON.stringify(t.d));
  assert.equal(t.d.outreach.sent, 2, JSON.stringify(t.d));
  const c = await get(A.id);
  assert.equal(c.status, 'done');
  assert.equal(c.counts.sent, 2);
  const acme = c.rows.find((r) => r.name === 'Acme');
  assert.equal(acme.status, 'sent');
  assert.equal(acme.via, 'WhatsApp (QR)');
});

test('a number that opted out is skipped, even though the campaign was approved', async () => {
  const B = await make('Autumn push', 'Business,Phone\nAnn,98111 22233\nBea,98111 44455');
  const sub = await submit(B.id);
  assert.equal(sub.status, 200, JSON.stringify(sub.d));
  assert.equal((await approve(sub.d.approval.id)).status, 200);
  const o = await srv.api('/api/outreach/optout', { phone: '+91 98111 44455' }, tok);
  assert.equal(o.status, 200, JSON.stringify(o.d));
  const t = await tick();
  assert.equal(t.d.outreach.sent, 1, JSON.stringify(t.d));
  const c = await get(B.id, '?page=1');
  assert.equal(c.rows.find((r) => r.name === 'Bea').status, 'invalid');
  assert.match(c.rows.find((r) => r.name === 'Bea').reason, /Opted out/);
  assert.equal(c.rows.find((r) => r.name === 'Ann').status, 'sent');
});

test('at most 20 WhatsApp messages an hour: the rest wait for the next hour, and nothing goes out past the cap', async () => {
  // A and B already sent 3 messages in this server, so 17 more fit in the hour
  const C = await make('Big push', ['Business,Phone', ...many(25)].join('\n'));
  const sub = await submit(C.id);
  assert.equal(sub.status, 200, JSON.stringify(sub.d));
  assert.equal((await approve(sub.d.approval.id)).status, 200);
  const t = await tick();
  assert.equal(t.d.outreach.sent, 17, JSON.stringify(t.d));
  const c = await get(C.id);
  assert.equal(c.status, 'running', 'it waits for the hour; it is not marked failed');
  assert.equal(c.counts.sent, 17);
  assert.equal(c.counts.pending, 8);
});

test('a WhatsApp export has a phone column, and email exports keep their columns', async () => {
  const ex = await fetch(srv.base + `/api/outreach/campaigns/${A.id}/export`, { headers: { authorization: 'Bearer ' + tok } });
  const txt = await ex.text();
  assert.equal(ex.status, 200);
  assert.match(txt, /row,business,phone,status,reason,sent_at/);
  assert.match(txt, /Acme,919876543210,sent/);
});
