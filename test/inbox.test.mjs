// Social Inbox (INBOX-1): one conversation list over comments/mentions and WhatsApp (QR), read-side only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.mjs';
import * as IX from '../lib/inbox.js';

const T0 = Date.parse('2026-12-08T10:00:00Z');
const iso = (min) => new Date(T0 + min * 60e3).toISOString();

const item = (o) => ({ id: 1, key: 'Instagram:c1', network: 'Instagram', kind: 'reply', cid: 'c1', post: 'https://ig/p/1', author: '@ravi', authorName: 'Ravi Kumar', text: 'Price?', draft: 'Thanks Ravi, we will DM the details.', lead: true, phone: '', status: 'pending', result: '', at: iso(0), ...o });
const base = (o = {}) => ({ role: 'marketing', enquiries: [], leads: [], patients: [], engage: { items: [] }, waThreads: {}, waTriage: [], ...o });

test('a "Price?" comment is one conversation waiting on us, with the drafted reply and the lead it became', () => {
  const c = base({
    engage: { items: [item({ enquiryId: 7 })] },
    enquiries: [{ id: 7, name: 'Ravi Kumar', phone: '', leadId: 3 }],
    leads: [{ id: 3, enquiryId: 7, stage: 'new', category: 'warm', score: 55, phone: '' }],
  });
  const v = IX.socialInbox(c, T0 + 5 * 60e3);
  assert.equal(v.threads.length, 1);
  const t = v.threads[0];
  assert.equal(t.key, 'c:instagram:@ravi');
  assert.equal(t.network, 'Instagram');
  assert.equal(t.name, 'Ravi Kumar');
  assert.equal(t.state, 'waiting_on_us');
  assert.equal(t.waitingMs, 5 * 60e3);
  assert.equal(t.pendingDraft.text, 'Thanks Ravi, we will DM the details.');
  assert.equal(t.leadId, 3); assert.equal(t.category, 'warm');
  assert.deepEqual(v.summary, { total: 1, waitingOnUs: 1, waitingOnCustomer: 0, closed: 0, byIntent: {}, oldestWaitingAt: iso(0), overdue: 0, slaMinutes: 60 });
});

test('after our reply is sent the conversation waits on the customer; a new comment puts it back on us', () => {
  const c = base({ engage: { items: [item({ status: 'sent', sentAt: T0 + 3 * 60e3 })] } });
  let t = IX.socialInbox(c, T0 + 60 * 60e3).threads[0];
  assert.equal(t.state, 'waiting_on_customer');
  assert.equal(t.lastDir, 'out');
  assert.equal(t.waitingMs, 0);
  assert.deepEqual(t.messages.map((m) => m.dir), ['in', 'out']);
  c.engage.items.unshift(item({ id: 2, cid: 'c2', key: 'Instagram:c2', text: 'Hello? Anyone there?', at: iso(120) }));
  t = IX.socialInbox(c, T0 + 130 * 60e3).threads[0];
  assert.equal(t.state, 'waiting_on_us');
  assert.equal(t.waitingMs, 10 * 60e3);
  assert.equal(IX.socialInbox(c, T0).threads.length, 1, 'same person, one thread');
});

test('a skipped reply closes the conversation; follow-ups and our own comments on other posts are not customer messages', () => {
  const c = base({ engage: { items: [
    item({ status: 'skipped' }),
    item({ id: 2, cid: 'x9', key: 'X:c:x9', network: 'X', kind: 'comment', author: '', text: 'Post at https://x.com/a/status/9', draft: 'Great post.' }),
  ] } });
  const v = IX.socialInbox(c, T0);
  assert.equal(v.threads.length, 1, 'the owner-initiated comment is not a conversation');
  assert.equal(v.threads[0].state, 'closed');
  const f = base({ engage: { items: [item({ status: 'sent', sentAt: T0 + 60e3 }), item({ id: 2, kind: 'followup', key: 'Instagram:c1:f', status: 'pending', draft: 'Just checking in.', at: iso(1500) })] } });
  const t = IX.socialInbox(f, T0 + 1600 * 60e3).threads[0];
  assert.equal(t.messages.filter((m) => m.dir === 'in').length, 1, 'the follow-up copies the old comment text: it is not a second inbound');
  assert.equal(t.pendingDraft.text, 'Just checking in.');
  assert.equal(t.state, 'waiting_on_customer');
});

