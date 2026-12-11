// MAIL-2: email from a Microsoft 365 / Outlook mailbox through Composio. A local stub stands in for Composio
// (COMPOSIO_BASE_URL); nothing reaches the real service.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { composioOutlookSend, composioUser, outlookNoMailbox } from '../lib/composio.js';
import { acctCtx } from '../lib/connectors.js';
import { sendEmail, mailSenderId } from '../lib/mailer.js';
import { classifySendError } from '../lib/outreach.js';
import { ROOT } from './helpers.mjs';

const OWNER = 'owner@contoso.example', CA = 'ca_outlook_1';
let srv, calls = [], slugs = { OUTLOOK_SEND_EMAIL: { to_email: { type: 'string' }, subject: { type: 'string' }, body: { type: 'string' }, is_html: { type: 'boolean' } } }, sendReply = null;
const memStore = () => { const m = new Map(); return { get: async (k) => (m.has(k) ? { k, v: m.get(k) } : null), put: async (k, v) => { if (v == null) m.delete(k); else m.set(k, v); }, listPrefix: async (p) => [...m.entries()].filter(([k]) => k.startsWith(p)).map(([k, v]) => ({ k, v })), raw: m }; };
const secret = async () => 'test-secret';

before(async () => {
  srv = http.createServer((req, res) => {
    let raw = ''; req.on('data', (c) => { raw += c; }); req.on('end', () => {
      const body = raw ? JSON.parse(raw) : null;
      calls.push({ method: req.method, path: req.url, body });
      const send = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
      const tool = /^\/api\/v3\.1\/tools\/([A-Z_]+)$/.exec(req.url);
      if (req.method === 'GET' && tool) return slugs[tool[1]] ? send(200, { slug: tool[1], toolkit: { slug: 'outlook' }, input_parameters: { properties: slugs[tool[1]] } }) : send(404, { error: { message: 'Tool not found' } });
      const ex = /^\/api\/v3\.1\/tools\/execute\/([A-Z_]+)$/.exec(req.url);
      if (ex) return send(200, sendReply || { successful: true, data: { id: 'out_1' } });
      send(404, { error: { message: 'not stubbed' } });
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  process.env.COMPOSIO_BASE_URL = `http://127.0.0.1:${srv.address().port}/api/v3.1`; process.env.COMPOSIO_API_KEY = 'test-key';
});
after(async () => { delete process.env.COMPOSIO_BASE_URL; delete process.env.COMPOSIO_API_KEY; await new Promise((r) => srv.close(r)); });

// (the tool info is cached per run, so the renamed tool is checked before the usual one is read)
test('a renamed tool with a list of recipients still works', async () => {
  const keep = slugs; slugs = { OUTLOOK_OUTLOOK_SEND_EMAIL: { to_recipients: { type: 'array' }, subject: {}, content: {} } };
  try {
    calls = [];
    const r = await composioOutlookSend({ ca: CA, email: OWNER, to: 'a@b.example', subject: 'S', body: 'Plain' });
    assert.equal(r.tool, 'OUTLOOK_OUTLOOK_SEND_EMAIL');
    assert.deepEqual(calls.find((x) => x.path.includes('/execute/')).body.arguments, { to_recipients: ['a@b.example'], subject: 'S', content: 'Plain' });
  } finally { slugs = keep; }
});

test('the Outlook send uses the argument names from the tool\'s own schema', async () => {
  calls = [];
  const r = await composioOutlookSend({ ca: CA, email: OWNER, to: 'lead@buyer.example', subject: 'Hi', body: '<p>Hello</p>' });
  assert.equal(r.tool, 'OUTLOOK_SEND_EMAIL');
  const c = calls.find((x) => x.path.endsWith('/execute/OUTLOOK_SEND_EMAIL'));
  assert.equal(c.body.connected_account_id, CA);
  assert.equal(c.body.user_id, composioUser(OWNER));
  assert.deepEqual(c.body.arguments, { to_email: 'lead@buyer.example', subject: 'Hi', body: '<p>Hello</p>', is_html: true });
});

test('an Outlook connection sends outreach email, and a mailbox Microsoft cannot send from pauses with the reason', async () => {
  const st = memStore();
  const t = await acctCtx(st, OWNER, secret).seal({ ca: CA });
  await st.put('as_conn:' + OWNER, JSON.stringify({ outlook: { at: 1, acct: 'sales@contoso.example', via: 'composio', t } }));
  assert.equal(await mailSenderId(st, OWNER), 'outlook');
  const r = await sendEmail({ st, email: OWNER, secret, to: 'lead@buyer.example', subject: 'Hello', body: 'Short hello', ownOnly: true });
  assert.match(r.via, /Outlook \(sales@contoso\.example\)/);
  sendReply = { successful: false, error: '{"error":{"code":"MailboxNotEnabledForRESTAPI","message":"The mailbox is either inactive, soft-deleted, or is hosted on-premise."}}' };
  try {
    const e = await sendEmail({ st, email: OWNER, secret, to: 'lead@buyer.example', subject: 'Hello', body: 'Short hello', ownOnly: true }).then(() => null, (x) => x);
    assert.ok(e, 'the send failed');
    assert.equal(e.code, 'email_path');
    const v = classifySendError(e);
    assert.equal(v.kind, 'pause');
    assert.match(v.why, /no Outlook mailbox/);
  } finally { sendReply = null; }
  assert.equal(outlookNoMailbox('ErrorMailboxNotFound'), true);
  assert.equal(outlookNoMailbox('Bad request'), false);
});

test('Settings › Integrations offers Outlook / Microsoft 365 next to Gmail', () => {
  const html = fs.readFileSync(path.join(ROOT, 'clinic.html'), 'utf8');
  assert.match(html, /\['outlook', 'Outlook \/ Microsoft 365'/);
});
