// INBOX-6: a conversation waiting on us too long is flagged; a customer who asked, got our answer and went quiet is
// nudged once a day (up to 3 times), always through the approval queue, never for opted-out or closed conversations.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.mjs';
import * as IX from '../lib/inbox.js';

const PW = 'Tr1ckyHorse#Blue92';
const req = async (s, method, p, body, token, headers = {}) => { const r = await fetch(s.base + p, { method, headers: { 'content-type': 'application/json', ...headers, ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) }); let d = null; try { d = await r.json(); } catch { /* not json */ } return { status: r.status, d }; };
const T0 = Date.parse('2026-12-08T10:00:00Z'), MIN = 60e3, H = 3600e3;
const iso = (ms) => new Date(ms).toISOString();
const item = (o) => ({ id: 1, key: 'Instagram:c1', network: 'Instagram', kind: 'reply', cid: 'c1', post: 'p', author: '@ravi', authorName: 'Ravi', text: 'Price?', draft: 'Hi', lead: true, phone: '', status: 'pending', result: '', at: iso(T0), ...o });
const base = (o = {}) => ({ role: 'marketing', enquiries: [], leads: [], patients: [], drafts: [], engage: { items: [] }, waThreads: {}, waTriage: [], ...o });
// a WhatsApp conversation: the customer asked, we answered at +10 min
const wa = (o = {}) => base({
  enquiries: [{ id: 1, name: 'Asha Rao', phone: '9876511111' }],
  waThreads: { 919876511111: [{ dir: 'in', text: 'How much is the SEO audit?', at: iso(T0) }, { dir: 'out', text: 'It is ₹8,000.', at: iso(T0 + 10 * MIN) }] },
  inbox: { meta: { 'wa:9876511111': { intent: 'price' } }, audit: [], settings: {} }, ...o });
const KEY = 'wa:9876511111';

test('the limit: default 1 hour, the owner can change it within bounds, and a conversation is overdue only while it waits on us', () => {
  assert.equal(IX.settingsOf({}).slaMinutes, 60);
  assert.equal(IX.settingsOf({ inbox: { settings: { slaMinutes: 5 } } }).slaMinutes, 60, 'too small: the default');
  assert.equal(IX.settingsOf({ inbox: { settings: { slaMinutes: 'x' } } }).slaMinutes, 60);
  const c = base({ engage: { items: [item()] } });
  assert.equal(IX.socialInbox(c, T0 + 59 * MIN).threads[0].overdue, false);
  let v = IX.socialInbox(c, T0 + 61 * MIN);
  assert.equal(v.threads[0].overdue, true); assert.equal(v.summary.overdue, 1); assert.equal(v.summary.slaMinutes, 60);
  for (const bad of [14, 4321, 'abc', null, NaN]) assert.throws(() => IX.setSla(c, bad), (e) => e.status === 400 && e.code === 'bad_sla', String(bad));
  IX.setSla(c, 120);
  assert.equal(IX.socialInbox(c, T0 + 61 * MIN).threads[0].overdue, false, 'a longer limit');
  assert.equal(IX.socialInbox(c, T0 + 121 * MIN).summary.overdue, 1);
  assert.equal(c.inbox.audit[0].action, 'sla');
  // not overdue once we answered, or when closed
  const sent = base({ engage: { items: [item({ status: 'sent', sentAt: T0 + 5 * MIN })] } });
  assert.equal(IX.socialInbox(sent, T0 + 5 * H).summary.overdue, 0, 'waiting on the customer is not our delay');
  IX.setClosed(c, 'c:instagram:@ravi', true, T0 + 130 * MIN);
  assert.equal(IX.socialInbox(c, T0 + 5 * H).summary.overdue, 0, 'closed');
});

