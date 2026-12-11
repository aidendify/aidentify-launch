// ACT-4..9: every path that sends, does not send, receives or comments writes ONE event on the customer's record
// (lib/customer-activity.js), keyed by phone / email / social handle. One test per line of the plan's checklist.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.mjs';
import { triageInbound, isStopText } from '../lib/wa-triage.js';
import * as EG from '../lib/engage.js';
import { recordActivity, activitySummary, listActivity, contactState } from '../lib/customer-activity.js';

const CRON = 'cron-test-secret', PW = 'Tr1ckyHorse#Blue92';
const ENV = { RATE_LIMIT: 'off', AI_PROVIDER: 'mock', AI_MOCK: 'on', CHANNELS_MOCK: 'on', WHATSAPP_QR: 'on', CRON_SECRET: CRON, OUTREACH_DNS_STUB: '{}', OUTREACH_GAP_MS: '0', OUTREACH_BOUNCE_SCAN: 'off', OUTREACH_PER_TICK: '50', OUTREACH_PER_HOUR: '1000', OUTREACH_PER_DAY: '1000' };
const memStore = () => { const m = new Map(); return { get: async (k) => (m.has(k) ? { v: m.get(k) } : null), put: async (k, v) => { m.set(k, v); } }; };

async function owner(s, email, { link = true } = {}) {
  const A = (await s.api('/api/auth/signup', { email, name: 'Owner', password: PW })).d.token;
  assert.equal((await s.api('/api/clinic/profile', { biz: 'Pixel Growth', locations: ['Hyderabad'], services: ['SEO'], audience: ['Local business owners'], final: true }, A)).status, 200);
  assert.equal((await s.api('/api/clinic/role', { role: 'marketing' }, A)).status, 200);
  if (link) assert.equal((await s.api('/api/channels/whatsapp-qr/mock', { action: 'link', owner: '919800011199' }, A)).status, 200);
  return A;
}
// a customer who wrote to us on WhatsApp and was accepted as a lead
async function knownCustomer(s, A, phone = '919000011111') {
  await s.api('/api/channels/whatsapp-qr/mock', { action: 'inbound', from: phone, name: 'Kiran', body: 'What does SEO cost?', id: 'in-1' }, A);
  const card = (await s.api('/api/clinic', undefined, A)).d.waInbox.triage[0];
  assert.equal((await s.api('/api/clinic/wa/triage', { id: card.id, decision: 'accept' }, A)).status, 200);
}
const act = async (s, A, q) => (await s.api('/api/clinic/activity?' + q, undefined, A)).d;
const reply = (s, A, phone = '919000011111') => s.api('/api/clinic/wa/reply', { phone, text: 'Hi Kiran, our SEO retainer is ₹25,000 a month. Free audit first?' }, A);

