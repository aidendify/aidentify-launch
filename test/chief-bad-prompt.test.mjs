// CHIEF-2: Chief answered "bad_prompt  Try again" to every message.
// The plain (no tools) answer built a prompt from business context + sources + history + the owner's message and sent it to
// ai() with the 12,000 character limit. Big context, or a pasted CSV, went over it and the owner saw only the raw code.
// What these tests cannot prove: how a live model answers a long CSV (needs a real AI key).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.mjs';
import { fitWpPrompt } from '../lib/backend.js';

const PW = 'Clinic-pass-123!';
const MOCK = { RATE_LIMIT: 'off', AI_PROVIDER: 'mock', AI_MOCK: 'on', CLINIC_DEMO_PLATFORM_KEY: '1' };

// a stand-in for wpPrompt: fixed preamble + app + history + sources + question
const build = (q, src, hist, app) => 'RULES\n' + app + hist.map((m) => m.t).join('\n') + src.map((s) => s.text).join('\n') + '\nQuestion: ' + q;
const sources = (n) => Array.from({ length: n }, (_, i) => ({ text: 'S' + i + 'x'.repeat(1400) }));
const hist = (n) => Array.from({ length: n }, () => ({ r: 'u', t: 'h'.repeat(800) }));

test('fitWpPrompt: a prompt that already fits is left alone', () => {
  const r = fitWpPrompt(build, { q: 'hello', src: sources(2), hist: hist(1), app: 'a'.repeat(500) });
  assert.deepEqual(r.opt, {});
  assert.ok(r.prompt.length <= 12000);
  assert.match(r.prompt, /S1x/);
});

test('fitWpPrompt: big context is trimmed to fit the normal limit and the question is kept', () => {
  const r = fitWpPrompt(build, { q: 'what all can u do for me', src: sources(16), hist: hist(7), app: 'a'.repeat(16000) });
  assert.deepEqual(r.opt, {}, 'no long limit needed for a short question');
  assert.ok(r.prompt.length <= 12000, 'length ' + r.prompt.length);
  assert.ok(r.prompt.endsWith('Question: what all can u do for me'));
});

test('fitWpPrompt: a long message (pasted CSV) goes through the long limit, whole', () => {
  const q = 'send custom promotional mail\n' + 'name,email\n'.repeat(2000); // ~24,000
  const r = fitWpPrompt(build, { q, src: sources(16), hist: hist(7), app: 'a'.repeat(16000) });
  assert.equal(r.opt.long, true);
  assert.ok(r.prompt.length > 12000 && r.prompt.length <= 40000, 'length ' + r.prompt.length);
  assert.ok(r.prompt.endsWith(q), 'the owner\'s message is not cut when it fits the long limit');
});

test('fitWpPrompt: a message beyond even the long limit is cut to fit, never rejected', () => {
  const r = fitWpPrompt(build, { q: 'z'.repeat(40000), src: sources(16), hist: hist(7), app: 'a'.repeat(16000) });
  assert.equal(r.opt.long, true);
  assert.ok(r.prompt.length <= 40000, 'length ' + r.prompt.length);
});

test('Chief plain answer: large context and a pasted CSV get an answer, not bad_prompt', async () => {
  const s = await startServer(MOCK);
  try {
    const tok = (await s.api('/api/auth/signup', { email: 'bp@example.com', name: 'Prompt Owner', password: PW })).d.token;
    const history = Array.from({ length: 6 }, (_, i) => ({ r: i % 2 ? 'a' : 'u', t: 'earlier message '.repeat(60) }));
    const app = 'Records and actions this business can do. '.repeat(250); // the page sends up to 9,000
    // plain:true is the same path Chief falls back to when the tool-using run fails
    const short = await s.api('/api/workplace/chat', { message: 'what all can u do for me', plain: true, app, history }, tok);
    assert.equal(short.status, 200, JSON.stringify(short.d));
    assert.ok(String(short.d.answer).length > 0);

    const csv = 'send custom promotional mail.\n\n[Attached file: Customers - Sheet1.csv]\n' + 'Siva Reddy K,919014592723,siva@example.com\n'.repeat(400); // ~17,000
    const big = await s.api('/api/workplace/chat', { message: csv, plain: true, app, history }, tok);
    assert.equal(big.status, 200, JSON.stringify(big.d));
    assert.notEqual(big.d.error, 'bad_prompt');
    assert.ok(String(big.d.answer).length > 0);
  } finally { await s.stop(); }
});
