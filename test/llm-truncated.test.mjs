// Dec 15 clinic test: a social draft came back cut off after 12 words. When a model stops at the token limit, complete()
// asks once more with a bigger limit and flags the answer if it is still cut. The social draft ends on a full sentence.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers.mjs';
import { complete } from '../lib/llm.js';

for (const k of ['AI_PROVIDER', 'AI_MOCK', 'ANTHROPIC_API_KEY', 'AWS_BEARER_TOKEN_BEDROCK', 'OPENAI_API_KEY', 'XAI_API_KEY', 'GOOGLE_AI_API_KEY', 'OLLAMA_BASE_URL', 'AI_FALLBACKS']) delete process.env[k];
process.env.OPENROUTER_API_KEY = 'sk-or-v1-' + 'a'.repeat(40);
const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
const FULL = 'Hyderabad families, Smile Care Dental has open cleaning slots this weekend! Book a visit and keep your smile bright.';

test('a reply cut at the token limit is asked again with a bigger limit, and the full answer is returned', async () => {
  const limits = [];
  globalThis.fetch = async (url, opt) => {
    const b = JSON.parse(opt.body); limits.push(b.max_tokens);
    return b.max_tokens <= 400
      ? json({ choices: [{ finish_reason: 'length', message: { role: 'assistant', content: 'Hyderabad families, Smile Care Dental has open cleaning slots this weekend! Is' } }], usage: { prompt_tokens: 50, completion_tokens: 400 } })
      : json({ choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: FULL } }], usage: { prompt_tokens: 50, completion_tokens: 30 } });
  };
  const r = await complete('Write a post', { max: 400 });
  assert.equal(r.text, FULL);
  assert.equal(r.truncated, undefined);
  assert.deepEqual(limits, [400, 1600]);
});

test('a reply that is still cut after the retry is flagged, and an answer that finished is not retried', async () => {
  let calls = 0;
  globalThis.fetch = async () => { calls++; return json({ choices: [{ finish_reason: 'length', message: { role: 'assistant', content: 'Half a sent' } }] }); };
  const r = await complete('x', { max: 400 });
  assert.equal(r.truncated, true); assert.equal(calls, 2);
  calls = 0;
  globalThis.fetch = async () => { calls++; return json({ choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'Done.' } }] }); };
  const ok = await complete('x', { max: 400 });
  assert.equal(ok.text, 'Done.'); assert.equal(calls, 1);
});

test('the social draft route gives the model room to think and never keeps a post that ends mid-word', () => {
  const src = fs.readFileSync(path.join(ROOT, 'lib/clinic.js'), 'utf8');
  const i = src.indexOf("pathname === '/api/clinic/social/draft'"), seg = src.slice(i, i + 4000);
  assert.match(seg, /agent: 'social' \}\)/); assert.match(seg, /max: 1200/); assert.doesNotMatch(seg, /max: 400/);
  assert.match(seg, /if \(r\.truncated\)/);
});
