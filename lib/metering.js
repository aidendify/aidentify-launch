// METER-1 (Dec 2026): plans, credit buckets and the append-only credit ledger.
//
//   Every number comes from lib/pricing.js (config/pricing.js): plans, top-up packs, credits per action, grace floor.
//   An account's subscription row holds its live buckets; every change to it also writes one credit_ledger row with a
//   unique idempotency_key, so the same charge or grant can never land twice.
//
//   Buckets and order:  plan credits first (reset on each billing date, no rollover), then top-up lots oldest-first
//                       (each lot lasts 12 months). Front Desk replies may go into a grace debt down to −50; every
//                       other action needs enough credits left. Grace debt is repaid first from the next grant.
//   Agency accounts:    the agency owner's subscription is the pool; client workspaces spend from it (workspace column).
//
// Storage: Postgres tables (plans, subscriptions, credit_ledger, usage_events; migrations 26-49 in lib/db.js, Row-Level
// Security per tenant) when the store has SQL, else key-value rows (file store, tests): as_msub / as_mled / as_mevt / as_midem.
import crypto from 'node:crypto';
import { meterPlan, normalizePlanId, creditsFor, METERING, TOPUP_VALID_MONTHS, topupPack, planCharge, foundingOfferOn, FOUNDING_OFFER, TRIAL, ACTIONS } from './pricing.js';

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const parse = (s, d) => { try { return s == null ? d : JSON.parse(s); } catch { return d; } };
const lower = (s) => String(s || '').trim().toLowerCase();
export const DAY = 864e5;
export const rid = (p) => p + Date.now().toString(36) + crypto.randomBytes(5).toString('hex');
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex').slice(0, 32);
// calendar month steps on the same day of month (31 Jan + 1 month = 28/29 Feb)
export function addMonths(t, n) {
  const d = new Date(t), day = d.getUTCDate();
  d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + n);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d.getTime();
}
export class MeterError extends Error {
  constructor(status, code, message, extra = {}) { super(message); this.status = status; this.code = code; Object.assign(this, extra); }
}

/* ======================= storage ======================= */
const ts = (ms) => (ms ? new Date(Number(ms)).toISOString() : null);
const ms = (v) => (v == null ? null : v instanceof Date ? v.getTime() : typeof v === 'number' ? v : Date.parse(v));

