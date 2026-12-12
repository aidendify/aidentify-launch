// METER-5/6/7 (Dec 2026): customer Usage + Plans data, admin cost dashboard, admin plan/top-up grants and the one-time
// conversion of old per-token credit accounts. Only active when METERING=on (lib/gateway.js meteringOn).
import * as M from './metering.js';
import { ACTIONS, METERING, METER_PLANS, EXTRA_PACKS, planCharge, foundingOfferOn, usdToInrLanded, normalizePlanId } from './pricing.js';

const parse = (s, d) => { try { return s ? JSON.parse(s) : d; } catch { return d; } };

// Customer: what /api/credits returns while metering is on (same top-level names the dashboard already reads).
export async function customerView(st, email, { now = Date.now() } = {}) {
  const pool = (await M.poolOf(st, email)) || email;
  const u = await M.usageSummary(st, pool, { now });
  const led = (await M.adapterFor(st).listLedger(pool)).slice(0, 50);
  return {
    metering: true, pooled: pool !== email ? pool : null, plan: { plan: u.plan.id, name: u.plan.name, status: u.plan.status }, enabled: true,
    balance: u.balance.total, low: !!u.low, lowState: u.low, usage: u,
    plans: METER_PLANS.filter((p) => !p.once).map((p) => ({ ...p, monthly: planCharge(p.id), annual: planCharge(p.id, { billing: 'annual' }) })),
    packs: EXTRA_PACKS, foundingOffer: foundingOfferOn(), confirmAt: METERING.confirmAt,
    history: led.map((r) => ({ t: r.created_at, type: r.kind, credits: Number(r.credits), bucket: r.bucket || '', action: r.action || '', label: (ACTIONS[r.action] || {}).label || r.kind })),
  };
}

// Conversion: every customer gets a metering subscription. Paid plan still running → that plan granted for its paid days;
// everyone else → trial (150). Old per-token balances are NOT carried over unless carry=true (then as a 12-month top-up lot).
export async function convertAll(st, { dryRun = true, carry = false, by = 'conversion', now = Date.now() } = {}) {
  const users = parse((await st.get('as_users'))?.v, {}) || {};
  const out = [];
  const { planOf } = await import('./payments.js');
  for (const [email, u] of Object.entries(users)) {
    if (!email || (u && (u.role === 'admin' || u.role === 'staff' || u.kind === 'client'))) continue;
    const existing = await M.getSub(st, email, { now });
    if (existing) { out.push({ email, skip: 'already on metering', plan: existing.plan_id }); continue; }
    const p = await planOf(st, email).catch(() => ({ plan: 'free' }));
    const plan = normalizePlanId(p.plan) || 'trial';
    let oldBal = 0;
    try { const C = await import('./credits.js'); const a = await C.getAccount(st, email); oldBal = a ? Math.max(0, Math.floor(a.balance || 0)) : 0; } catch { /* no old account */ }
    const row = { email, plan, oldBalance: oldBal, carry: carry && oldBal > 0 ? oldBal : 0 };
    if (!dryRun) {
      if (plan === 'trial') await M.ensureSub(st, email, { now });
      else await M.grantPlan(st, email, plan, { by, idempotencyKey: 'convert:' + email, note: 'Conversion from per-token credits', now });
      if (row.carry) await M.grantTopup(st, email, null, { by, idempotencyKey: 'convert-carry:' + email, note: 'Old credit balance carried over', now, credits: row.carry }).catch((e) => { row.carryError = e.message; });
    }
    out.push(row);
  }
  return { dryRun, count: out.length, rows: out };
}

