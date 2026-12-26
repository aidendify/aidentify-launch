// UPI payments for plans and credit packs, approved by hand (no gateway yet: Razorpay waits for the GSTIN).
// Flow: the customer opens a checkout (plan or pack) → we show a UPI QR + upi:// link to the platform's UPI ID with the
// amount and a unique reference in the note → they pay in any UPI app and type the UTR / transaction ID → a
// 'pending' payment is saved → a platform admin checks the bank statement and approves or rejects it in
// Admin › Payments. Only approval adds credits or starts the plan. Nothing is ever credited automatically.
// Env: UPI_VPA (payee UPI ID, e.g. aidentify@okhdfcbank), UPI_PAYEE_NAME (shown in the UPI app).
//      RAZORPAY_ENABLED=on is reserved for the gateway later; it is not wired yet.
import crypto from 'node:crypto';
import QRCode from 'qrcode';
import { upiDeepLink } from './clinic-payments.js';
import { TIERS, planById } from './pricing.js';
import * as C from './credits.js';

export const PAY = 'as_pay:', UTR = 'as_pay_utr:', PLAN = 'as_plan:';
const VPA_RE = /^[\w.\-]{2,40}@[\w.\-]{2,64}$/;
const parse = (s, d) => { try { return s == null ? d : JSON.parse(s); } catch { return d; } };
const err = (status, code, message) => Object.assign(new Error(message), { status, code });
export const PLAN_DAYS = 30;

export function upiConfig(env = process.env) {
  const vpa = String(env.UPI_VPA || '').trim();
  const name = String(env.UPI_PAYEE_NAME || 'AIdentify').trim().slice(0, 50) || 'AIdentify';
  return { ready: VPA_RE.test(vpa), vpa: VPA_RE.test(vpa) ? vpa : '', name, razorpay: String(env.RAZORPAY_ENABLED || '').toLowerCase() === 'on' };
}

// What can be bought: the paid tiers and the credit packs (admins edit packs in Admin › AI credits).
export async function catalog(st) {
  const cfg = await C.getConfig(st);
  return {
    plans: TIERS.filter((t) => t.priceInr > 0).map((t) => ({ kind: 'plan', id: t.id, name: t.name, inr: t.priceInr, credits: t.credits, workspaces: t.workspaces, blurb: t.blurb, includes: t.includes, popular: !!t.popular })),
    packs: cfg.packs.map((p) => ({ kind: 'pack', id: p.id, name: p.credits.toLocaleString('en-IN') + ' credits', inr: p.inr, credits: p.credits })),
  };
}
async function item(st, kind, id) {
  const c = await catalog(st);
  const it = (kind === 'plan' ? c.plans : kind === 'pack' ? c.packs : []).find((x) => x.id === String(id || ''));
  if (!it) throw err(400, 'bad_item', 'Pick a plan or a credit pack from the list.');
  return it;
}
const newRef = () => 'AID' + crypto.randomBytes(5).toString('hex').toUpperCase().slice(0, 8);
export const cleanUtr = (s) => String(s || '').replace(/\s+/g, '').toUpperCase();
const utrOk = (u) => /^[A-Z0-9]{8,30}$/.test(u);

export async function upiFor(p, env = process.env) {
  const u = upiConfig(env);
  if (!u.ready) return { ready: false };
  const link = upiDeepLink({ vpa: u.vpa, name: u.name, amount: p.inr, note: 'AIdentify ' + p.ref });
  let qr = '';
  try { qr = await QRCode.toDataURL(link, { margin: 1, width: 320 }); } catch { qr = ''; }
  return { ready: true, vpa: u.vpa, name: u.name, link, qr };
}
const view = (p) => ({ id: p.id, ref: p.ref, kind: p.kind, item: p.item, name: p.name, inr: p.inr, credits: p.credits, status: p.status, utr: p.utr || '', at: p.at, submittedAt: p.submittedAt || null, decidedAt: p.decidedAt || null, reason: p.reason || '' });

