// ONB-7.1: owners are served by the PLATFORM key. They never see, enter or need an AI key, and a missing, placeholder or
// refused platform key degrades to templates instead of a dead end. Per-owner limits protect the shared key.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, startServer } from './helpers.mjs';
import { mockLLM } from './mocks.mjs';

const PW = 'Clinic-pass-123!';
const PLATFORM = 'sk-or-v1-platform-' + 'p'.repeat(30);
const PROFILE = { biz: 'Rao Studio', city: 'Pune', services: 'Discovery calls and follow-ups', prices: '₹4,000 a session', audience: 'Founders', offer: 'A Thursday session' };

async function owner(s, email) {
  const signed = await s.api('/api/auth/signup', { email, name: 'Owner One', password: PW });
  assert.equal(signed.status, 200, JSON.stringify(signed.d));
  const token = signed.d.token;
  assert.equal((await s.api('/api/clinic/profile', PROFILE, token)).status, 200);
  const role = await s.api('/api/clinic/role', { role: 'coach' }, token);
  assert.equal(role.status, 200, JSON.stringify(role.d));
  return { token, role };
}
const finishBody = { tone: 'Short and warm', phone: '919812340099', ack: true };

test('per-owner daily limit holds even when no pool budget is set, and its message never tells an owner to add a key', async () => {
  const llm = await mockLLM(() => ({ text: 'Hello from the model.' }));
  const s = await startServer({ AI_PROVIDER: 'openrouter', OPENROUTER_API_KEY: PLATFORM, OPENROUTER_BASE_URL: llm.url, OPENROUTER_MODEL: 'mock/model', PLATFORM_AI_USER_DAILY_CALLS: '2', RATE_LIMIT: 'off' });
  try {
    const { token } = await owner(s, 'cap@example.com');
    // setting the business up already used part of today's allowance (the role step makes one call), so count what is left
    let ok = 0, over;
    for (let k = 0; k < 6 && !over; k++) { const r = await s.api('/api/ai', { prompt: 'hi ' + k }, token); if (r.status === 200) ok++; else over = r; }
    assert.ok(over, 'the cap must trip within 6 calls'); assert.ok(ok >= 1 && ok <= 2, 'allowance of 2 calls, counted: ' + ok);
    assert.equal(over.status, 429, JSON.stringify(over.d));
    assert.equal(over.d.error, 'platform_cap');
    assert.match(over.d.message, /allowance/i);
    assert.doesNotMatch(over.d.message, /AI key|OpenRouter key|Settings/);
    // another owner has their own allowance
    const two = await owner(s, 'cap2@example.com');
    assert.equal((await s.api('/api/ai', { prompt: 'hello' }, two.token)).status, 200);
  } finally { await s.stop(); await llm.close(); }
});

test('keyyy (placeholder) on the server: setup finishes with templates, a post draft works, no provider error reaches the owner', async () => {
  const s = await startServer({ AI_PROVIDER: 'openrouter', OPENROUTER_API_KEY: 'keyyy', RATE_LIMIT: 'off' });
  try {
    const { token, role } = await owner(s, 'keyyy@example.com');
    assert.equal(role.d.aiKey.source, 'none');
    assert.doesNotMatch(role.d.aiKey.label, /Save your AI key|Settings/);
    const fin = await s.api('/api/clinic/setup/finish', finishBody, token);
    assert.equal(fin.status, 200, JSON.stringify(fin.d));
    assert.equal(fin.d.drafts.length, 3);
    assert.ok(fin.d.drafts.every((d) => d.status === 'pending'));
    const post = await s.api('/api/clinic/social/draft', { topic: 'Thursday session' }, token);
    assert.equal(post.status, 200, JSON.stringify(post.d));
    assert.doesNotMatch(JSON.stringify([fin.d, post.d]), /401|upstream|provider answered|needs_ai_key/i);
  } finally { await s.stop(); }
});

test('a platform key the provider refuses (401) never breaks a screen that has a template to fall back on', async () => {
  const llm = await mockLLM(() => ({ text: 'unused' }));
  const s = await startServer({ AI_PROVIDER: 'openrouter', OPENROUTER_API_KEY: 'sk-or-v1-rejected-' + 'r'.repeat(30), OPENROUTER_BASE_URL: llm.url, RATE_LIMIT: 'off' });
  try {
    const { token } = await owner(s, 'refused@example.com');
    const fin = await s.api('/api/clinic/setup/finish', finishBody, token);
    assert.equal(fin.status, 200, JSON.stringify(fin.d));
    assert.equal(fin.d.drafts.length, 3);
    const post = await s.api('/api/clinic/social/draft', { topic: 'Open day' }, token);
    assert.equal(post.status, 200, JSON.stringify(post.d));
    assert.doesNotMatch(JSON.stringify([fin.d, post.d]), /invalid key|rejected|upstream|401/i);
  } finally { await s.stop(); await llm.close(); }
});

test('OWNER_AI_BYOK_ONLY=1 brings back the old rule for a server that wants every owner to bring a key', async () => {
  const llm = await mockLLM(() => ({ text: 'x' }));
  const s = await startServer({ AI_PROVIDER: 'openrouter', OPENROUTER_API_KEY: PLATFORM, OPENROUTER_BASE_URL: llm.url, OWNER_AI_BYOK_ONLY: '1', RATE_LIMIT: 'off' });
  try {
    const { token, role } = await owner(s, 'legacy@example.com');
    assert.equal(role.d.aiKey.source, 'none');
    const fin = await s.api('/api/clinic/setup/finish', finishBody, token);
    assert.equal(fin.status, 400, JSON.stringify(fin.d)); assert.equal(fin.d.error, 'needs_ai_key');
    const post = await s.api('/api/clinic/social/draft', { topic: 'Open day' }, token);
    assert.equal(post.status, 403); assert.equal(post.d.error, 'needs_ai_key');
    assert.equal(llm.calls.filter((c) => String(c.path).endsWith('/chat/completions')).length, 0);
  } finally { await s.stop(); await llm.close(); }
});

test('the mock/test AI does not count as a platform key, so tests are never throttled by owner limits', async () => {
  const s = await startServer({ AI_PROVIDER: 'mock', AI_MOCK: 'on', PLATFORM_AI_USER_DAILY_CALLS: '1', RATE_LIMIT: 'off' });
  try {
    const { token } = await owner(s, 'mock@example.com');
    for (let i = 0; i < 3; i++) { const r = await s.api('/api/ai', { prompt: 'hi ' + i }, token); assert.notEqual(r.status, 429, JSON.stringify(r.d)); }
  } finally { await s.stop(); }
});

test('the Chief page no longer shows an owner an "AI key" menu item', () => {
  const src = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert.doesNotMatch(src, /data-act="aikey"/);
});