test('nudge: only after 24 hours of silence, only for a buying question we answered, one per day, at most 3', () => {
  const c = wa();
  assert.deepEqual(IX.nudgeDue(c, T0 + 10 * MIN + 23 * H), [], 'not yet 24 hours');
  const due = IX.nudgeDue(c, T0 + 10 * MIN + 25 * H);
  assert.equal(due.length, 1); assert.equal(due[0].key, KEY); assert.equal(due[0].phone, '919876511111'); assert.equal(due[0].count, 0);
  // already nudged 5 hours ago (declined or pending): wait out the day
  const n1 = wa({ drafts: [{ id: 1, source: 'inbox', nudge: 1, threadKey: KEY, status: 'rejected', at: T0 + 10 * MIN + 25 * H }] });
  assert.deepEqual(IX.nudgeDue(n1, T0 + 10 * MIN + 30 * H), [], 'one a day');
  assert.equal(IX.nudgeDue(n1, T0 + 10 * MIN + 50 * H).length, 1, 'the next day: a second');
  // three already: stop
  const n3 = wa({ drafts: [1, 2, 3].map((i) => ({ id: i, source: 'inbox', nudge: i, threadKey: KEY, status: 'approved', at: T0 + 10 * MIN + i * 25 * H })) });
  assert.deepEqual(IX.nudgeDue(n3, T0 + 10 * MIN + 200 * H), [], 'three unanswered: no more');
  assert.equal(IX.socialInbox(n3, T0 + 200 * H).threads[0].nudges, 3);
  // the customer writes again: the count starts over
  n3.waThreads[919876511111].push({ dir: 'in', text: 'ok tell me more', at: iso(T0 + 100 * H) }, { dir: 'out', text: 'Sure', at: iso(T0 + 100 * H + MIN) });
  assert.equal(IX.nudgeDue(n3, T0 + 130 * H).length, 1, 'a new silence, a new count');
  // a draft is already waiting for the owner
  const waiting = wa({ drafts: [{ id: 9, source: 'inbox', nudge: 1, threadKey: KEY, status: 'pending', at: T0 + 10 * MIN + 25 * H, body: 'x', approvalId: 'a' }] });
  assert.deepEqual(IX.nudgeDue(waiting, T0 + 10 * MIN + 60 * H), []);
});

test('nudge: never for closed, unplaced, not-a-question or unknown-number threads, or when the customer is the one who spoke last', () => {
  const at = T0 + 10 * MIN + 30 * H;
  const closed = wa(); IX.setClosed(closed, KEY, true, T0 + 11 * MIN); assert.deepEqual(IX.nudgeDue(closed, at), []);
  for (const intent of ['thanks', 'other', 'complaint', 'spam', 'optout', '']) assert.deepEqual(IX.nudgeDue(wa({ inbox: { meta: { [KEY]: { intent } }, audit: [], settings: {} } }), at), [], intent || 'no intent');
  const spoke = wa(); spoke.waThreads[919876511111].push({ dir: 'in', text: 'hello?', at: iso(T0 + 11 * MIN) });
  assert.deepEqual(IX.nudgeDue(spoke, at), [], 'waiting on us, not on the customer');
  const card = base({ waTriage: [{ id: 'z', phone: '919000011111', name: 'New', preview: 'price?', at: iso(T0) }], inbox: { meta: { 'wa:9000011111': { intent: 'price' } }, audit: [], settings: {} } });
  assert.deepEqual(IX.nudgeDue(card, at), [], 'an unaccepted number gets nothing');
  // comment threads are chased by the engage follow-up, not here
  const cm = base({ engage: { items: [item({ status: 'sent', sentAt: T0 + MIN })] }, inbox: { meta: { 'c:instagram:@ravi': { intent: 'price' } }, audit: [], settings: {} } });
  assert.deepEqual(IX.nudgeDue(cm, at), []);
  // at most 5 per run
  const many = base({ inbox: { meta: {}, audit: [], settings: {} } });
  for (let i = 0; i < 8; i++) { const p = '98765000' + String(10 + i); many.enquiries.push({ id: i + 1, name: 'P' + i, phone: p }); many.waThreads['91' + p] = [{ dir: 'in', text: 'price?', at: iso(T0) }, { dir: 'out', text: 'x', at: iso(T0 + MIN) }]; many.inbox.meta['wa:' + p] = { intent: 'price' }; }
  assert.equal(IX.nudgeDue(many, at).length, IX.NUDGE.perRun);
});