function sqlAdapter(st) {
  const N = st.meterNames, q = (t, p) => st.sql(t, p);
  const evRow = (r) => ({ ...r, credits: Number(r.credits) || 0, cost_usd: Number(r.cost_usd) || 0, cost_inr: Number(r.cost_inr) || 0, created_at: ms(r.created_at), finished_at: ms(r.finished_at) });
  const ledRow = (r) => ({ ...r, id: String(r.id), credits: Number(r.credits) || 0, plan_after: r.plan_after == null ? null : Number(r.plan_after), topup_after: r.topup_after == null ? null : Number(r.topup_after), created_at: ms(r.created_at), expires_at: ms(r.expires_at) });
  return {
    kind: 'sql',
    async getSub(acc) { const r = (await q(`select state, ver from ${N.subscriptions} where account = $1`, [acc]))[0]; return r ? { sub: typeof r.state === 'string' ? parse(r.state, null) : r.state, ver: Number(r.ver) } : null; },
    async casSub(acc, ver, s) {
      const cols = [s.plan_id, s.status, s.billing, ts(s.period_start), ts(s.period_end), ts(s.paid_until), r2(s.plan_left), r2(topupLeft(s)), JSON.stringify(s)];
      const r = ver == null
        ? await q(`insert into ${N.subscriptions} (account, tenant_id, plan_id, status, billing, period_start, period_end, paid_until, plan_left, topup_left, state)
                   values ($1, ${N.tenantFn}($1), $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb) on conflict (account) do nothing returning ver`, [acc, ...cols])
        : await q(`update ${N.subscriptions} set plan_id = $2, status = $3, billing = $4, period_start = $5, period_end = $6, paid_until = $7, plan_left = $8, topup_left = $9,
                   state = $10::jsonb, ver = ver + 1, updated_at = now() where account = $1 and ver = $11 returning ver`, [acc, ...cols, ver]);
      return r.length > 0;
    },
    async findLedger(acc, key) { const r = (await q(`select * from ${N.ledger} where idempotency_key = $1`, [key]))[0]; return r ? ledRow(r) : null; },
    async insertLedger(row) {
      const r = await q(`insert into ${N.ledger} (tenant_id, account, workspace, kind, bucket, credits, plan_after, topup_after, action, usage_event_id, idempotency_key, detail, expires_at, created_by, created_at)
        values (${N.tenantFn}($1), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12, $13, coalesce($14::timestamptz, now())) on conflict (idempotency_key) do nothing returning id`,
        [row.account, row.workspace || null, row.kind, row.bucket || null, r2(row.credits), row.plan_after ?? null, row.topup_after ?? null, row.action || null, row.usage_event_id || null,
          row.idempotency_key, JSON.stringify(row.detail || {}), ts(row.expires_at), row.created_by || null, ts(row.created_at)]);
      return r.length ? 'ok' : 'dup';
    },
    async listLedger(acc, since = 0, limit = 500) { return (await q(`select * from ${N.ledger} where ($1::text is null or account = $1) and created_at >= $2 order by created_at desc, id desc limit $3`, [acc || null, ts(since || 1), limit])).map(ledRow); },
    async insertEvent(e) {
      await q(`insert into ${N.events} (id, tenant_id, account, workspace, action, idempotency_key, status, credits, tier, models, calls, tokens_in, tokens_out, cached_in, cache_write, cost_usd, cost_inr, escalated, error, meta, created_at, finished_at)
        values ($1, ${N.tenantFn}($2), $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19::jsonb, coalesce($20::timestamptz, now()), $21)`,
        [e.id, e.account, e.workspace || null, e.action, e.idempotency_key || null, e.status, r2(e.credits), e.tier || null, e.models || '', e.calls || 0, e.tokens_in || 0, e.tokens_out || 0, e.cached_in || 0, e.cache_write || 0,
          +(e.cost_usd || 0).toFixed(6), +(e.cost_inr || 0).toFixed(4), !!e.escalated, e.error || null, JSON.stringify(e.meta || {}), ts(e.created_at), ts(e.finished_at)]);
    },
    async updateEvent(e) {
      await q(`update ${N.events} set status = $2, credits = $3, tier = $4, models = $5, calls = $6, tokens_in = $7, tokens_out = $8, cached_in = $9, cache_write = $10, cost_usd = $11, cost_inr = $12,
        escalated = $13, error = $14, meta = $15::jsonb, finished_at = $16, action = $17 where id = $1`,
        [e.id, e.status, r2(e.credits), e.tier || null, e.models || '', e.calls || 0, e.tokens_in || 0, e.tokens_out || 0, e.cached_in || 0, e.cache_write || 0, +(e.cost_usd || 0).toFixed(6), +(e.cost_inr || 0).toFixed(4),
          !!e.escalated, e.error || null, JSON.stringify(e.meta || {}), ts(e.finished_at), e.action]);
    },
    async listEvents({ account = null, since = 0, until = null, limit = 5000 } = {}) {
      return (await q(`select * from ${N.events} where ($1::text is null or account = $1) and created_at >= $2 and ($3::timestamptz is null or created_at < $3) order by created_at desc limit $4`, [account, ts(since || 1), ts(until), limit])).map(evRow);
    },
    async listSubs() { return (await q(`select state, ver from ${N.subscriptions}`, [])).map((r) => (typeof r.state === 'string' ? parse(r.state, null) : r.state)).filter(Boolean); },
    async forget(acc) { await q(`delete from ${N.events} where account = $1`, [acc]); await q(`delete from ${N.ledger} where account = $1`, [acc]); await q(`delete from ${N.subscriptions} where account = $1`, [acc]); },
  };
}

