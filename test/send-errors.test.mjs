// CONN-3.1: a send that can never succeed as it is (a refused Composio key, a Gmail connection that cannot send here)
// pauses the campaign with the reason. Only ordinary failures are retried in the background.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ComposioError } from '../lib/composio.js';
import { classifySendError } from '../lib/outreach.js';

test('a refused Composio key pauses the campaign with a clear fix, instead of retrying', () => {
  const e = new ComposioError('Invalid API key', 401);
  assert.equal(e.code, 'composio_key');
  const v = classifySendError(e);
  assert.equal(v.kind, 'pause');
  assert.match(v.why, /COMPOSIO_API_KEY/);
  assert.equal(new ComposioError('Invalid API key', 403).code, 'composio_key', 'a 403 that names the key counts too');
});

test('a 403 about something else is not a key problem', () => {
  const e = new ComposioError('This connected account is not allowed for this action', 403);
  assert.equal(e.code, undefined);
  assert.equal(classifySendError(e).kind, 'retry');
});

test('a Gmail connection made through the Composio popup pauses with the reason to connect again with the key', () => {
  const e = new Error('Gmail connected through Composio’s sign-in can’t send email in this app.');
  e.code = 'email_path';
  const v = classifySendError(e);
  assert.equal(v.kind, 'pause');
  assert.match(v.why, /can’t send email/);
});

test('ordinary failures still retry, so a short network blip does not stop the campaign', () => {
  assert.equal(classifySendError(new Error('something odd happened')).kind, 'retry');
});

test('a Gmail precondition failure pauses instead of retrying the same rejected request', () => {
  const response = '{ "error": { "code": 400, "message": "Precondition check failed.", "errors": [{"message":"Precondition check failed.","domain":"global","reason":"failedPrecondition"}] } }';
  const e = new ComposioError('Failed to send email. Status code: 400. Response: ' + response, 400);
  const v = classifySendError(e);
  assert.equal(v.kind, 'pause');
  assert.match(v.why, /precondition/i);
  assert.match(v.why, /Resume/);
  assert.match(v.why, /no Gmail mailbox/, 'CONN-3.6: the owner is told what the precondition is');
  assert.equal(classifySendError(new ComposioError('Bad request', 400)).kind, 'retry', 'unrelated 400s keep the default retry behavior');
});

test('outreach counts only Gmail connections that can send: a popup-only Gmail never starts a campaign', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { ROOT } = await import('./helpers.mjs');
  const src = fs.readFileSync(path.join(ROOT, 'lib', 'outreach.js'), 'utf8');
  const mailer = fs.readFileSync(path.join(ROOT, 'lib', 'mailer.js'), 'utf8');
  // MAIL-3: the list of sending mailboxes lives in the mailer, shared by outreach and every other email send
  assert.match(mailer, /c\.id === id && c\.via !== 'composio-account'/, 'the popup connection is filtered out');
  assert.match(src, /const sendableIds = \(st, email\) => sendableMailIds\(st, email\);/);
  assert.ok((src.match(/await sendableIds\(st, email\)/g) || []).length >= 3, 'the tick, submit and resume checks use it');
  assert.doesNotMatch(src, /await connectedIds\(st, email\)\.catch/, 'no check still counts the popup connection');
});