// Admin cost dashboard: per action and per account over a window (real model cost vs credits charged).
export async function adminDashboard(st, { days = 30, now = Date.now() } = {}) {
  const since = now - days * 864e5;
  const events = await M.adapterFor(st).listEvents({ since, limit: 20000 });
  const inrPerCredit = (() => { const p = METER_PLANS.find((x) => x.id === 'standard'); return p ? p.priceInr / p.credits : 0.5; })();
  const byAction = {}, byAccount = {};
  let cached = 0, promptTok = 0;
  for (const e of events) {
    const a = (byAction[e.action] ||= { action: e.action, label: (ACTIONS[e.action] || {}).label || e.action, runs: 0, failed: 0, credits: 0, costInr: 0, escalated: 0 });
    a.runs++; if (e.status === 'failed') a.failed++; a.credits += Number(e.credits) || 0; a.costInr += Number(e.cost_inr) || 0; if (e.escalated) a.escalated++;
    const c = (byAccount[e.account] ||= { account: e.account, credits: 0, costInr: 0 });
    c.credits += Number(e.credits) || 0; c.costInr += Number(e.cost_inr) || 0;
    cached += Number(e.cached_in) || 0; promptTok += Number(e.tokens_in) || 0;
  }
  const actions = Object.values(byAction).map((a) => ({ ...a, costPerCreditInr: a.credits ? +(a.costInr / a.credits).toFixed(4) : null,
    alert: a.credits && a.costInr / a.credits > METERING.costPerCreditAlertInr ? 'cost per credit above ₹' + METERING.costPerCreditAlertInr : '' }));
  const accounts = Object.values(byAccount).map((c) => { const rev = c.credits * inrPerCredit, margin = rev ? Math.round((1 - c.costInr / rev) * 100) : null;
    return { ...c, revenueInr: +rev.toFixed(2), marginPct: margin, alert: margin != null && margin < METERING.marginAlertPct ? 'margin below ' + METERING.marginAlertPct + '%' : '' }; });
  return { days, usdToInr: usdToInrLanded(), cacheHitPct: promptTok ? Math.round((cached / promptTok) * 100) : null, targets: METERING.targets, actions, accounts };
}

export async function meterRoutes({ method, pathname, query, json, st, who, HttpError }) {
  if (!pathname.startsWith('/api/admin/meter')) return undefined;
  if (who.role !== 'admin') throw new HttpError(403, 'admin_only', 'Only an admin can manage credits.');
  const fail = (e) => { throw new HttpError(e.status || 400, e.code || 'bad_request', e.message); };
  if (pathname === '/api/admin/meter' && method === 'GET') return adminDashboard(st, { days: Math.min(365, Number(query.get('days')) || 30) });
  if (pathname === '/api/admin/meter/account' && method === 'GET') { const e = String(query.get('email') || '').toLowerCase(); return { usage: await M.usageSummary(st, e), ledger: await M.adapterFor(st).listLedger(e) }; }
  if (method !== 'POST') return undefined;
  const b = json();
  if (pathname === '/api/admin/meter/grant') { // Step 7: { email, plan, billing } or { email, pack } or { email, credits, note }
    const email = String(b.email || '').trim().toLowerCase(), key = String(b.key || '') || 'admin:' + who.email + ':' + Date.now();
    if (!email) throw new HttpError(400, 'bad_email', 'Which account?');
    try {
      if (b.plan) return { ok: true, sub: await M.grantPlan(st, email, b.plan, { billing: b.billing === 'annual' ? 'annual' : 'monthly', by: who.email, idempotencyKey: key, note: String(b.note || '') }) };
      if (b.pack) return { ok: true, sub: await M.grantTopup(st, email, b.pack, { by: who.email, idempotencyKey: key, note: String(b.note || '') }) };
      if (b.credits) return { ok: true, sub: await M.grantTopup(st, email, null, { by: who.email, idempotencyKey: key, note: String(b.note || 'Admin grant'), credits: Number(b.credits) }) };
    } catch (e) { fail(e); }
    throw new HttpError(400, 'bad_grant', 'Send a plan, a pack or a number of credits.');
  }
  if (pathname === '/api/admin/meter/convert') return convertAll(st, { dryRun: b.dryRun !== false, carry: !!b.carry, by: who.email });
  return undefined;
}