test('timer: a silent customer gets one nudge queued for approval; nothing is sent; an opted-out one gets none; settings round-trip', { timeout: 120000 }, async () => {
  const CRON = 'c'.repeat(32);
  const s = await startServer({ RATE_LIMIT: 'off', CHANNELS_MOCK: 'on', WHATSAPP_QR: 'on', SAMPLE_DATA: 'off', AI_PROVIDER: 'mock', AI_MOCK: 'on', CRON_SECRET: CRON });
  try {
    const A = (await req(s, 'POST', '/api/auth/signup', { email: 'inbox-follow@example.com', name: 'Owner', password: PW })).d.token;
    await req(s, 'POST', '/api/clinic/profile', { biz: 'Pixel Growth', locations: ['Hyderabad'], services: ['SEO'], audience: ['Local business owners'], final: true }, A);
    assert.equal((await req(s, 'POST', '/api/clinic/role', { role: 'marketing' }, A)).status, 200);
    await req(s, 'POST', '/api/ai/key', { provider: 'openrouter', key: 'sk-or-mock-key-000000000000', model: '' }, A);
    assert.equal((await req(s, 'POST', '/api/clinic/catalogue/import', { csv: 'SEO audit, Search, 8000' }, A)).status, 200);
    await req(s, 'POST', '/api/channels/whatsapp-qr/mock', { action: 'link', owner: '919800011199' }, A);
    const inbound = (from, body, id, name) => req(s, 'POST', '/api/channels/whatsapp-qr/mock', { action: 'inbound', from, name, body, id }, A);
    const state = async () => (await req(s, 'GET', '/api/clinic', undefined, A)).d;
    const tick = (now) => req(s, 'POST', '/api/cron/tick', {}, null, { authorization: 'Bearer ' + CRON, 'x-test-now': String(now) });
    const nudges = async () => (await state()).drafts.filter((d) => d.source === 'inbox' && d.nudge);
    for (const [ph, nm] of [['+91 98765 11111', 'Asha Rao'], ['+91 98765 22222', 'Kiran']]) await req(s, 'POST', '/api/clinic/enquiries', { name: nm, phone: ph, channel: 'Instagram', message: 'hello' }, A);
    await inbound('919876511111', 'How much is the SEO audit?', 'a1', 'Asha Rao');
    await inbound('919876522222', 'How much is the SEO audit?', 'k1', 'Kiran');
    // the owner approves both answers: they are sent from the business's own number
    for (const d of (await state()).drafts.filter((x) => x.source === 'inbox')) assert.equal((await req(s, 'POST', '/api/clinic/decide', { id: d.approvalId, decision: 'approve' }, A)).status, 200);
    assert.equal((await state()).inbox.threads.filter((t) => t.state === 'waiting_on_customer').length, 2);
    // Kiran asks not to be contacted AFTER our answer, so we are the last to speak and only the opt-out stops a nudge
    const kiran = (await state()).flow.leads.find((l) => l.name === 'Kiran');
    assert.equal((await req(s, 'POST', '/api/clinic/flow', { id: kiran.id, action: 'optout', optOut: true }, A)).status, 200);
    const t0 = Date.now();
    await tick(t0 + 2 * H);
    await new Promise((r) => setTimeout(r, 1500));
    assert.equal((await nudges()).length, 0, 'two hours: too early');
    await tick(t0 + 26 * H);
    let got = []; for (let i = 0; i < 30 && !got.length; i++) { await new Promise((r) => setTimeout(r, 300)); got = await nudges(); }
    assert.equal(got.length, 1, 'one nudge, for the person who is still quiet and has not opted out');
    const d = got[0], st = await state();
    assert.equal(d.status, 'pending'); assert.match(d.body, /^Hi Asha, just checking in from Pixel Growth\./); assert.doesNotMatch(d.body, /₹|\d{3}/, 'no price, no number');
    assert.equal(d.threadKey, 'wa:9876511111');
    assert.equal(st.inbox.threads.find((t) => t.key === d.threadKey).messages.filter((m) => m.dir === 'out').length, 1, 'only the approved answer went out; the nudge waits');
    assert.ok(st.inbox.audit.some((a) => a.action === 'nudge' && a.who === 'agent' && a.ref === 'draft:' + d.id));
    assert.ok(st.inbox.audit.some((a) => a.action === 'no_draft' && a.thread === 'wa:9876522222' && /follow-up: .*not to be contacted/.test(a.note)), 'the opt-out is why Kiran was not nudged');
    // another tick the same day does not stack a second
    await tick(t0 + 27 * H); await new Promise((r) => setTimeout(r, 1500));
    assert.equal((await nudges()).length, 1);
    // settings
    assert.equal((await req(s, 'POST', '/api/clinic/inbox/settings', { slaMinutes: 5 }, A)).status, 400);
    assert.equal((await req(s, 'POST', '/api/clinic/inbox/settings', { slaMinutes: 90 }, A)).status, 200);
    assert.equal((await state()).inbox.summary.slaMinutes, 90);
  } finally { await s.stop(); }
});

test('the daily brief mentions overdue conversations, and says nothing new when there are none', async () => {
  const { chiefBrief } = await import('../lib/clinic.js');
  const none = chiefBrief(base({ engage: { items: [item()] }, biz: 'Pixel Growth' }), T0 + 10 * MIN);
  assert.equal(none.inboxOverdue, 0); assert.doesNotMatch(none.opener, /waiting more than/);
  const late = chiefBrief(base({ engage: { items: [item(), item({ id: 2, cid: 'c2', key: 'Instagram:c2', author: '@asha', authorName: 'Asha' })] }, biz: 'Pixel Growth' }), T0 + 2 * H);
  assert.equal(late.inboxOverdue, 2); assert.match(late.opener, /2 customer conversations have been waiting more than 1 hour\./);
  const c = base({ engage: { items: [item()] }, biz: 'Pixel Growth' }); IX.setSla(c, 30);
  assert.match(chiefBrief(c, T0 + 2 * H).opener, /1 customer conversation has been waiting more than 30 minutes\./);
});