// 1. Start a checkout. Re-uses the customer's own unpaid checkout for the same item, so a refresh keeps one reference.
export async function startCheckout(st, email, { kind, id }, env = process.env) {
  const u = upiConfig(env);
  if (!u.ready) throw err(503, 'upi_soon', 'UPI payments are coming soon. Your free credits keep working meanwhile.');
  const it = await item(st, kind, id);
  const mine = await listFor(st, email);
  let p = mine.find((x) => x.status === 'created' && x.kind === it.kind && x.item === it.id && Date.now() - x.at < 2 * 864e5);
  if (!p) {
    p = { id: 'pay_' + crypto.randomBytes(8).toString('hex'), ref: newRef(), email, kind: it.kind, item: it.id, name: it.kind === 'plan' ? it.name + ' plan (1 month)' : it.name, inr: it.inr, credits: it.credits, status: 'created', at: Date.now() };
    await st.put(PAY + p.id, JSON.stringify(p), p.at);
  }
  return { payment: view(p), upi: await upiFor(p, env) };
}

// 2. The customer says they paid and gives the UTR. Becomes 'pending' for an admin. A UTR can be used once.
export async function submitUtr(st, email, id, utrIn) {
  const utr = cleanUtr(utrIn);
  if (!utrOk(utr)) throw err(400, 'bad_utr', 'Enter the UPI transaction ID (UTR) from your UPI app: usually 12 digits, found under the payment details.');
  const p0 = parse((await st.get(PAY + String(id)))?.v, null);
  if (!p0 || p0.email !== email) throw err(404, 'not_found', 'That payment was not found.');
  if (p0.status !== 'created' && p0.status !== 'rejected') throw err(409, 'already_sent', p0.status === 'approved' ? 'This payment is already approved.' : 'We already have this payment and are checking it.');
  let taken = false;
  await st.update(UTR + utr, (cur) => { if (cur && cur !== JSON.stringify(p0.id)) { taken = true; return undefined; } return JSON.stringify(p0.id); });
  if (taken) throw err(409, 'utr_used', 'That transaction ID was already used for another payment. Check the number, or contact support.');
  let out = null;
  await st.update(PAY + p0.id, (cur) => {
    const p = parse(cur, null);
    if (!p || (p.status !== 'created' && p.status !== 'rejected')) return undefined;
    out = { ...p, status: 'pending', utr, submittedAt: Date.now(), reason: '' };
    return JSON.stringify(out);
  });
  if (!out) throw err(409, 'already_sent', 'We already have this payment.');
  return view(out);
}

export async function listAll(st) {
  const rows = (await st.listPrefix(PAY)).map((r) => parse(r && r.v, null)).filter(Boolean);
  return rows.sort((a, b) => (b.submittedAt || b.at) - (a.submittedAt || a.at));
}
export async function listFor(st, email) { return (await listAll(st)).filter((p) => p.email === email); }
export async function planOf(st, email) {
  const p = parse((await st.get(PLAN + email))?.v, null);
  if (!p || !p.until || p.until < Date.now()) {
    const clinic = parse((await st.get('as_clinic:' + email))?.v, null);
    if (clinic && clinic.plan === 'free_byok') return { plan: 'free_byok', name: (planById('free_byok') || {}).name || 'Free (BYOK)', until: null, byok: true, expired: !!(p && p.until), last: p ? p.plan : null };
    return { plan: 'free', name: 'Free', until: null, expired: !!(p && p.until), last: p ? p.plan : null };
  }
  return { plan: p.plan, name: (planById(p.plan) || {}).name || p.plan, until: p.until, since: p.since };
}

