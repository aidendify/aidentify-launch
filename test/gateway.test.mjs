import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runAgentAction, settleAs } from '../lib/gateway.js';
import * as M from '../lib/metering.js';
import { noteUsage, aiCtx } from '../lib/llm.js';
function memStore() { const m = new Map(); return {
  async get(k) { return m.has(k) ? { k, v: m.get(k) } : null; }, async put(k, v) { if (v == null) m.delete(k); else m.set(k, v); }, async del(k) { m.delete(k); },
  async update(k, fn) { const n = await fn(m.has(k) ? m.get(k) : null); if (n !== undefined) { if (n == null) m.delete(k); else m.set(k, n); } return n; },
  async listPrefix(p) { return [...m.entries()].filter(([k]) => k.startsWith(p)).map(([k, v]) => ({ k, v })); }, async delMany(ks) { for (const k of ks) m.delete(k); } }; }
const bal = async (st, a) => M.balanceOf(await M.getSub(st, a)).total;

test('success charges fixed credits once; tier and usage recorded', async () => {
  const st = memStore(), a = 'a@x.test'; await M.ensureSub(st, a);
  const r = await runAgentAction(st, { account: a, action: 'frontdesk_reply', idempotencyKey: 'm1' }, async () => { assert.equal(aiCtx().tier, 'fast'); noteUsage({ model: 'anthropic/claude-haiku-5.5', in: 900, out: 80, cost: 0.0002 }); return 'hi'; });
  assert.equal(r.result, 'hi'); assert.equal(r.credits, 1); assert.equal(await bal(st, a), 149);
  const again = await runAgentAction(st, { account: a, action: 'frontdesk_reply', idempotencyKey: 'm1' }, async () => 'hi');
  assert.equal(again.credits, 0); assert.equal(await bal(st, a), 149);
  const ev = (await M.adapterFor(st).listEvents({ account: a })).find((e) => e.id === r.eventId);
  assert.equal(ev.status, 'ok'); assert.equal(ev.tokens_in, 900); assert.equal(ev.models, 'anthropic/claude-haiku-5.5');
  const u = await M.usageSummary(st, a); assert.equal(u.actions[0].action, 'frontdesk_reply'); assert.equal(u.actions[0].credits, 1);
});
test('Chief handing work to 2+ agents settles as chief_plan (5 credits)', async () => {
  const st = memStore(), a = 'd@x.test'; await M.ensureSub(st, a);
  const r = await runAgentAction(st, { account: a, action: 'agent_reply', idempotencyKey: 'c1' }, async () => { const c = aiCtx(); c.finalAction = 'chief_plan'; return 'ok'; });
  assert.equal(r.credits, 5); assert.equal(await bal(st, a), 145);
});
test('failed model call charges nothing (net 0)', async () => {
  const st = memStore(), a = 'b@x.test'; await M.ensureSub(st, a);
  await assert.rejects(runAgentAction(st, { account: a, action: 'chief_plan', idempotencyKey: 'f1' }, async () => { throw new Error('model down'); }), /model down/);
  assert.equal(await bal(st, a), 150);
});
test('big actions need confirmation; exempt (staff / own key) is logged but free; out of credits blocks', async () => {
  const st = memStore(), a = 'c@x.test'; await M.ensureSub(st, a);
  await assert.rejects(runAgentAction(st, { account: a, action: 'website_build', idempotencyKey: 'w1' }, async () => 1), /This uses 100 credits. You have 150 left/);
  await runAgentAction(st, { account: a, action: 'website_build', idempotencyKey: 'w1', confirmed: true }, async () => 1);
  assert.equal(await bal(st, a), 50);
  await runAgentAction(st, { account: a, action: 'website_build', idempotencyKey: 'w2', exempt: true }, async () => 1);
  assert.equal(await bal(st, a), 50);
  await assert.rejects(runAgentAction(st, { account: a, action: 'website_build', idempotencyKey: 'w3', confirmed: true }, async () => 1), /Not enough credits/);
});
test('admin grant, customer view and conversion (dry run, then apply)', async () => {
  const { customerView, convertAll, adminDashboard } = await import('../lib/meter-api.js');
  const st = memStore();
  await st.put('as_users', JSON.stringify({ 'o@x.test': { role: 'customer' }, 'adm@x.test': { role: 'admin' } }), 1);
  const dry = await convertAll(st); assert.equal(dry.dryRun, true); assert.equal(dry.count, 1); assert.equal(await M.getSub(st, 'o@x.test'), null);
  await convertAll(st, { dryRun: false });
  assert.equal(M.balanceOf(await M.getSub(st, 'o@x.test')).total, 150);
  await M.grantTopup(st, 'o@x.test', null, { credits: 40, idempotencyKey: 'adm1' });
  await M.grantTopup(st, 'o@x.test', null, { credits: 40, idempotencyKey: 'adm1' });
  const v = await customerView(st, 'o@x.test'); assert.equal(v.balance, 190); assert.equal(v.metering, true);
  await runAgentAction(st, { account: 'o@x.test', action: 'chief_plan', idempotencyKey: 'z' }, async () => { noteUsage({ model: 'm', in: 100, out: 10, cost: 0.001, cached: 50 }); return 1; });
  const d = await adminDashboard(st); assert.equal(d.actions[0].action, 'chief_plan'); assert.equal(d.cacheHitPct, 50);
});
test('first metered action of a brand-new account (no subscription row yet) creates the trial instead of crashing', async () => {
  const st = memStore(), a = 'new@x.test';
  assert.equal(await M.getSub(st, a), null);
  const r = await runAgentAction(st, { account: a, action: 'frontdesk_reply', idempotencyKey: 'n1' }, async () => 'hi');
  assert.equal(r.credits, 1); assert.equal(await bal(st, a), 149);
});
test('a request where every web search failed is not charged; one that found results is', async () => {
  const st = memStore(), a = 'web@x.test'; await M.ensureSub(st, a);
  const r = await runAgentAction(st, { account: a, action: 'agent_reply', idempotencyKey: 'w1' }, async () => { const c = aiCtx(); c.webTries = 3; c.webFails = 3; return 'no results'; });
  assert.equal(r.credits, 0); assert.equal(await bal(st, a), 150);
  const r2 = await runAgentAction(st, { account: a, action: 'agent_reply', idempotencyKey: 'w2' }, async () => { const c = aiCtx(); c.webTries = 2; c.webFails = 1; return 'ok'; });
  assert.equal(r2.credits, 1); assert.equal(await bal(st, a), 149);
});
test('settleAs follows the price list and only moves up: AI image post 15, Chief plan 5, never below the base action', async () => {
  const st = memStore(), a = 'settle@x.test'; await M.ensureSub(st, a);
  const r = await runAgentAction(st, { account: a, action: 'agent_reply', idempotencyKey: 's1' }, async () => { settleAs('chief_plan'); settleAs('social_post_with_image'); settleAs('chief_plan'); return 'ok'; });
  assert.equal(r.credits, 15); assert.equal(await bal(st, a), 135);
  const r2 = await runAgentAction(st, { account: a, action: 'weekly_report', idempotencyKey: 's2', confirmed: true }, async () => { settleAs('chief_plan'); return 'ok'; });
  assert.equal(r2.credits, 20);
  const r3 = await runAgentAction(st, { account: a, action: 'lead_capture', idempotencyKey: 's3' }, async () => null);
  assert.equal(r3.credits, 2);
});