function kvAdapter(st) {
  const SUB = 'as_msub:', LED = 'as_mled:', EVT = 'as_mevt:', IDEM = 'as_midem:';
  const accOfKey = (key) => String(key).split('|')[0];
  return {
    kind: 'kv',
    async getSub(acc) { const r = parse((await st.get(SUB + acc))?.v, null); return r ? { sub: r.sub, ver: r.ver } : null; },
    async casSub(acc, ver, s) {
      let ok = false;
      await st.update(SUB + acc, (cur) => {
        const c = parse(cur, null);
        if ((c ? c.ver : null) !== (ver == null ? null : ver)) return undefined;
        ok = true; return JSON.stringify({ sub: s, ver: (ver || 0) + 1 });
      });
      return ok;
    },
    async findLedger(acc, key) { const id = parse((await st.get(IDEM + (acc || accOfKey(key)) + ':' + sha(key)))?.v, null); if (!id) return null; return parse((await st.get(LED + (acc || accOfKey(key)) + ':' + id))?.v, null); },
    async insertLedger(row) {
      const id = (row.created_at || Date.now()).toString(36).padStart(9, '0') + '-' + crypto.randomBytes(4).toString('hex');
      let dup = false;
      await st.update(IDEM + row.account + ':' + sha(row.idempotency_key), (cur) => { if (cur) { dup = true; return undefined; } return JSON.stringify(id); });
      if (dup) return 'dup';
      await st.put(LED + row.account + ':' + id, JSON.stringify({ ...row, id, created_at: row.created_at || Date.now() }), Date.now());
      return 'ok';
    },
    async listLedger(acc, since = 0, limit = 500) {
      const rows = (await st.listPrefix(LED + (acc ? acc + ':' : ''))).map((r) => parse(r.v, null)).filter((x) => x && (x.created_at || 0) >= since);
      return rows.sort((a, b) => b.created_at - a.created_at || String(b.id).localeCompare(String(a.id))).slice(0, limit);
    },
    async insertEvent(e) { await st.put(EVT + e.account + ':' + e.id, JSON.stringify({ ...e, created_at: e.created_at || Date.now() }), Date.now()); },
    async updateEvent(e) { await st.put(EVT + e.account + ':' + e.id, JSON.stringify(e), Date.now()); },
    async listEvents({ account = null, since = 0, until = null, limit = 5000 } = {}) {
      const rows = (await st.listPrefix(EVT + (account ? account + ':' : ''))).map((r) => parse(r.v, null)).filter((x) => x && (x.created_at || 0) >= since && (until == null || x.created_at < until));
      return rows.sort((a, b) => b.created_at - a.created_at).slice(0, limit);
    },
    async listSubs() { return (await st.listPrefix(SUB)).map((r) => parse(r.v, null)).filter(Boolean).map((x) => x.sub); },
    async forget(acc) {
      const keys = [SUB + acc, ...(await st.listPrefix(LED + acc + ':')).map((r) => r.k), ...(await st.listPrefix(EVT + acc + ':')).map((r) => r.k), ...(await st.listPrefix(IDEM + acc + ':')).map((r) => r.k)];
      if (st.delMany) await st.delMany(keys); else for (const k of keys) await st.del(k);
    },
  };
}
export const adapterFor = (st) => (st && typeof st.sql === 'function' && st.meterNames ? sqlAdapter(st) : kvAdapter(st));

/* ======================= pure state math ======================= */
export function topupLeft(s, now = Date.now()) { return r2((s.lots || []).filter((l) => l.left > 0 && l.expires_at > now).reduce((n, l) => n + l.left, 0)); }
export function balanceOf(s, now = Date.now()) {
  const plan = r2(Math.max(0, s.plan_left || 0)), topup = topupLeft(s, now), debt = r2(s.debt || 0);
  return { plan, topup, debt, total: r2(plan + topup - debt) };
}
function newTrial(acc, now) {
  return { v: 1, account: acc, plan_id: 'trial', status: 'trialing', billing: 'trial', period_start: now, period_end: now + TRIAL.days * DAY, paid_until: now + TRIAL.days * DAY,
    plan_left: TRIAL.credits, plan_granted: TRIAL.credits, debt: 0, lots: [], founding_until: null, warned: {}, created_at: now, updated_at: now };
}
// Repays grace debt from fresh credits. → { credits left to add, repaid }
function repay(s, amount) { const debt = r2(s.debt || 0), repaid = r2(Math.min(debt, amount)); s.debt = r2(debt - repaid); return { add: r2(amount - repaid), repaid }; }

