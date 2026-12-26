// Free (BYOK) OpenRouter pricing plan, conditional onboarding OpenRouter key step, and zero-credit BYOK routing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, startServer } from './helpers.mjs';
import { mockLLM } from './mocks.mjs';
import { TIERS, PLANS, BYOK_PLAN_ID, isByokPlan, planById, planLimits, applyPriceTokens } from '../lib/pricing.js';

const PW = 'Byok-Plan-123!';
const PLATFORM = 'sk-or-v1-platform-' + 'p'.repeat(30);
const USER_OR_KEY = 'sk-or-v1-userbyok-' + 'u'.repeat(30) + '7890';
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

test('pricing config: free_byok tier added alongside existing tiers without shifting indices', () => {
  assert.deepEqual(TIERS.slice(0, 4).map((t) => t.id), ['free', 'standard', 'premium', 'agency']);
  const byok = planById(BYOK_PLAN_ID);
  assert.ok(byok);
  assert.equal(byok.id, 'free_byok');
  assert.equal(byok.priceInr, 0);
  assert.equal(byok.credits, 0);
  assert.equal(byok.byok, true);
  assert.equal(isByokPlan('free_byok'), true);
  assert.equal(isByokPlan('standard'), false);
  assert.equal(planLimits('free_byok').maxLeads, 50);
  assert.equal(planLimits('free_byok').requiresByok, true);
  assert.equal(planLimits('standard').maxLeads, Infinity);
  assert.equal(planLimits('standard').requiresByok, false);
  assert.ok(PLANS.some((p) => p.id === 'free_byok'));
});

