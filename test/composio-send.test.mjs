// CONN-3.4: an email through the developer key names the sender exactly, so Composio never asks "which from_email?".
// A local stub stands in for Composio (COMPOSIO_BASE_URL); nothing reaches the real service.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { composioSendEmail, composioSenderAddress, composioUser } from '../lib/composio.js';
import { classifySendError } from '../lib/outreach.js';
import { ROOT } from './helpers.mjs';

const EMAIL = 'owner@mybiz.test', CA = 'ca_123';
let srv, base, calls = [], accountEmail = 'Sender@Gmail.com', profileEmail = '', accountUser = null, sendNeedsFrom = false, profileFails = false;

before(async () => {
  srv = http.createServer((req, res) => {
    let raw = ''; req.on('data', (c) => { raw += c; }); req.on('end', () => {
      const body = raw ? JSON.parse(raw) : null;
      calls.push({ method: req.method, path: req.url, body });
      const send = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
      if (req.method === 'GET' && req.url === '/api/v3.1/connected_accounts/' + CA) {
        const acct = accountEmail ? { state: { val: { email: accountEmail } } } : { state: { val: {} } };
        return send(200, { status: 'ACTIVE', user_id: accountUser || composioUser(EMAIL), ...acct });
      }
      if (req.url === '/api/v3.1/tools/execute/GMAIL_GET_PROFILE') {
        if (profileFails) return send(200, { successful: false, data: {}, error: 'Precondition check failed.' });
        return send(200, { successful: true, data: { emailAddress: profileEmail } });
      }
      if (req.url === '/api/v3.1/tools/execute/GMAIL_SEND_EMAIL') {
        if (sendNeedsFrom && !(body && body.arguments && body.arguments.from_email)) return send(200, { successful: false, error: 'Unable to resolve the sender email address automatically. Retry GMAIL_SEND_EMAIL with the `from_email` parameter set to' });
        return send(200, { successful: true, data: { id: 'msg_42' } });
      }
      send(404, { error: { message: 'not stubbed' } });
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.address().port}/api/v3.1`;
  process.env.COMPOSIO_BASE_URL = base; process.env.COMPOSIO_API_KEY = 'test-key';
});
after(async () => { delete process.env.COMPOSIO_BASE_URL; delete process.env.COMPOSIO_API_KEY; await new Promise((r) => srv.close(r)); });

test('the send names the sender and recipient exactly, and says whether the body is HTML', async () => {
  calls = [];
  const r = await composioSendEmail({ ca: CA, email: EMAIL, from: 'sender@gmail.com', to: 'lead@acme.example', subject: 'Hi', body: 'Plain text body' });
  assert.equal(r.data.id, 'msg_42');
  const c = calls.find((x) => x.path.endsWith('/GMAIL_SEND_EMAIL'));
  assert.ok(c, 'the GMAIL_SEND_EMAIL tool was called');
  assert.equal(c.body.connected_account_id, CA);
  assert.equal(c.body.user_id, composioUser(EMAIL));
  assert.deepEqual(c.body.arguments, { recipient_email: 'lead@acme.example', subject: 'Hi', body: 'Plain text body', from_email: 'sender@gmail.com', is_html: false });
  await composioSendEmail({ ca: CA, email: EMAIL, from: 'sender@gmail.com', to: 'x@y.example', subject: 'Hi', body: '<p>Hello</p>' });
  assert.equal(calls.filter((x) => x.path.endsWith('/GMAIL_SEND_EMAIL')).at(-1).body.arguments.is_html, true);
});

test('without a known address the send omits from_email: Gmail sends as the connected account', async () => {
  calls = [];
  const r = await composioSendEmail({ ca: CA, email: EMAIL, to: 'lead@acme.example', subject: 'Hi', body: 'Plain' });
  assert.equal(r.data.id, 'msg_42');
  const a = calls.find((x) => x.path.endsWith('/GMAIL_SEND_EMAIL')).body.arguments;
  assert.equal('from_email' in a, false);
});

test('when Composio asks for the sender, the send fails with its question, so the mailer can retry with the address', async () => {
  sendNeedsFrom = true;
  try {
    await assert.rejects(composioSendEmail({ ca: CA, email: EMAIL, to: 'lead@acme.example', subject: 'Hi', body: 'Plain' }), /from_email/);
    const r = await composioSendEmail({ ca: CA, email: EMAIL, from: 'sender@gmail.com', to: 'lead@acme.example', subject: 'Hi', body: 'Plain' });
    assert.equal(r.data.id, 'msg_42', 'with the address it sends');
  } finally { sendNeedsFrom = false; }
});

test('a Gmail refusal of the profile (successful:false) is reported in Gmail’s words, and is recognised as "no mailbox"', async () => {
  accountEmail = ''; profileFails = true;
  try {
    const r = await composioSenderAddress({ ca: CA, email: EMAIL });
    assert.equal(r.address, '');
    assert.deepEqual(r.tried, ['account: no email field', 'profile: Precondition check failed.']);
    const { gmailNoMailbox, NO_MAILBOX_MSG } = await import('../lib/composio.js');
    assert.equal(gmailNoMailbox(r.tried.join(' ')), true);
    assert.match(NO_MAILBOX_MSG, /no Gmail mailbox/);
    assert.match(NO_MAILBOX_MSG, /Resume/);
  } finally { profileFails = false; accountEmail = 'Sender@Gmail.com'; }
});

test('the mailer turns a "no mailbox" profile refusal into that plain message, not "type the address"', () => {
  const src = fs.readFileSync(path.join(ROOT, 'lib', 'mailer.js'), 'utf8');
  assert.match(src, /if \(!from && gmailNoMailbox\(tried\.join\(' '\)\)\) throw noMailbox\(\);/);
  assert.match(src, /if \(gmailNoMailbox\(e\.message\)\) throw noMailbox\(\);/);
});

test('when no address is found, the result says which step failed', async () => {
  accountEmail = ''; profileEmail = '';
  const r = await composioSenderAddress({ ca: CA, email: EMAIL });
  assert.equal(r.address, '');
  assert.deepEqual(r.tried, ['account: no email field', 'profile: no email address in the reply']);
  accountEmail = 'Sender@Gmail.com';
});

test('the sender address comes from the connected account, lower-cased', async () => {
  calls = []; accountEmail = 'Sender@Gmail.com';
  assert.equal((await composioSenderAddress({ ca: CA, email: EMAIL })).address, 'sender@gmail.com');
  assert.equal(calls.some((x) => x.path.includes('GMAIL_GET_PROFILE')), false, 'no profile lookup when the account has it');
});

test('when the account has no address, the Gmail profile gives it', async () => {
  calls = []; accountEmail = ''; profileEmail = 'profile@gmail.com';
  assert.equal((await composioSenderAddress({ ca: CA, email: EMAIL })).address, 'profile@gmail.com');
  assert.ok(calls.some((x) => x.path.endsWith('/GMAIL_GET_PROFILE')));
});

test('when no address can be read, it returns empty (the send then pauses with a reason)', async () => {
  accountEmail = ''; profileEmail = '';
  assert.equal((await composioSenderAddress({ ca: CA, email: EMAIL })).address, '');
  accountEmail = 'Sender@Gmail.com';
});

test('a foreign connection is not read as a sender', async () => {
  accountUser = 'as_someone_else'; accountEmail = 'x@gmail.com'; profileEmail = '';
  assert.equal((await composioSenderAddress({ ca: CA, email: EMAIL })).address, '', 'the account belongs to someone else');
  accountUser = null; accountEmail = 'Sender@Gmail.com';
});

test('the sender question from Composio pauses the campaign with a reconnect hint, instead of retrying', () => {
  const v = classifySendError(new Error('Unable to resolve the sender email address automatically. Retry GMAIL_SEND_EMAIL with the `from_email` parameter set to'));
  assert.equal(v.kind, 'pause');
  assert.match(v.why, /Disconnect Gmail and connect it again/);
});

test('the Composio email branch uses the exact send and no longer asks the model to send', () => {
  const src = fs.readFileSync(path.join(ROOT, 'lib', 'mailer.js'), 'utf8');
  const branch = src.slice(src.indexOf("if (cr && cr.via === 'composio')"), src.indexOf("if (cr && cr.via === 'composio-account')"));
  assert.match(branch, /composioSendEmail\(/);
  assert.match(branch, /composioSenderAddress\(/);
  assert.doesNotMatch(branch, /composioAct/);
  assert.match(branch, /email_path/, 'an unreadable sender pauses the campaign');
});