// Brings a subscription up to `now`: expires top-up lots, resets plan credits on each billing date (unused plan credits
// are dropped, no rollover) and grants the next month's credits while the plan is paid. → { s, rows } (ledger rows to add).
export function roll(s0, now = Date.now()) {
  const s = structuredClone(s0), rows = [];
  for (const l of s.lots || []) {
    if (l.left > 0 && l.expires_at <= now) { rows.push({ kind: 'expire_topup', bucket: 'topup', credits: -l.left, idem: `expire_topup:${s.account}:${l.lot}`, detail: { lot: l.lot }, at: l.expires_at }); l.left = 0; }
  }
  s.lots = (s.lots || []).filter((l) => l.left > 0 || l.expires_at > now - 400 * DAY);
  let guard = 0;
  while (s.period_end && now >= s.period_end && guard++ < 60 && s.status !== 'expired') {
    if (s.plan_left > 0) rows.push({ kind: 'expire_plan', bucket: 'plan', credits: -s.plan_left, idem: `expire_plan:${s.account}:${s.plan_id}:${s.period_start}`, detail: { plan: s.plan_id, period_start: s.period_start }, at: s.period_end });
    s.plan_left = 0;
    const start = s.period_end;
    if (s.status === 'active' && s.paid_until && start < s.paid_until) {
      const p = meterPlan(s.plan_id);
      s.period_start = start; s.period_end = addMonths(start, 1);
      const { add, repaid } = repay(s, p.credits);
      s.plan_left = add; s.plan_granted = p.credits;
      s.warned = {};
      rows.push({ kind: 'grant_plan', bucket: 'plan', credits: p.credits, idem: `grant_plan:${s.account}:${s.plan_id}:${start}`, detail: { plan: s.plan_id, billing: s.billing, period_start: start, renewal: true, repaid }, at: start });
    } else {
      s.status = 'expired';
    }
  }
  return { s, rows };
}

// Takes `cost` credits. plan first, then top-up lots oldest-first (by expiry), then (Front Desk only) grace debt.
// → { s, split: { plan, lots:[{lot,n}], grace, absorbed }, charged }
export function take(s0, cost, { grace = false, force = false, now = Date.now() } = {}) {
  const s = structuredClone(s0);
  let need = r2(cost);
  const split = { plan: 0, lots: [], grace: 0, absorbed: 0 };
  const fromPlan = r2(Math.min(Math.max(0, s.plan_left), need)); s.plan_left = r2(s.plan_left - fromPlan); split.plan = fromPlan; need = r2(need - fromPlan);
  for (const l of [...(s.lots || [])].filter((x) => x.left > 0 && x.expires_at > now).sort((a, b) => a.expires_at - b.expires_at || a.at - b.at)) {
    if (need <= 0) break;
    const n = r2(Math.min(l.left, need)); l.left = r2(l.left - n); need = r2(need - n); split.lots.push({ lot: l.lot, n });
  }
  for (const l of s.lots || []) { const t = split.lots.find((x) => x.lot === l.lot); if (t) { /* already changed on the sorted copy's objects */ } }
  if (need > 0 && grace) {
    const room = r2(Math.max(0, -METERING.frontDeskGraceFloor - (s.debt || 0)));
    const g = r2(Math.min(room, need)); s.debt = r2((s.debt || 0) + g); split.grace = g; need = r2(need - g);
  }
  if (need > 0) { if (!force) return null; split.absorbed = need; }
  return { s, split, charged: r2(cost - split.absorbed) };
}
// What a debit row took, put back (a failed insert after the bucket change).
function giveBack(s0, split) {
  const s = structuredClone(s0);
  s.plan_left = r2(s.plan_left + (split.plan || 0));
  for (const t of split.lots || []) { const l = (s.lots || []).find((x) => x.lot === t.lot); if (l) l.left = r2(l.left + t.n); }
  s.debt = r2(Math.max(0, (s.debt || 0) - (split.grace || 0)));
  return s;
}
// Whether an action may start: the cost fits the balance, or (Front Desk) the grace floor.
export function room(s, action, qty = 1, now = Date.now()) {
  const cost = creditsFor(action, qty), b = balanceOf(s, now);
  if (cost <= 0) return { ok: true, cost, balance: b };
  if (b.total >= cost) return { ok: true, cost, balance: b };
  if (action === 'frontdesk_reply' && b.total - cost >= METERING.frontDeskGraceFloor) return { ok: true, cost, balance: b, grace: true };
  return { ok: false, cost, balance: b };
}