test('WhatsApp: a known contact has a thread, an unknown number is one card waiting on Accept / Decline', () => {
  const c = base({
    patients: [{ id: 1, name: 'Asha Rao', phone: '+919876500001' }],
    waThreads: { '919876500001': [{ dir: 'in', text: 'Do you have a slot tomorrow?', at: iso(0) }, { dir: 'out', text: 'Yes, 5pm.', at: iso(2) }] },
    waTriage: [{ id: 'abc', phone: '919876500002', name: 'Kiran', preview: 'How much is whitening?', count: 1, at: iso(10) }],
  });
  const v = IX.socialInbox(c, T0 + 30 * 60e3);
  const asha = v.threads.find((t) => t.key === 'wa:9876500001'), kiran = v.threads.find((t) => t.key === 'wa:9876500002');
  assert.equal(asha.name, 'Asha Rao'); assert.equal(asha.state, 'waiting_on_customer');
  assert.equal(kiran.triageId, 'abc'); assert.equal(kiran.state, 'waiting_on_us'); assert.equal(kiran.network, 'WhatsApp');
  assert.equal(v.threads[0].key, 'wa:9876500002', 'waiting on us is listed first');
});

test('closing is remembered until the customer writes again, and is written to the audit trail', () => {
  const c = base({ engage: { items: [item({ status: 'sent', sentAt: T0 + 60e3 })] } });
  IX.setClosed(c, 'c:instagram:@ravi', true, T0 + 5 * 60e3);
  assert.equal(IX.socialInbox(c, T0 + 6 * 60e3).threads[0].state, 'closed');
  assert.equal(c.inbox.audit[0].action, 'close'); assert.equal(c.inbox.audit[0].who, 'owner');
  c.engage.items.unshift(item({ id: 2, cid: 'c2', key: 'Instagram:c2', text: 'One more thing', at: iso(60) }));
  assert.equal(IX.socialInbox(c, T0 + 61 * 60e3).threads[0].state, 'waiting_on_us');
  IX.setClosed(c, 'c:instagram:@ravi', false, T0 + 62 * 60e3);
  assert.equal(c.inbox.audit[0].action, 'reopen');
  assert.throws(() => IX.setClosed(c, 'c:instagram:@nobody', true), (e) => e.status === 404);
});

test('building the view never changes the document, and the audit trail is capped', () => {
  const c = base({ engage: { items: [item({ enquiryId: 7 })] }, enquiries: [{ id: 7, leadId: 3 }], leads: [{ id: 3, enquiryId: 7 }], waTriage: [{ id: 'z', phone: '919876500009', preview: 'hi', at: iso(1) }] });
  const before = JSON.stringify(c);
  IX.socialInbox(c, T0); assert.equal(JSON.stringify(c), before);
  for (let i = 0; i < 260; i++) IX.audit(c, { who: 'auto', action: 'send', thread: 't' + i }, T0 + i);
  assert.equal(c.inbox.audit.length, IX.LIMITS.audit);
  assert.equal(c.inbox.audit[0].thread, 't259');
  assert.equal(IX.audit(c, { who: 'stranger', action: 'x' }) , undefined);
  assert.equal(c.inbox.audit[0].who, 'agent', 'an unknown actor is recorded as the agent, never as the owner');
});

test('the owner app gets the inbox in its view, and Close / Reopen works through the API', async () => {
  const email = 'inbox@example.com';
  const seeded = base({ biz: 'Bright Smile', city: 'Hyderabad', posts: [], drafts: [], appointments: [], invoices: [], engage: { items: [item({ at: new Date().toISOString() })] } });
  const s = await startServer({ RATE_LIMIT: 'off', AI_PROVIDER: 'mock', AI_MOCK: 'on', SAMPLE_DATA: 'off' }, { seed: { ['as_clinic:' + email]: seeded } });
  try {
    const tok = (await s.api('/api/auth/signup', { email, name: 'Owner', password: 'Tr1ckyHorse#Blue92' })).d.token;
    let r = await s.api('/api/clinic', undefined, tok);
    assert.equal(r.status, 200, JSON.stringify(r.d));
    assert.equal(r.d.inbox.threads.length, 1);
    assert.equal(r.d.inbox.threads[0].state, 'waiting_on_us');
    r = await s.api('/api/clinic/inbox/close', { key: 'c:instagram:@ravi' }, tok);
    assert.equal(r.status, 200, JSON.stringify(r.d));
    r = await s.api('/api/clinic', undefined, tok);
    assert.equal(r.d.inbox.threads[0].state, 'closed');
    assert.equal(r.d.inbox.audit[0].action, 'close');
    r = await s.api('/api/clinic/inbox/close', { key: 'c:instagram:@nobody' }, tok);
    assert.equal(r.status, 404);
    r = await s.api('/api/clinic/inbox/close', { key: 'c:instagram:@ravi', closed: false }, tok);
    assert.equal((await s.api('/api/clinic', undefined, tok)).d.inbox.threads[0].state, 'waiting_on_us');
  } finally { await s.stop(); }
});