test('ACT-4/6: an approved WhatsApp message, the customer\'s reply and a STOP are all on that customer\'s record', { timeout: 120000 }, async () => {
  const s = await startServer(ENV);
  try {
    const A = await owner(s, 'act-wa@example.com');
    await knownCustomer(s, A);
    let r = await act(s, A, 'phone=919000011111');
    assert.equal(r.events.filter((e) => e.type === 'inbound').length, 1, 'their first message is on the record');
    assert.equal(r.state.state, 'replied', 'they wrote to us and we have not answered yet');
    const rep = await reply(s, A);
    const ok = await s.api('/api/clinic/decide', { id: rep.d.draft.approvalId, decision: 'approve' }, A);
    assert.match(ok.d.approval.result, /Sent on WhatsApp/);
    r = await act(s, A, 'phone=919000011111');
    assert.equal(r.events.filter((e) => e.type === 'sent').length, 1, 'exactly one sent event');
    assert.equal(r.events.find((e) => e.type === 'sent').channel, 'whatsapp');
    assert.equal(r.state.state, 'sent');
    // approving again must not record a second send
    await s.api('/api/clinic/decide', { id: rep.d.draft.approvalId, decision: 'approve' }, A);
    assert.equal((await act(s, A, 'phone=919000011111')).events.filter((e) => e.type === 'sent').length, 1);
    // they answer, then say STOP
    await s.api('/api/channels/whatsapp-qr/mock', { action: 'inbound', from: '919000011111', body: 'Yes please call me', id: 'in-2' }, A);
    r = await act(s, A, 'phone=919000011111');
    assert.equal(r.state.state, 'replied');
    await s.api('/api/channels/whatsapp-qr/mock', { action: 'inbound', from: '919000011111', body: 'STOP', id: 'in-3' }, A);
    r = await act(s, A, 'phone=919000011111');
    assert.equal(r.state.state, 'optout'); assert.equal(r.events.filter((e) => e.type === 'stop').length, 1);
    // the whole book lists this contact once, with the state in words
    const all = await act(s, A, '');
    const me = all.contacts.find((c) => c.key === 'p:9000011111');
    assert.ok(me); assert.equal(me.counts.sent, 1); assert.equal(me.state.state, 'optout');
  } finally { await s.stop(); }
});

test('ACT-4: a message that could not be sent says why; a rejected one is recorded as rejected', { timeout: 120000 }, async () => {
  const s = await startServer(ENV);
  try {
    const A = await owner(s, 'act-nolink@example.com', { link: false });
    await knownCustomer(s, A);
    const rep = await reply(s, A);
    const ok = await s.api('/api/clinic/decide', { id: rep.d.draft.approvalId, decision: 'approve' }, A);
    assert.match(ok.d.approval.result, /Nothing was sent automatically/);
    let r = await act(s, A, 'phone=919000011111');
    const sk = r.events.find((e) => e.type === 'skipped');
    assert.ok(sk, 'the skip is recorded'); assert.match(sk.reason, /connect your WhatsApp in Settings/);
    assert.equal(r.events.filter((e) => e.type === 'sent').length, 0);
    const rep2 = await reply(s, A);
    await s.api('/api/clinic/decide', { id: rep2.d.draft.approvalId, decision: 'reject' }, A);
    r = await act(s, A, 'phone=919000011111');
    assert.equal(r.events.filter((e) => e.type === 'rejected').length, 1);
  } finally { await s.stop(); }
});

test('ACT-5: Outreach rows: sent, opted out and invalid rows land on the contact; duplicates are not noise', { timeout: 180000 }, async () => {
  const s = await startServer(ENV);
  try {
    const A = await owner(s, 'act-out@example.com');
    const made = await s.api('/api/outreach/campaigns', { name: 'Spring push', goal: 'demo', channel: 'whatsapp', body: 'Hello {{business_name}} team, we would love to help your business grow this month.', csv: 'Business,Phone\nAcme,98765 43210\nZen,98765 43211\nBad,12345\nDup,+919876543210' }, A);
    assert.equal(made.status, 200, JSON.stringify(made.d));
    const sub = await s.api(`/api/outreach/campaigns/${made.d.id}/submit`, {}, A);
    assert.equal(sub.status, 200, JSON.stringify(sub.d));
    // the invalid phone is on the record before anything is sent (we will NOT message them)
    assert.equal((await act(s, A, '')).counts.byType.skipped, 1, 'the invalid phone is recorded as NOT messaged, before anything is sent (the duplicate is not)');
    assert.equal((await s.api('/api/agents/approval', { id: sub.d.approval.id, decision: 'approve' }, A)).status, 200);
    // Zen replies STOP after approval, before the tick
    await s.api('/api/channels/whatsapp-qr/mock', { action: 'inbound', from: '919876543211', body: 'STOP', id: 'z1' }, A);
    const t = await fetch(s.base + '/api/cron/tick', { method: 'POST', headers: { authorization: 'Bearer ' + CRON } });
    assert.equal(t.status, 200);
    const acme = await act(s, A, 'phone=919876543210');
    assert.equal(acme.events.filter((e) => e.type === 'sent').length, 1);
    assert.equal(acme.events.filter((e) => e.type === 'skipped').length, 0, 'a duplicate row is not a skip');
    assert.equal(acme.state.state, 'sent');
    const zen = await act(s, A, 'phone=919876543211');
    assert.ok(zen.events.find((e) => e.type === 'skipped' && /Opted out/.test(e.reason)), 'who we did NOT message, and why');
    assert.equal(zen.events.filter((e) => e.type === 'sent').length, 0);
    assert.equal(zen.state.state, 'optout');
    const book = await act(s, A, '');
    assert.equal(book.counts.byType.sent, 1); assert.equal(book.counts.byType.skipped, 2, 'invalid phone + the STOP');
  } finally { await s.stop(); }
});