/* ======================= operations ======================= */
// The pool that pays for an account: an agency client's (or staff login's) agency owner, else the account itself.
export async function poolOf(st, email) {
  const e = lower(email);
  try { const users = parse((await st.get('as_users'))?.v, {}) || {}; const u = users[e]; if (u && u.agency && (u.kind === 'client' || u.kind === 'staff')) return lower(u.agency); } catch { /* own pool */ }
  return e;
}

async function writeRows(A, acc, s, rows, extra = {}) {
  for (const r of rows) {
    const b = balanceOf(s, r.at || Date.now());
    await A.insertLedger({ account: acc, workspace: extra.workspace || null, kind: r.kind, bucket: r.bucket, credits: r.credits, plan_after: b.plan, topup_after: b.topup, action: r.action || null,
      usage_event_id: r.eventId || null, idempotency_key: r.idem, detail: r.detail || {}, expires_at: r.expires_at || null, created_by: r.by || extra.by || null, created_at: r.at || Date.now() });
  }
}

// Read-modify-write on one subscription with compare-and-swap. fn(sub|null, now) → { s, rows, result } or undefined (no change).
export async function mutate(st, acc, fn, { now = Date.now(), tries = 30 } = {}) {
  const A = adapterFor(st);
  for (let i = 0; i < tries; i++) {
    const cur = await A.getSub(acc);
    let base = cur ? cur.sub : null, pre = [];
    if (base) { const rolled = roll(base, now); base = rolled.s; pre = rolled.rows; }
    const out = fn(base, now);
    if (out === undefined && !pre.length) return { s: base, result: undefined };
    const next = out ? out.s : base;
    next.updated_at = now;
    if (await A.casSub(acc, cur ? cur.ver : null, next)) {
      await writeRows(A, acc, next, pre);
      if (out && out.rows) await writeRows(A, acc, next, out.rows, out.extra || {});
      return { s: next, result: out ? out.result : undefined };
    }
    await new Promise((r) => setTimeout(r, Math.min(400, 10 * 2 ** Math.min(i, 5)) + crypto.randomInt(20)));
  }
  throw new MeterError(503, 'busy', 'Too many changes to this account at once. Try again.');
}

// The subscription, created as a 14-day trial with 150 credits the first time.
export async function ensureSub(st, acc, { now = Date.now() } = {}) {
  const r = await mutate(st, acc, (s, t) => {
    if (s) return undefined;
    const n = newTrial(acc, t);
    return { s: n, rows: [{ kind: 'grant_plan', bucket: 'plan', credits: TRIAL.credits, idem: `grant_plan:${acc}:trial`, detail: { plan: 'trial', trial_days: TRIAL.days }, at: t }] };
  }, { now });
  return r.s;
}
export async function getSub(st, acc, { now = Date.now() } = {}) {
  const A = adapterFor(st), cur = await A.getSub(acc);
  if (!cur) return null;
  const rolled = roll(cur.sub, now);
  if (rolled.rows.length) return (await mutate(st, acc, () => undefined, { now })).s;
  return rolled.s;
}