// 3. Admin decision. Approve = credits added once (pack) or plan started/extended by 30 days + its monthly credits.
export async function decide(st, by, id, { approve, reason = '' }) {
  let p = null, first = false;
  await st.update(PAY + String(id), (cur) => {
    const x = parse(cur, null);
    if (!x) return undefined;
    p = x;
    if (x.status !== 'pending') return undefined;
    first = true;
    p = { ...x, status: approve ? 'approved' : 'rejected', decidedAt: Date.now(), decidedBy: by, reason: approve ? '' : String(reason || 'We could not find this payment.').slice(0, 200) };
    return JSON.stringify(p);
  });
  if (!p) throw err(404, 'not_found', 'Payment not found.');
  if (!first) throw err(409, 'not_pending', `This payment is ${p.status}, not waiting for a decision.`);
  let result = {};
  if (approve) {
    const note = `${p.name} · UPI ${p.utr} · ₹${p.inr} (approved by ${by})`;
    if (p.kind === 'pack') result = await C.adjust(st, p.email, p.credits, { type: 'recharge', by, note, orderId: p.id });
    else {
      let plan = null;
      await st.update(PLAN + p.email, (cur) => {
        const c = parse(cur, null);
        const base = c && c.plan === p.item && c.until > Date.now() ? c.until : Date.now();
        plan = { plan: p.item, since: (c && c.plan === p.item && c.since) || Date.now(), until: base + PLAN_DAYS * 864e5, lastPayment: p.id };
        return JSON.stringify(plan);
      });
      result = { ...(await C.adjust(st, p.email, p.credits, { type: 'plan', by, note, orderId: p.id })), plan };
    }
    // METER: the same approval grants the metering plan or top-up once (idempotent on the payment id)
    const G = await import('./gateway.js');
    if (G.meteringOn()) {
      const M = await import('./metering.js');
      try {
        if (p.kind === 'pack') result.meter = await M.grantTopup(st, p.email, p.item, { by, idempotencyKey: 'pay:' + p.id, note });
        else result.meter = await M.grantPlan(st, p.email, p.item, { billing: p.billing === 'annual' ? 'annual' : 'monthly', by, idempotencyKey: 'pay:' + p.id, note });
      } catch (e) { console.error('metering grant', p.id, e.message); result.meterError = e.message; }
    }
  } else {
    // a rejected UTR can be corrected and sent again
    await st.update(UTR + p.utr, (cur) => (cur === JSON.stringify(p.id) ? null : undefined));
  }
  await C.audit(st, by, approve ? 'payment_approved' : 'payment_rejected', { payment: p.id, email: p.email, inr: p.inr, item: p.item, utr: p.utr });
  return { payment: { ...view(p), email: p.email }, ...result };
}

export async function forgetPayments(st, email) {
  for (const p of await listFor(st, email)) { await st.del(PAY + p.id); if (p.utr) await st.del(UTR + p.utr); }
  await st.del(PLAN + email);
}

// HTTP: /api/pay… (customer) and /api/admin/payments… (platform admin).
export async function payRoutes({ method, pathname, json, st, who, HttpError, isStaff }) {
  const fail = (e) => { throw new HttpError(e.status || 400, e.code || 'error', e.message); };
  if (pathname.startsWith('/api/admin/payments')) {
    if (who.role !== 'admin') throw new HttpError(403, 'admin_only', 'Only a platform admin can see payments.');
    if (pathname === '/api/admin/payments' && method === 'GET') {
      const all = await listAll(st);
      return { upi: upiConfig(), payments: all.slice(0, 300).map((p) => ({ ...view(p), email: p.email, decidedBy: p.decidedBy || '' })), counts: { pending: all.filter((p) => p.status === 'pending').length, approved: all.filter((p) => p.status === 'approved').length, rejected: all.filter((p) => p.status === 'rejected').length } };
    }
    const m = pathname.match(/^\/api\/admin\/payments\/(pay_[a-f0-9]{16})\/(approve|reject)$/);
    if (m && method === 'POST') { try { return await decide(st, who.email, m[1], { approve: m[2] === 'approve', reason: json().reason }); } catch (e) { fail(e); } }
    return undefined;
  }
  if (isStaff(who.role)) throw new HttpError(403, 'customers_only', 'Payments are for customer accounts.');
  if (pathname === '/api/pay' && method === 'GET') {
    const u = upiConfig();
    return { upi: { ready: u.ready, name: u.name }, plan: await planOf(st, who.email), catalog: await catalog(st), payments: (await listFor(st, who.email)).slice(0, 30).map(view) };
  }
  if (pathname === '/api/pay/checkout' && method === 'POST') { try { return await startCheckout(st, who.email, json()); } catch (e) { fail(e); } }
  const s = pathname.match(/^\/api\/pay\/(pay_[a-f0-9]{16})(\/utr)?$/);
  if (s && method === 'GET' && !s[2]) {
    const p = parse((await st.get(PAY + s[1]))?.v, null);
    if (!p || p.email !== who.email) throw new HttpError(404, 'not_found', 'That payment was not found.');
    return { payment: view(p), upi: p.status === 'approved' ? { ready: upiConfig().ready } : await upiFor(p) };
  }
  if (s && s[2] && method === 'POST') { try { return { payment: await submitUtr(st, who.email, s[1], json().utr) }; } catch (e) { fail(e); } }
  return undefined;
}