test('ACT-6: a STOP from a number we do not know is still an opt-out (Outreach used to message them again)', () => {
  const c = { patients: [], enquiries: [] };
  const r = triageInbound(c, { from: '919123456789', body: 'stop', text: 'STOP', name: '' });
  assert.equal(r.route, 'triage');
  assert.equal(c.waOpt['919123456789'].status, 'out');
  assert.equal(isStopText(' Stop '), true); assert.equal(isStopText('please stop calling me tomorrow'), false);
});

test('ACT-8: a commenter is a social-only contact; one who gives a phone joins that customer; our reply is recorded', async () => {
  const items = [
    { kind: 'reply', network: 'Instagram', key: 'Instagram:c1', author: '@Kiran_K', authorName: 'Kiran', text: 'How much for the Diwali offer?', post: 'https://instagram.com/p/abc', intent: 'price', phone: '' },
    { kind: 'reply', network: 'Instagram', key: 'Instagram:c2', author: '@ravi', authorName: 'Ravi', text: 'call me 98765 43210', post: 'https://instagram.com/p/abc', intent: 'lead', phone: '9876543210' },
    { kind: 'reply', network: 'Instagram', key: 'Instagram:c3', author: '@bot', text: 'buy followers', intent: 'spam' },
    { kind: 'comment', network: 'X', key: 'X:9', author: '@other', text: 'our comment on someone else\'s post', intent: 'other' },
  ];
  const st = memStore();
  await recordActivity(st, 'ig@x.com', EG.commentEvents(items));
  const roll = await activitySummary(st, 'ig@x.com');
  assert.equal(Object.keys(roll).length, 2, 'spam and comments-on-other-posts are not customers');
  assert.equal(roll['s:instagram:kiran_k'].lastComment.post, 'https://instagram.com/p/abc');
  assert.equal(contactState(roll['s:instagram:kiran_k']).state, 'commented');
  assert.ok(roll['p:9876543210'], 'a commenter who gave a number is the same person as the CRM contact with that number');
  // the same comment polled again is not a second event
  await recordActivity(st, 'ig@x.com', EG.commentEvents(items));
  assert.equal((await listActivity(st, 'ig@x.com', { type: 'comment' })).length, 2);
  // our reply to the comment, sent through the connected account
  const c = { engage: { items: [{ id: 1, key: 'Instagram:c1', network: 'Instagram', kind: 'reply', cid: 'c1', author: '@Kiran_K', authorName: 'Kiran', text: 'price?', draft: 'Hi Kiran, please message us.', status: 'pending', post: 'p1' }], auto: {}, sentDay: '', sentToday: 0 }, inbox: { audit: [] } };
  const edit = async (fn) => fn(c);
  const out = await EG.sendItem({ st, email: 'ig@x.com', secret: 's', edit, socialAgent: async () => ({ answer: 'sent https://instagram.com/p/abc/c/9' }), id: 1 });
  assert.equal(out.ok, true);
  const r2 = await activitySummary(st, 'ig@x.com');
  assert.equal(r2['s:instagram:kiran_k'].counts.sent, 1);
  assert.equal(contactState(r2['s:instagram:kiran_k']).state, 'sent');
});