// Admin / payment grant of a plan. Starts a new billing period now when the plan changes or has lapsed (old plan credits
// are dropped, no rollover); the same active plan is extended by one more paid month (or 12 for annual).
export async function grantPlan(st, acc, planIdIn, { billing = 'monthly', by = '', idempotencyKey = '', note = '', now = Date.now(), founding } = {}) {
  const planId = normalizePlanId(planIdIn), p = meterPlan(planId);
  if (!p || planId === 'trial') throw new MeterError(400, 'bad_plan', 'Pick Standard, Premium or Agency.');
  if (!['monthly', 'annual'].includes(billing)) throw new MeterError(400, 'bad_billing', 'Billing is monthly or annual.');
  const key = idempotencyKey || `plan:${acc}:${planId}:${billing}:${now}`;
  const A = adapterFor(st);
  if (await A.findLedger(acc, key)) return { duplicate: true, sub: await getSub(st, acc, { now }) };
  const useFounding = founding == null ? foundingOfferOn() : !!founding;
  const price = planCharge(planId, { billing, founding: useFounding });
  const r = await mutate(st, acc, (s0, t) => {
    const s = s0 ? structuredClone(s0) : newTrial(acc, t);
    const rows = [];
    if (!s0) rows.push({ kind: 'grant_plan', bucket: 'plan', credits: TRIAL.credits, idem: `grant_plan:${acc}:trial`, detail: { plan: 'trial' }, at: t });
    const months = billing === 'annual' ? 12 : 1;
    const same = s.status === 'active' && s.plan_id === planId && s.billing === billing && s.period_end > t;
    if (same) {
      s.paid_until = addMonths(Math.max(s.paid_until || t, t), months);
      rows.push({ kind: 'payment', bucket: 'plan', credits: 0, idem: key, detail: { plan: planId, billing, extend_months: months, price, note }, by, at: t });
    } else {
      if (s.plan_left > 0) rows.push({ kind: 'expire_plan', bucket: 'plan', credits: -s.plan_left, idem: `expire_plan:${acc}:${s.plan_id}:${s.period_start}:switch:${t}`, detail: { plan: s.plan_id, reason: 'plan change' }, at: t });
      s.plan_id = planId; s.status = 'active'; s.billing = billing;
      s.period_start = t; s.period_end = addMonths(t, 1); s.paid_until = addMonths(t, months);
      const { add, repaid } = repay(s, p.credits);
      s.plan_left = add; s.plan_granted = p.credits; s.warned = {};
      if (useFounding && !s.founding_until) s.founding_until = addMonths(t, FOUNDING_OFFER.months);
      rows.push({ kind: 'grant_plan', bucket: 'plan', credits: p.credits, idem: key, detail: { plan: planId, billing, period_start: t, price, repaid, note }, by, at: t });
    }
    return { s, rows, result: { extended: same } };
  }, { now });
  return { sub: r.s, ...r.result, price };
}

export async function grantTopup(st, acc, packId, { by = '', idempotencyKey = '', note = '', now = Date.now(), credits = null } = {}) {
  // credits: an admin grant or a conversion carry-over (no pack, no price), same 12-month expiry as a top-up
  const pack = credits != null && !packId ? (Number(credits) > 0 ? { id: 'custom', credits: Math.floor(Number(credits)), priceInr: 0 } : null) : topupPack(packId);
  if (!pack) throw new MeterError(400, 'bad_pack', 'Pick a top-up pack.');
  const key = idempotencyKey || `topup:${acc}:${pack.id}:${now}`;
  const A = adapterFor(st);
  if (await A.findLedger(acc, key)) return { duplicate: true, sub: await getSub(st, acc, { now }) };
  const lot = 'lot_' + sha(key).slice(0, 12);
  const r = await mutate(st, acc, (s0, t) => {
    const s = s0 ? structuredClone(s0) : newTrial(acc, t);
    const rows = [];
    if (!s0) rows.push({ kind: 'grant_plan', bucket: 'plan', credits: TRIAL.credits, idem: `grant_plan:${acc}:trial`, detail: { plan: 'trial' }, at: t });
    const { add, repaid } = repay(s, pack.credits);
    const expires = addMonths(t, TOPUP_VALID_MONTHS);
    s.lots = [...(s.lots || []), { lot, left: add, granted: pack.credits, expires_at: expires, at: t, pack: pack.id }];
    rows.push({ kind: 'grant_topup', bucket: 'topup', credits: pack.credits, idem: key, expires_at: expires, detail: { pack: pack.id, lot, price_inr: pack.priceInr, gst_inr: Math.round(pack.priceInr * 0.18), repaid, note }, by, at: t });
    return { s, rows };
  }, { now });
  return { sub: r.s, lot, pack };
}

