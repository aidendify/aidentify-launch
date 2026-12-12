// METER-3 (Dec 2026): runAgentAction — the one gateway every metered AI action goes through.
// 1) checks the paying pool has room (Front Desk may dip to the grace floor), 2) asks for confirmation on big actions,
// 3) runs the work inside an AI scope that tags the tier (fast|smart) and sums every model call's tokens/cost,
// 4) charges the fixed credits ONLY when the work succeeded (a failed model call is never charged), with one idempotency key,
// 5) writes one usage_events row with the real cost (also for free/internal actions, staff and own-key customers).
import { aiScope, aiCtx } from './llm.js';
import { ACTIONS, creditsFor, needsConfirm, usdToInrLanded } from './pricing.js';
import { adapterFor, getSub, ensureSub, room, charge, poolOf, rid, MeterError, balanceOf } from './metering.js';

export async function runAgentAction(st, { account, workspace = null, action, qty = 1, idempotencyKey, exempt = false, confirmed = false, meta = {}, now = Date.now } = {}, fn) {
  const def = ACTIONS[action];
  if (!def) throw new MeterError(400, 'bad_action', 'Unknown action ' + action);
  if (!idempotencyKey) throw new MeterError(400, 'no_key', 'An action needs an idempotency key.');
  const ws = workspace || account;
  const pool = (await poolOf(st, account)) || account;
  const free = exempt || def.internal || creditsFor(action, qty) <= 0;
  if (!free) {
    // A brand-new account has no subscription row until something creates its trial; create it here so the first
    // metered action (often the website build right after sign-up) does not read a null subscription.
    const sub = (await getSub(st, pool, { now: now() })) || (await ensureSub(st, pool, { now: now() }));
    const r = room(sub, action, qty, now());
    if (!r.ok) throw new MeterError(402, 'no_credits', 'Not enough credits for this. Top up to keep going.');
    if (needsConfirm(action, qty) && !confirmed) {
      throw Object.assign(new MeterError(409, 'confirm', `This uses ${r.cost} credits. You have ${Math.floor(r.balance.total)} left.`), { cost: r.cost, left: r.balance.total });
    }
  }
  const A = adapterFor(st);
  const ev = { id: rid('ev_'), account: pool, workspace: ws, action, idempotency_key: idempotencyKey, status: 'running', credits: 0, tier: def.tier,
    models: [], calls: 0, tokens_in: 0, tokens_out: 0, cached_in: 0, cache_write: 0, cost_usd: 0, cost_inr: 0, escalated: false, error: null, meta: { qty, exempt: !!exempt, ...meta }, created_at: now() };
  try { await A.insertEvent(ev); } catch { /* logging never blocks work */ }
  const parent = aiCtx() || {};
  const ctx = { ...parent, tier: def.tier, action, maxTokens: def.maxTokens, sessionId: ws,
    record: (u) => {
      ev.calls++; ev.tokens_in += u.in || u.inTok || 0; ev.tokens_out += u.out || u.outTok || 0;
      ev.cached_in += u.cached || 0; ev.cache_write += u.cacheWrite || 0; ev.cost_usd += Number(u.costUsd ?? u.cost ?? 0) || 0;
      if (u.model && !ev.models.includes(u.model)) ev.models.push(u.model);
      if (u.escalated) ev.escalated = true;
      if (parent.record) { try { parent.record({ ...u, metered: true }); } catch { /* */ } }
    } };
  let out;
  try { out = await aiScope(ctx, fn); } catch (e) {
    ev.status = 'failed'; ev.models = ev.models.join(','); ev.error = String(e?.message || e).slice(0, 300); ev.finished_at = now(); ev.cost_inr = ev.cost_usd * usdToInrLanded();
    try { await A.updateEvent(ev); } catch { /* */ }
    throw e; // nothing charged
  }
  // the work may settle on a bigger action once it knows what it did (Chief that planned across several agents → chief_plan)
  const fin = ctx.finalAction && ACTIONS[ctx.finalAction] && creditsFor(ctx.finalAction, qty) >= creditsFor(action, qty) ? ctx.finalAction : action;
  if (fin !== action) { ev.action = fin; ev.tier = ACTIONS[fin].tier; }
  // Research where every web search failed gave the owner nothing they asked for: no charge.
  const allSearchFailed = ctx.webTries > 0 && ctx.webFails === ctx.webTries;
  if (allSearchFailed) ev.meta = { ...ev.meta, waived: 'web_search_failed' };
  const freeFin = exempt || allSearchFailed || ACTIONS[fin].internal || creditsFor(fin, qty) <= 0;
  let charged = { charged: 0 };
  if (!freeFin) charged = await charge(st, pool, { action: fin, qty, idempotencyKey, eventId: ev.id, workspace: ws, now: now() });
  ev.status = 'ok'; ev.models = ev.models.join(','); ev.credits = charged.charged || 0; ev.finished_at = now(); ev.cost_inr = ev.cost_usd * usdToInrLanded();
  try { await A.updateEvent(ev); } catch { /* */ }
  return { result: out, credits: ev.credits, duplicate: !!charged.duplicate, eventId: ev.id, balance: charged.balance || null };
}
export { balanceOf };
// Inside a metered action: settle on a bigger price-list action once the work shows what it really was (an AI image →
// social_post_with_image, Chief handing work to 2+ agents → chief_plan). Only ever moves up, never down.
export function settleAs(name) {
  const c = aiCtx();
  if (!c || !c.action || !ACTIONS[name]) return;
  const cur = c.finalAction && ACTIONS[c.finalAction] ? c.finalAction : c.action;
  if (creditsFor(name) > creditsFor(cur)) c.finalAction = name;
}

// Metering switch: env METERING=on (staging). Off = the old per-token credits in lib/credits.js keep working unchanged.
export const meteringOn = () => ['on', '1', 'true', 'yes'].includes(String(process.env.METERING || '').trim().toLowerCase());
// Call-site helper: runs fn as one metered action for the account of the current request (lib/aikeys.js withAiFor puts
// { st, email, exempt } in the AI context as ctx.meter). No metering context, metering off, or already inside an action → fn().
// Outside a request (webhooks, cron) pass { st, email } explicitly.
export async function meterAction(action, { qty = 1, key = '', confirmed = false, workspace = null, meta = {}, st = null, email = '', exempt = false } = {}, fn) {
  const c = aiCtx(), m = c?.meter && (!email || c.meter.email === email) ? c.meter : st && email ? { st, email, exempt } : null;
  if (!meteringOn() || !m || !m.email || c?.action) return fn();
  const r = await runAgentAction(m.st, { account: m.email, workspace, action, qty, idempotencyKey: key || rid(action + ':'), exempt: !!m.exempt || !!exempt, confirmed: confirmed || !!m.confirmed, meta }, fn);
  return r.result; // call sites get exactly what fn returned
}