test('ACT-9: the owner marking someone "do not contact" is recorded', { timeout: 120000 }, async () => {
  const s = await startServer(ENV);
  try {
    const A = await owner(s, 'act-opt@example.com');
    await knownCustomer(s, A);
    const lead = (await s.api('/api/clinic', undefined, A)).d.flow.leads[0];
    assert.equal((await s.api('/api/clinic/flow', { id: lead.id, action: 'optout', optOut: true }, A)).status, 200);
    const r = await act(s, A, 'phone=919000011111');
    assert.ok(r.events.find((e) => e.type === 'optout'));
    assert.equal(r.state.state, 'optout');
  } finally { await s.stop(); }
});

test('ACT-4: every approval decision is logged (a decision with no customer is kept without a contact key)', { timeout: 120000 }, async () => {
  const s = await startServer(ENV);
  try {
    const A = await owner(s, 'act-dec@example.com');
    const q = await s.api('/api/clinic/summary/weekly', {}, A);
    assert.equal(q.status, 200, JSON.stringify(q.d));
    const apId = q.d.draft ? q.d.draft.approvalId : q.d.approvalId;
    assert.ok(apId, 'a weekly summary waits for approval: ' + JSON.stringify(q.d).slice(0, 200));
    await s.api('/api/clinic/decide', { id: apId, decision: 'approve' }, A);
    const r = await act(s, A, '');
    assert.equal(r.counts.byType.decision, 1, 'the decision is on the record, with no customer key');
    assert.equal(r.contacts.length, 0);
  } finally { await s.stop(); }
});

test('ACT-16: the CRM list gets one status per contact; people who only wrote are listed separately; the page wires it up', { timeout: 120000 }, async () => {
  const s = await startServer(ENV);
  try {
    const A = await owner(s, 'act-crm@example.com');
    await knownCustomer(s, A);                       // Kiran: on file as an enquiry
    const rep = await reply(s, A);
    await s.api('/api/clinic/decide', { id: rep.d.draft.approvalId, decision: 'approve' }, A);
    await s.api('/api/channels/whatsapp-qr/mock', { action: 'inbound', from: '919555500000', name: 'Stranger', body: 'Do you do SEO in Pune?', id: 'x1' }, A); // not in the CRM
    const crm = (await s.api('/api/clinic', undefined, A)).d;
    const enq = crm.enquiries.find((e) => /9000011111$/.test(e.phone));
    const v = (await s.api('/api/clinic/activity?view=crm', undefined, A)).d;
    const row = v.rows.find((r) => r.ref === 'e' + enq.id);
    assert.ok(row, 'the same refs as the CRM tab (p<id> / e<id>)');
    assert.equal(row.state.state, 'sent'); assert.equal(row.counts.sent, 1); assert.equal(row.counts.replied, 1);
    assert.match(row.recent[0].text, /WhatsApp message sent to Kiran/);
    assert.equal(v.extra.length, 1, 'someone who wrote but is not in the CRM');
    assert.equal(v.extra[0].name, 'Stranger'); assert.equal(v.extra[0].state.state, 'replied');
    // the page: filter, status column, ticking people for Outreach, no wa.me
    const app = (await import('node:fs')).readFileSync(new URL('../clinic.html', import.meta.url), 'utf8');
    assert.match(app, /api\('\/api\/clinic\/activity\?view=crm'\)/);
    assert.match(app, /<th>What happened<\/th>/);
    assert.match(app, /data-crm-filter/); assert.match(app, /data-crm-pick/); assert.match(app, /name === 'crm-bulk'/);
    assert.match(app, /Wrote to you or commented, not in your contacts yet/);
  } finally { await s.stop(); }
});