test('pricing page & clinic onboarding expose Free (BYOK) OpenRouter option cleanly', () => {
  const pHtml = applyPriceTokens(read('pricing.html'));
  const pJs = applyPriceTokens(read('pricing.js'));
  assert.match(pJs, /id: 'free_byok'/);
  assert.match(pJs, /name: 'Free \(BYOK\)'/);
  assert.match(pJs, /OpenRouter/);
  assert.match(pJs, /\/start\?plan=free_byok#signup/);
  assert.match(pHtml, /\.plans\.four/);
  assert.doesNotMatch(pHtml + pJs, /—/);

  const clinic = read('clinic.html');
  assert.match(clinic, /function isByokSignup\(\)/);
  assert.match(clinic, /data-signup-plan/);
  assert.match(clinic, /Connect your OpenRouter API key/);
  assert.match(clinic, /https:\/\/openrouter\.ai\/keys/);
  assert.match(clinic, /isByokSignup\(\) \|\| !\(meta && meta\.credits\)/);
  assert.match(clinic, /function byokKeyView\(\)/);
  assert.match(clinic, /data-act="byok-key"/);
  assert.match(clinic, /Upgrade to a paid plan \(AI credits included\)/);
});

test('server: Free (BYOK) requires OpenRouter key, routes through user key with 0 platform credits spent, and enforces starter lead cap', async () => {
  const llm = await mockLLM(() => ({ text: 'BYOK draft reply from user OpenRouter key.' }));
  const s = await startServer({
    AI_PROVIDER: 'openrouter',
    AI_CREDITS: 'on',
    OPENROUTER_API_KEY: PLATFORM,
    OPENROUTER_BASE_URL: llm.url,
    OPENROUTER_MODEL: 'mock/byok-model',
    RATE_LIMIT: 'off',
  });
  try {
    // 1. Free (BYOK) user signs up and selects free_byok before onboarding completes
    const signed = await s.api('/api/auth/signup', { email: 'byok-plan@example.com', name: 'BYOK Tester', password: PW });
    assert.equal(signed.status, 200, JSON.stringify(signed.d));
    const tok = signed.d.token;

    const pickPlan = await s.api('/api/clinic/plan', { plan: 'free_byok' }, tok);
    assert.equal(pickPlan.status, 200, JSON.stringify(pickPlan.d));
    assert.equal(pickPlan.d.plan, 'free_byok');
    assert.equal(pickPlan.d.aiKey.source, 'none');
    assert.equal(pickPlan.d.aiKey.byokPlan, true);

    const role = await s.api('/api/clinic/role', { role: 'dental' }, tok);
    assert.equal(role.status, 200, JSON.stringify(role.d));
    assert.equal(role.d.plan, 'free_byok');
    assert.equal(role.d.aiKey.source, 'none');

    // Credits endpoint reports Free (BYOK) plan and initial balance
    const credBefore = await s.api('/api/credits', undefined, tok);
    assert.equal(credBefore.status, 200, JSON.stringify(credBefore.d));
    assert.equal(credBefore.d.plan.plan, 'free_byok');
    const startBalance = credBefore.d.balance;

    // 2. AI call without key on free_byok is blocked with 403 needs_ai_key (never spends platform credits)
    const callsBefore = llm.calls.length;
    const blocked = await s.api('/api/clinic/social/draft', { topic: 'Dental checkup offer' }, tok);
    assert.equal(blocked.status, 403, JSON.stringify(blocked.d));
    assert.equal(blocked.d.error, 'needs_ai_key');
    assert.equal(llm.calls.slice(callsBefore).some((c) => String(c.path).endsWith('/chat/completions')), false);

    // 3. Invalid OpenRouter key is rejected by OpenRouter /api/v1/key check
    const bad = await s.api('/api/ai/key', { provider: 'openrouter', key: 'sk-or-v1-rejected-' + 'x'.repeat(30) }, tok);
    assert.equal(bad.status, 400);
    assert.equal(bad.d.error, 'key_rejected');

    // 4. Valid OpenRouter key is validated, encrypted, and saved
    const saved = await s.api('/api/ai/key', { provider: 'openrouter', key: USER_OR_KEY }, tok);
    assert.equal(saved.status, 200, JSON.stringify(saved.d));
    assert.equal(saved.d.byok.provider, 'openrouter');
    assert.equal(saved.d.byok.hint, '…7890');
    assert.equal(JSON.stringify(saved.d).includes(USER_OR_KEY), false);

    // 5. AI call runs through user's own OpenRouter key and deducts 0 platform credits
    const chatBefore = llm.calls.length;
    const draft = await s.api('/api/clinic/social/draft', { topic: 'Weekend dental camp' }, tok);
    assert.equal(draft.status, 200, JSON.stringify(draft.d));
    const chatCalls = llm.calls.slice(chatBefore).filter((c) => String(c.path).endsWith('/chat/completions'));
    assert.ok(chatCalls.length >= 1, 'expected at least one OpenRouter chat completion call');
    assert.ok(chatCalls.every((c) => c.auth === 'Bearer ' + USER_OR_KEY));
    assert.equal(chatCalls.some((c) => c.auth === 'Bearer ' + PLATFORM), false);

    const credAfter = await s.api('/api/credits', undefined, tok);
    assert.equal(credAfter.d.balance, startBalance, 'Free (BYOK) AI calls must not deduct platform credits');

    // 6. Removing the key blocks AI calls again gracefully
    const del = await s.api('/api/ai/key/delete', {}, tok);
    assert.equal(del.status, 200);
    const blockedAgain = await s.api('/api/clinic/social/draft', { topic: 'After key delete' }, tok);
    assert.equal(blockedAgain.status, 403, JSON.stringify(blockedAgain.d));
    assert.equal(blockedAgain.d.error, 'needs_ai_key');

    // 7. Starter lead cap (50 non-demo leads) on free_byok
    for (let i = 1; i <= 50; i++) {
      const num = '98480' + String(10000 + i);
      const r = await s.api('/api/clinic/enquiries', { name: 'Lead ' + i, phone: num, message: 'Interested' }, tok);
      assert.equal(r.status, 200, 'lead ' + i + ' failed: ' + JSON.stringify(r.d));
    }
    const over = await s.api('/api/clinic/enquiries', { name: 'Lead 51', phone: '9848099999', message: 'One too many' }, tok);
    assert.equal(over.status, 403, JSON.stringify(over.d));
    assert.equal(over.d.error, 'plan_limit');

    // 8. Standard/credits user still works with included platform credits and NO API key needed
    const paidUser = await s.api('/api/auth/signup', { email: 'credits-user@example.com', name: 'Credits Owner', password: PW });
    assert.equal(paidUser.status, 200);
    const ctok = paidUser.d.token;
    const crole = await s.api('/api/clinic/role', { role: 'dental' }, ctok);
    assert.equal(crole.status, 200);
    assert.equal(crole.d.aiKey.source, 'credits');
    const cdraft = await s.api('/api/clinic/social/draft', { topic: 'Included credits post' }, ctok);
    assert.equal(cdraft.status, 200, JSON.stringify(cdraft.d));
  } finally {
    await s.stop();
    await llm.close();
  }
});
