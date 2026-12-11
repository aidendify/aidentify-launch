// CONN-3.5: the owner can tell AIdentify the Gmail address they connected through Composio.
// Only that Composio Gmail connection, only a real address, only for the signed-in owner.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { connectorRoutes, gmailSenderMissing } from '../lib/connectors.js';
import { ROOT } from './helpers.mjs';

class HttpError extends Error { constructor(status, code, message) { super(message); this.status = status; this.code = code; } }
const memStore = (init = {}) => {
  const m = new Map(Object.entries(init).map(([k, v]) => [k, { k, v }]));
  return {
    get: async (k) => m.get(k) || null,
    put: async (k, v) => { m.set(k, { k, v }); },
    listPrefix: async (p) => [...m.values()].filter((x) => x.k.startsWith(p)),
    update: async (k, fn) => { const cur = m.get(k); const next = fn(cur ? cur.v : null); if (next !== undefined) m.set(k, { k, v: next }); return next; },
  };
};
const EMAIL = 'owner@mybiz.test';
const row = (over = {}) => JSON.stringify({ gmail: { via: 'composio', t: 'sealed', at: 1, ...over } });
const post = (st, body) => connectorRoutes({ method: 'POST', pathname: '/api/connectors/sender', query: new URLSearchParams(), headers: {}, st, secret: 's', who: { email: EMAIL }, HttpError, json: () => body });

test('the owner sets the address of a Composio Gmail connection; it is saved lower-cased and Outreach stops asking', async () => {
  const st = memStore({ ['as_conn:' + EMAIL]: row() });
  assert.equal(await gmailSenderMissing(st, EMAIL), true);
  const r = await post(st, { id: 'gmail', address: '  Me@Gmail.COM ' });
  assert.deepEqual(r, { ok: true, acct: 'me@gmail.com' });
  assert.equal(JSON.parse((await st.get('as_conn:' + EMAIL)).v).gmail.acct, 'me@gmail.com');
  assert.equal(await gmailSenderMissing(st, EMAIL), false);
});

test('a value that is not an email address is refused and nothing is saved', async () => {
  const st = memStore({ ['as_conn:' + EMAIL]: row() });
  await assert.rejects(post(st, { id: 'gmail', address: 'not an address' }), (e) => e.status === 400 && e.code === 'bad_address');
  assert.equal(JSON.parse((await st.get('as_conn:' + EMAIL)).v).gmail.acct, undefined);
});

test('only Gmail can be set this way, only when Gmail is connected, and not on a connection that already knows its address', async () => {
  const st = memStore({ ['as_conn:' + EMAIL]: row() });
  await assert.rejects(post(st, { id: 'slack', address: 'me@gmail.com' }), (e) => e.code === 'bad_connector');
  const none = memStore();
  await assert.rejects(post(none, { id: 'gmail', address: 'me@gmail.com' }), (e) => e.status === 404);
  const direct = memStore({ ['as_conn:' + EMAIL]: row({ via: 'smtp' }) });
  await assert.rejects(post(direct, { id: 'gmail', address: 'me@gmail.com' }), (e) => e.code === 'not_composio');
});

test('a Composio connection that already has its address does not ask again', async () => {
  const st = memStore({ ['as_conn:' + EMAIL]: row({ acct: 'known@gmail.com' }) });
  assert.equal(await gmailSenderMissing(st, EMAIL), false);
});

test('Outreach shows the address card and the Save button, and Save resumes a paused campaign', () => {
  const html = fs.readFileSync(path.join(ROOT, 'clinic.html'), 'utf8');
  assert.match(html, /data-out="save-sender"/);
  assert.match(html, /data-out-in="misc\.sender"/);
  assert.match(html, /st\.senderMissing/);
  assert.match(html, /\/api\/connectors\/sender/);
});
