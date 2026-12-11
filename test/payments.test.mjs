// UPI payments: checkout with a QR and a unique reference, UTR → pending, admin approve/reject, credits only on approval.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.mjs';

const PW = 'Pay-pass-123!x';
const ENV = { RATE_LIMIT: 'off', AI_CREDITS: 'on', AI_PROVIDER: 'mock', AI_MOCK: 'on', ADMIN_EMAIL: 'boss@example.com', ADMIN_PASSWORD: PW, UPI_VPA: 'aidentify@okhdfcbank', UPI_PAYEE_NAME: 'AIdentify' };

test('UPI checkout → UTR → pending → admin approves → credits and plan arrive once', async () => {
  const s = await startServer(ENV);
  try {
    const t = (await s.api('/api/auth/signup', { email: 'payer@example.com', name: 'Payer', password: PW })).d.token;
    const boss = (await s.api('/api/auth/login', { email: 'boss@example.com', password: PW })).d.token;
    const start = await s.api('/api/credits', undefined, t);
    assert.equal(start.d.balance, 150, 'sign-up gives the 150 trial credits');
    assert.equal(start.d.payments, 'upi');

    const info = await s.api('/api/pay', undefined, t);
    assert.equal(info.d.upi.ready, true);
    assert.deepEqual(info.d.catalog.plans.map((p) => [p.id, p.inr, p.credits]), [['standard', 1499, 2000], ['premium', 3999, 6000], ['agency', 9999, 18000]]);
    assert.equal(info.d.plan.plan, 'free');

    // a pack: QR + upi:// link with the amount and the reference in the note
    const co = await s.api('/api/pay/checkout', { kind: 'pack', id: 't500' }, t);
    assert.equal(co.status, 200, JSON.stringify(co.d));
    const p = co.d.payment;
    assert.match(p.ref, /^AID[0-9A-F]{8}$/);
    assert.equal(p.status, 'created');
    assert.match(co.d.upi.link, /^upi:\/\/pay\?pa=aidentify%40okhdfcbank&pn=AIdentify&am=499\.00&cu=INR&tn=AIdentify%20AID/);
    assert.ok(co.d.upi.link.includes(p.ref));
    assert.match(co.d.upi.qr, /^data:image\/png;base64,/);
    // the same checkout comes back on refresh (one reference)
    assert.equal((await s.api('/api/pay/checkout', { kind: 'pack', id: 't500' }, t)).d.payment.ref, p.ref);

    assert.equal((await s.api(`/api/pay/${p.id}/utr`, { utr: '12' }, t)).status, 400);
    const sent = await s.api(`/api/pay/${p.id}/utr`, { utr: ' 4123 5678 9012 ' }, t);
    assert.equal(sent.status, 200, JSON.stringify(sent.d));
    assert.equal(sent.d.payment.status, 'pending');
    assert.equal(sent.d.payment.utr, '412356789012');
    assert.equal((await s.api('/api/credits', undefined, t)).d.balance, 150, 'nothing is credited before approval');

    // the same UTR cannot be reused for another payment
    const co2 = await s.api('/api/pay/checkout', { kind: 'plan', id: 'standard' }, t);
    assert.equal((await s.api(`/api/pay/${co2.d.payment.id}/utr`, { utr: '412356789012' }, t)).status, 409);

    // customers cannot see or approve payments
    assert.equal((await s.api('/api/admin/payments', undefined, t)).status, 403);
    assert.equal((await s.api(`/api/admin/payments/${p.id}/approve`, {}, t)).status, 403);

    const list = await s.api('/api/admin/payments', undefined, boss);
    assert.equal(list.status, 200);
    assert.equal(list.d.counts.pending, 1);
    assert.equal(list.d.payments.find((x) => x.id === p.id).email, 'payer@example.com');
    const ok = await s.api(`/api/admin/payments/${p.id}/approve`, {}, boss);
    assert.equal(ok.status, 200, JSON.stringify(ok.d));
    assert.equal(ok.d.balance, 650);
    assert.equal((await s.api(`/api/admin/payments/${p.id}/approve`, {}, boss)).status, 409, 'approve twice does nothing');
    assert.equal((await s.api('/api/credits', undefined, t)).d.balance, 650);

    // a plan: reject first (wrong UTR), the customer corrects it, then approve → plan for 30 days + 2,000 credits
    await s.api(`/api/pay/${co2.d.payment.id}/utr`, { utr: '999988887777' }, t);
    const rej = await s.api(`/api/admin/payments/${co2.d.payment.id}/reject`, { reason: 'Not in the bank statement' }, boss);
    assert.equal(rej.d.payment.status, 'rejected');
    assert.equal((await s.api('/api/credits', undefined, t)).d.balance, 650);
    const again = await s.api(`/api/pay/${co2.d.payment.id}/utr`, { utr: '999988887778' }, t);
    assert.equal(again.d.payment.status, 'pending');
    const ok2 = await s.api(`/api/admin/payments/${co2.d.payment.id}/approve`, {}, boss);
    assert.equal(ok2.d.plan.plan, 'standard');
    assert.equal((await s.api('/api/credits', undefined, t)).d.balance, 2650);
    const after = await s.api('/api/pay', undefined, t);
    assert.equal(after.d.plan.plan, 'standard');
    assert.ok(after.d.plan.until > Date.now() + 29 * 864e5);
    assert.deepEqual(after.d.payments.map((x) => x.status).sort(), ['approved', 'approved']);
  } finally { await s.stop(); }
});

test('without UPI_VPA the checkout says UPI is coming soon', async () => {
  const s = await startServer({ ...ENV, UPI_VPA: '' });
  try {
    const t = (await s.api('/api/auth/signup', { email: 'soon@example.com', name: 'Soon', password: PW })).d.token;
    const info = await s.api('/api/pay', undefined, t);
    assert.equal(info.d.upi.ready, false);
    const co = await s.api('/api/pay/checkout', { kind: 'pack', id: 't500' }, t);
    assert.equal(co.status, 503);
    assert.match(co.d.message, /coming soon/);
  } finally { await s.stop(); }
  // hosted (production) without UPI: 'off', never the local test mode that adds credits for free
  const C = await import('../lib/credits.js');
  const keep = { ...process.env };
  try {
    delete process.env.UPI_VPA; delete process.env.PAYMENTS_TEST; process.env.NODE_ENV = 'production';
    assert.equal(C.paymentsMode(), 'off');
    process.env.UPI_VPA = 'pay@okaxis';
    assert.equal(C.paymentsMode(), 'upi');
  } finally { for (const k of ['UPI_VPA', 'PAYMENTS_TEST', 'NODE_ENV']) { if (keep[k] === undefined) delete process.env[k]; else process.env[k] = keep[k]; } }
});
