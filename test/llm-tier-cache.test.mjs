import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SYSTEM_TAIL, sysParts, sysText, cachedSystemParts, tierPlan, aiScope } from '../lib/llm.js';
test('system prompt splits into cached stable prefix + plain variable tail', () => {
  const sys = 'You are Front Desk.' + SYSTEM_TAIL + 'Today is Monday.';
  assert.deepEqual(sysParts(sys), { stable: 'You are Front Desk.', tail: 'Today is Monday.' });
  assert.equal(sysText(sys), 'You are Front Desk.\n\nToday is Monday.');
  assert.equal(sysText('plain'), 'plain');
  const parts = cachedSystemParts(sys, 'anthropic/claude-haiku-5.5');
  assert.deepEqual(parts[0].cache_control, { type: 'ephemeral' }); assert.equal(parts[1].cache_control, undefined);
  assert.equal(cachedSystemParts(sys, 'openai/gpt-5'), null);
});
test('tier routes to FAST / SMART with fallbacks on OpenRouter', async () => {
  process.env.OPENROUTER_API_KEY = 'sk-or-test-not-real';
  const prev = { p: process.env.AI_PROVIDER, m: process.env.AI_MOCK }; delete process.env.AI_MOCK;
  const f = await aiScope({ tier: 'fast' }, async () => tierPlan());
  assert.deepEqual(f.plan.map((x) => x.model), ['anthropic/claude-haiku-5.5', 'anthropic/claude-haiku-4.5']);
  const s = await aiScope({ tier: 'smart' }, async () => tierPlan());
  assert.deepEqual(s.plan.map((x) => x.model), ['anthropic/claude-sonnet-5', 'anthropic/claude-sonnet-4.5']);
  assert.equal(await aiScope({ tier: 'fast', byok: { provider: 'openai', key: 'x' } }, async () => tierPlan()), null);
  delete process.env.OPENROUTER_API_KEY; if (prev.m) process.env.AI_MOCK = prev.m;
});
