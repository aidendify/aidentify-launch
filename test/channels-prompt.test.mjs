// CONN-2.1: the post-login "Connect your channels" step and the workplace Google card are answered once per account.
// The answer (Connect or Skip) is stored on the server (as_prompts:<email>), so it does not come back on another browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startServer, ROOT } from './helpers.mjs';

const PW = 'Clinic-pass-123!';

async function boot() {
  const s = await startServer({ RATE_LIMIT: 'off' });
  const email = 'prompts@example.com';
  const tok = (await s.api('/api/auth/signup', { email, name: 'Prompt Owner', password: PW })).d.token;
  assert.ok(tok, 'signup gives a token');
  return { s, email, tok, stop: () => s.stop() };
}

test('a new account has no answered prompts; Skip on the channels step is saved on the account', async () => {
  const t = await boot();
  try {
    const fresh = await t.s.api('/api/connectors', undefined, t.tok);
    assert.equal(fresh.status, 200, JSON.stringify(fresh.d));
    assert.deepEqual(fresh.d.prompts, {}, 'nothing answered yet');

    const saved = await t.s.api('/api/connectors/prompt', { id: 'channels' }, t.tok);
    assert.equal(saved.status, 200, JSON.stringify(saved.d));
    assert.equal(typeof saved.d.prompts.channels, 'number', 'the answer is saved with a time');

    // a new sign-in (a new browser or device) still sees the answer: it is stored on the account, not in the browser
    const again = (await t.s.api('/api/auth/login', { email: t.email, password: PW })).d.token;
    const back = await t.s.api('/api/connectors', undefined, again);
    assert.equal(typeof back.d.prompts.channels, 'number', 'the skip is remembered after logging in again');

    // the owner app's state carries the same answer, so the step does not show again on load
    // the owner app's state carries the same answer (a set-up business gets the full state)
    assert.equal((await t.s.api('/api/clinic/role', { role: 'dental' }, again)).status, 200);
    const st = await t.s.api('/api/clinic', undefined, again);
    assert.equal(st.status, 200, JSON.stringify(st.d).slice(0, 200));
    assert.equal(typeof st.d.prompts.channels, 'number', 'the owner app state exposes the answer, so the step does not show again on load');
  } finally { await t.stop(); }
});

test('the workplace Google card answer is saved too, and each account keeps its own answers', async () => {
  const t = await boot();
  try {
    assert.equal((await t.s.api('/api/connectors/prompt', { id: 'google' }, t.tok)).status, 200);
    const other = (await t.s.api('/api/auth/signup', { email: 'other-prompts@example.com', name: 'Other', password: PW })).d.token;
    const mine = await t.s.api('/api/connectors', undefined, t.tok);
    const theirs = await t.s.api('/api/connectors', undefined, other);
    assert.equal(typeof mine.d.prompts.google, 'number');
    assert.deepEqual(theirs.d.prompts, {}, 'another account is not affected');
  } finally { await t.stop(); }
});

test('unknown prompt ids are refused, and signed-out callers get nothing', async () => {
  const t = await boot();
  try {
    assert.equal((await t.s.api('/api/connectors/prompt', { id: 'everything' }, t.tok)).status, 400);
    assert.equal((await t.s.api('/api/connectors/prompt', { id: 'channels' })).status, 401, 'signed out');
    assert.deepEqual((await t.s.api('/api/connectors', undefined, t.tok)).d.prompts, {}, 'a refused write saves nothing');
  } finally { await t.stop(); }
});

// ---------- the screens (static checks, like the other owner-app tests) ----------
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

test('owner app: one "Connect your channels" step with WhatsApp (QR) and Gmail, each with Skip, saved on the server', () => {
  const clinic = read('clinic.html');
  assert.match(clinic, /function channelsStep\(/, 'the step exists');
  assert.match(clinic, /Connect your channels/);
  assert.match(clinic, /data-act="ch-skip"/, 'Skip is offered');
  assert.match(clinic, /data-act="ch-wa"/, 'WhatsApp connects by QR inside the step');
  assert.match(clinic, /data-act="ch-gmail"/, 'Gmail is offered');
  assert.match(clinic, /\/api\/connectors\/prompt/, 'the answer is saved on the server');
  assert.match(clinic, /function channelsDue\(\) \{[\s\S]*?prompts/, 'shown only while the server has no answer');
});

test('workplace Google card: its answers are also saved on the server, so it stops on new devices', () => {
  const index = read('index.html');
  assert.match(index, /\/api\/connectors\/prompt/);
  assert.match(index, /\(wpCnSrv\.prompts\|\|\{\}\)\.google/, 'the card reads the server answer');
});
