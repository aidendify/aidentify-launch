// ONB-7.0: a placeholder AI key ("keyyy" from .env.example) is NOT a key. With it the app must behave exactly like "no key"
// (templates and record answers), not fail every AI call with a real 401.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { startServer, ROOT } from './helpers.mjs';
import { realKey, providerOn, llmReady, platformAiOn, imageKeys, PROVIDERS } from '../lib/llm.js';
import { publicView } from '../lib/settings.js';

const NAMES = ['ANTHROPIC_API_KEY', 'OPENROUTER_API_KEY', 'AWS_BEARER_TOKEN_BEDROCK', 'OPENAI_API_KEY', 'XAI_API_KEY', 'GOOGLE_AI_API_KEY', 'OLLAMA_BASE_URL', 'AI_PROVIDER', 'AI_MOCK'];
const withEnv = async (set, fn) => {
  const keep = Object.fromEntries(NAMES.map((k) => [k, process.env[k]]));
  for (const k of NAMES) delete process.env[k];
  Object.assign(process.env, set);
  try { return await fn(); } finally { for (const k of NAMES) { if (keep[k] === undefined) delete process.env[k]; else process.env[k] = keep[k]; } }
};

test('realKey: placeholders and blanks are not keys; short test keys and real-looking keys are', () => {
  for (const no of ['', '   ', undefined, null, 'keyyy', 'KEYYY', 'keyyyy', ' keyyy ', 'changeme', 'change-me', 'replace_me', 'your-key-here', 'your_api_key', 'your key', 'xxx', 'XXXXXXXX', 'placeholder', 'todo']) assert.equal(realKey(no), false, JSON.stringify(no));
  for (const yes of ['or', 'bk', 'x-key', 'sk-or-real-looking-key-000000', 'sk-abc123', 'key', 'keys-2026', 'AKIA-real-1234']) assert.equal(realKey(yes), true, yes);
});

test('keyyy in every provider variable: no provider is on, the platform has no AI, no image key', async () => {
  await withEnv({ OPENROUTER_API_KEY: 'keyyy', AI_PROVIDER: 'openrouter' }, () => {
    for (const p of PROVIDERS) assert.equal(providerOn(p), false, p);
    assert.equal(llmReady(), false);
    assert.equal(platformAiOn(), false);
    assert.deepEqual(imageKeys(), {});
  });
  await withEnv({ ANTHROPIC_API_KEY: 'keyyy', OPENAI_API_KEY: 'changeme', AWS_BEARER_TOKEN_BEDROCK: 'your-key-here' }, () => {
    assert.equal(llmReady(), false); assert.equal(platformAiOn(), false); assert.deepEqual(imageKeys(), {});
  });
});

test('a real-looking key turns the provider on, and keyyy next to it does not hide it', async () => {
  await withEnv({ OPENROUTER_API_KEY: 'sk-or-real-looking-key-000000' }, () => {
    assert.equal(providerOn('openrouter'), true);
    assert.equal(llmReady(), true); assert.equal(platformAiOn(), true);
    assert.ok(imageKeys().openrouter);
  });
  await withEnv({ OPENROUTER_API_KEY: 'keyyy', OPENAI_API_KEY: 'sk-abc123' }, () => {
    assert.equal(providerOn('openrouter'), false); assert.equal(providerOn('openai'), true); assert.equal(llmReady(), true);
  });
  await withEnv({ OLLAMA_BASE_URL: 'http://localhost:11434' }, () => assert.equal(platformAiOn(), true, 'a local model address is not a key and still counts'));
});

test('Settings shows a placeholder AI key as "not set"; a real one as set (with only its last 4)', async () => {
  const keep = process.env.OPENROUTER_API_KEY;
  try {
    process.env.OPENROUTER_API_KEY = 'keyyy';
    assert.equal(publicView().OPENROUTER_API_KEY.set, false);
    process.env.OPENROUTER_API_KEY = 'sk-or-real-looking-key-000000';
    const v = publicView().OPENROUTER_API_KEY;
    assert.equal(v.set, true); assert.equal(v.last4, '0000');
  } finally { if (keep === undefined) delete process.env.OPENROUTER_API_KEY; else process.env.OPENROUTER_API_KEY = keep; }
});

test('a server started with OPENROUTER_API_KEY=keyyy answers Chief from records instead of failing with a provider 401', async () => {
  const s = await startServer({ RATE_LIMIT: 'off', OPENROUTER_API_KEY: 'keyyy', AI_PROVIDER: 'openrouter' });
  try {
    const tok = (await s.api('/api/auth/signup', { email: 'owner@example.com', name: 'Dr Rao', password: 'Clinic-pass-123!' })).d.token;
    assert.ok(tok);
    const r = await s.api('/api/workplace/chat', { message: 'what should I do today?' }, tok);
    assert.equal(r.status, 200, JSON.stringify(r.d));
    assert.doesNotMatch(JSON.stringify(r.d), /401|upstream|provider answered with an error/i);
    assert.notEqual(r.d.mode, 'agent', 'no AI turn was attempted');
  } finally { await s.stop(); }
});

test('.env.example exists, holds only the keyyy placeholder as a key, and CI can copy it', () => {
  const txt = fs.readFileSync(path.join(ROOT, '.env.example'), 'utf8');
  assert.match(txt, /^OPENROUTER_API_KEY=keyyy+$/m); // keyyyy (ENV-1): any run of y counts as the placeholder
  assert.doesNotMatch(txt, /sk-or-|sk-ant-|xox[bpa]-|ghp_|github_pat_/);
  for (const line of txt.split(/\r?\n/)) { const m = /^([A-Z][A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD))=(.+)$/.exec(line); if (m) assert.ok(realKey(m[2]) === false, `${m[1]} must be empty or a placeholder`); }
  assert.match(fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8'), /cp \.env\.example \.env/);
});

test('.gitignore lets .env.example be committed (a later ".env*" rule used to hide it from every clone) and still hides the real .env', () => {
  const ignored = (p) => spawnSync('git', ['check-ignore', '-q', p], { cwd: ROOT }).status;
  if (spawnSync('git', ['--version']).status !== 0) return; // no git here: nothing to check
  assert.equal(ignored('.env.example'), 1, '.env.example must not be ignored');
  assert.equal(ignored('.env'), 0, 'the real .env must stay ignored');
  assert.equal(ignored('data/kv.json'), 0, 'data/ must stay ignored');
});