// Charges a finished action once. → { charged, split, balance, duplicate }
export async function charge(st, acc, { action, qty = 1, idempotencyKey, eventId = null, workspace = null, now = Date.now(), force = true, credits = null } = {}) {
  if (!ACTIONS[action]) throw new MeterError(400, 'bad_action', 'Unknown action ' + action);
  const cost = credits != null ? r2(credits) : creditsFor(action, qty);
  if (!idempotencyKey) throw new MeterError(400, 'no_key', 'A charge needs an idempotency key.');
  const A = adapterFor(st);
  if (cost <= 0) return { charged: 0, split: null, duplicate: false };
  const prior = await A.findLedger(acc, idempotencyKey);
  if (prior) return { charged: 0, duplicate: true, prior };
  let split = null;
  const r = await mutate(st, acc, (s0, t) => {
    const s = s0 || newTrial(acc, t);
    const rows = s0 ? [] : [{ kind: 'grant_plan', bucket: 'plan', credits: TRIAL.credits, idem: `grant_plan:${acc}:trial`, detail: { plan: 'trial' }, at: t }];
    const tk = take(s, cost, { grace: action === 'frontdesk_reply', force, now: t });
    if (!tk) return { s, rows, result: { blocked: true } };
    split = tk.split;
    return { s: tk.s, rows, result: { charged: tk.charged, split: tk.split } };
  }, { now });
  if (r.result && r.result.blocked) throw new MeterError(402, 'no_credits', 'Not enough credits for this. Top up to keep going.');
  const b = balanceOf(r.s, now);
  const bucket = split.grace ? 'grace' : split.lots.length && !split.plan ? 'topup' : 'plan';
  const ins = await A.insertLedger({ account: acc, workspace, kind: 'debit', bucket, credits: -r.result.charged, plan_after: b.plan, topup_after: b.topup, action, usage_event_id: eventId,
    idempotency_key: idempotencyKey, detail: { qty, cost, ...split }, created_at: now });
  if (ins === 'dup') { // charged by another request a moment ago: put this one back
    await mutate(st, acc, (s0) => (s0 ? { s: giveBack(s0, split) } : undefined), { now });
    return { charged: 0, duplicate: true };
  }
  return { charged: r.result.charged, split, balance: b, duplicate: false, sub: r.s };
}

export async function forget(st, acc) { await adapterFor(st).forget(acc); }

/* ======================= reports ======================= */
export function periodOf(s) { return s ? { start: s.period_start, end: s.period_end } : { start: 0, end: null }; }
// Customer view: buckets, renewal, actions this period (credits only: never tokens, models or rupee cost).
export async function usageSummary(st, acc, { now = Date.now() } = {}) {
  const s = (await getSub(st, acc, { now })) || await ensureSub(st, acc, { now });
  const A = adapterFor(st);
  const since = s.period_start || 0;
  const events = await A.listEvents({ account: acc, since });
  const rows = {};
  for (const e of events) {
    if (e.status !== 'ok' || !(e.credits > 0)) continue;
    const x = (rows[e.action] ||= { action: e.action, label: (ACTIONS[e.action] || {}).label || e.action, count: 0, credits: 0 });
    x.count += 1; x.credits = r2(x.credits + e.credits);
  }
  const b = balanceOf(s, now), plan = meterPlan(s.plan_id);
  const lots = (s.lots || []).filter((l) => l.left > 0 && l.expires_at > now).sort((x, y) => x.expires_at - y.expires_at).map((l) => ({ left: l.left, granted: l.granted, expires_at: l.expires_at }));
  const granted = s.plan_granted || (plan && plan.credits) || 0;
  const frac = granted ? Math.max(0, b.plan + b.topup) / (granted + lots.reduce((n, l) => n + l.granted, 0)) : 1;
  return {
    plan: { id: s.plan_id, name: plan ? plan.name : s.plan_id, status: s.status, billing: s.billing, workspaces: plan ? plan.workspaces : 1, pooled: !!(plan && plan.pooled) },
    period: { start: s.period_start, end: s.period_end, renews: s.status === 'active' && s.paid_until > s.period_end ? s.period_end : null, paid_until: s.paid_until, trial_ends: s.status === 'trialing' ? s.period_end : null },
    balance: { plan: b.plan, topup: b.topup, grace_debt: b.debt, total: b.total, plan_granted: granted },
    lots, low: b.total <= 0 ? 'empty' : frac <= METERING.warnAtFraction ? 'low' : '',
    actions: Object.values(rows).sort((x, y) => y.credits - x.credits),
    prices: Object.entries(ACTIONS).filter(([, a]) => !a.internal).map(([id, a]) => ({ action: id, label: a.label, credits: a.credits, perUnit: !!a.perUnit })),
  };
}
