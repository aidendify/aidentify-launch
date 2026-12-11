// ACT-1..3: one customer activity record, keyed by contact key (phone / email / social handle), never by name.
import test from 'node:test';
import assert from 'node:assert/strict';
import { contactKey, contactKeys, recordActivity, activitySummary, listActivity, mergeRollups, contactState, EVENT_CAP } from '../lib/customer-activity.js';

const memStore = () => { const m = new Map(); return { get: async (k) => (m.has(k) ? { v: m.get(k) } : null), put: async (k, v) => { m.set(k, v); }, raw: m }; };

test('contact keys: phone (last 10 digits), else email, else network:handle; names never join', () => {
  assert.equal(contactKey({ phone: '+91 98480 12345' }), 'p:9848012345');
  assert.equal(contactKey({ phone: '9848012345' }), 'p:9848012345', 'with or without the country code it is the same person');
  assert.equal(contactKey({ phone: '123', email: ' Kiran@Example.com ' }), 'e:kiran@example.com', 'a short phone falls back to email');
  assert.equal(contactKey({ network: 'Instagram', handle: '@Kiran_K' }), 's:instagram:kiran_k');
  assert.equal(contactKey({ name: 'Kiran' }), '', 'a name alone is not a key');
  assert.deepEqual(contactKeys({ phone: '9848012345', email: 'k@x.com' }).sort(), ['e:k@x.com', 'p:9848012345']);
});

test('recordActivity: rollup per contact survives the event cap; dedupe by token; never throws', async () => {
  const st = memStore();
  const k = contactKey({ phone: '919848012345' });
  assert.equal(await recordActivity(st, 'a@x.com', { type: 'sent', channel: 'whatsapp', phone: '919848012345', name: 'Kiran', source: 'draft', token: 'd:1' }), 1);
  assert.equal(await recordActivity(st, 'a@x.com', { type: 'sent', channel: 'whatsapp', phone: '919848012345', token: 'd:1' }), 0, 'the same approval is recorded once');
  await recordActivity(st, 'a@x.com', [
    { type: 'inbound', channel: 'whatsapp', phone: '919848012345', preview: 'Yes please' },
    { type: 'skipped', channel: 'email', email: 'sam@x.com', reason: 'Opted out earlier', name: 'Sam' },
  ]);
  const roll = await activitySummary(st, 'a@x.com');
  assert.equal(roll[k].counts.sent, 1); assert.equal(roll[k].counts.replied, 1); assert.equal(roll[k].name, 'Kiran');
  assert.equal(roll['e:sam@x.com'].lastSkip.reason, 'Opted out earlier');
  assert.equal(contactState(roll[k]).state, 'replied');
  assert.equal(contactState(roll['e:sam@x.com']).state, 'skipped');
  assert.match(contactState(roll['e:sam@x.com']).label, /Opted out earlier/);
  assert.equal(contactState(undefined).state, 'never');
  // an unknown event type, or a store that fails, is ignored: the activity record can never break a send
  assert.equal(await recordActivity(st, 'a@x.com', { type: 'bogus' }), 0);
  assert.equal(await recordActivity({ get: async () => { throw new Error('db down'); }, put: async () => {} }, 'a@x.com', { type: 'sent', phone: '919848012345' }), 0);
});

test('log is capped but the per-contact rollup is not', async () => {
  const st = memStore();
  const evs = [];
  for (let i = 0; i < EVENT_CAP + 50; i++) evs.push({ type: 'sent', channel: 'email', email: 'u' + i + '@x.com', at: 1000 + i });
  await recordActivity(st, 'cap@x.com', evs);
  const roll = await activitySummary(st, 'cap@x.com');
  assert.equal(Object.keys(roll).length, EVENT_CAP + 50, 'every contact keeps its rollup');
  assert.equal((await listActivity(st, 'cap@x.com', { limit: 500 })).length, 500);
  assert.equal(JSON.parse(st.raw.get('as_cust:cap@x.com')).events.length, EVENT_CAP);
});

test('listActivity filters by key, type, channel and time; merged rollup picks the latest of each', async () => {
  const st = memStore();
  await recordActivity(st, 'f@x.com', [
    { type: 'sent', channel: 'whatsapp', phone: '919848012345', at: 100 },
    { type: 'comment', channel: 'instagram', network: 'instagram', handle: 'kiran_k', post: 'Diwali offer', preview: 'price?', at: 200 },
    { type: 'sent', channel: 'email', email: 'k@x.com', at: 300 },
    { type: 'stop', channel: 'whatsapp', phone: '919848012345', at: 400 },
  ]);
  assert.equal((await listActivity(st, 'f@x.com', { keys: ['p:9848012345'] })).length, 2);
  assert.equal((await listActivity(st, 'f@x.com', { type: 'comment' })).length, 1);
  assert.equal((await listActivity(st, 'f@x.com', { channel: 'email' })).length, 1);
  assert.equal((await listActivity(st, 'f@x.com', { since: 250 })).length, 2);
  const roll = await activitySummary(st, 'f@x.com');
  const m = mergeRollups([roll['p:9848012345'], roll['e:k@x.com']]);
  assert.equal(m.lastOut.channel, 'email'); assert.equal(m.optOut, true);
  assert.equal(contactState(m).state, 'optout');
  assert.equal(roll['s:instagram:kiran_k'].lastComment.post, 'Diwali offer');
});
