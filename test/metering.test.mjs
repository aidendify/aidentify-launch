// METER-1: credit ledger rules (lib/metering.js) on the key-value store and on real PostgreSQL (PGlite) under RLS.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../lib/metering.js';
import { creditsFor, ACTIONS } from '../lib/pricing.js';

function memStore() {
  const m = new Map();
  return {
    async get(k) { return m.has(k) ? { k, v: m.get(k) } : null; },
    async put(k, v) { if (v == null) m.delete(k); else m.set(k, v); },
    async del(k) { m.delete(k); },
    async update(k, fn) { const next = await fn(m.has(k) ? m.get(k) : null); if (next !== undefined) { if (next == null) m.delete(k); else m.set(k, next); } return next; },
    async listPrefix(p) { return [...m.entries()].filter(([k]) => k.startsWith(p)).map(([k, v]) => ({ k, v })); },
    async delMany(keys) { for (const k of keys) m.delete(k); },
  };
}
const A = 'owner@biz.test', T0 = Date.UTC(2026, 11, 1, 6, 0, 0);
let n = 0; const key = () => 'k' + (++n);

test('each action costs exactly its configured credits', () => {
  assert.equal(creditsFor('frontdesk_reply'), 1); assert.equal(creditsFor('chief_route'), 0); assert.equal(creditsFor('chief_plan'), 5);
  assert.equal(creditsFor('website_build'), 100); assert.equal(creditsFor('website_edit'), 8); assert.equal(creditsFor('weekly_report'), 20);
  assert.equal(creditsFor('social_post_with_image'), 15); assert.equal(creditsFor('whatsapp_marketing_send', 4), 12);
});

async function suite(st, label) {
  test(label + ': trial 150, charges deduct exact credits, same idempotency key charged once', async () => {
    const s = await M.ensureSub(st, A, { now: T0 });
    assert.equal(s.plan_id, 'trial'); assert.equal(M.balanceOf(s, T0).total, 150);
    for (const [act, cost] of [['frontdesk_reply', 1], ['chief_plan', 5], ['chief_route', 0]]) {
      const before = M.balanceOf(await M.getSub(st, A, { now: T0 }), T0).total;
      await M.charge(st, A, { action: act, idempotencyKey: key(), now: T0 });
      assert.equal(M.balanceOf(await M.getSub(st, A, { now: T0 }), T0).total, before - cost, act);
    }
    const k = key();
    const a = await M.charge(st, A, { action: 'frontdesk_reply', idempotencyKey: k, now: T0 });
    const b = await M.charge(st, A, { action: 'frontdesk_reply', idempotencyKey: k, now: T0 });
    assert.equal(a.charged, 1); assert.equal(b.charged, 0); assert.equal(b.duplicate, true);
    assert.equal(M.balanceOf(await M.getSub(st, A, { now: T0 }), T0).total, 150 - 1 - 5 - 1);
  });
  test(label + ': plan credits before top-up; top-up oldest first; expiry; reset drops only plan credits', async () => {
    const acc = 'p' + label.length + '@biz.test';
    await M.grantPlan(st, acc, 'standard', { now: T0, idempotencyKey: key() });
    await M.grantTopup(st, acc, 't500', { now: T0, idempotencyKey: key() });
    await M.grantTopup(st, acc, 't1100', { now: T0 + 1000, idempotencyKey: key() });
    let s = await M.getSub(st, acc, { now: T0 + 2000 });
    assert.deepEqual([M.balanceOf(s, T0 + 2000).plan, M.balanceOf(s, T0 + 2000).topup], [2000, 1600]);
    await M.charge(st, acc, { action: 'website_build', idempotencyKey: key(), now: T0 + 2000 });
    s = await M.getSub(st, acc, { now: T0 + 2000 }); assert.equal(s.plan_left, 1900); assert.equal(M.topupLeft(s, T0 + 2000), 1600);
    // spend the rest of the plan bucket, then 50 more from the OLDEST lot
    await M.charge(st, acc, { action: 'website_build', qty: 1, credits: 1950, idempotencyKey: key(), now: T0 + 3000 });
    s = await M.getSub(st, acc, { now: T0 + 3000 });
    assert.equal(s.plan_left, 0); assert.deepEqual(s.lots.map((l) => l.left), [450, 1100]);
    // next billing date: plan unpaid → plan credits stop, top-ups stay
    const nextMonth = M.addMonths(T0, 1) + 1;
    s = await M.getSub(st, acc, { now: nextMonth });
    assert.equal(s.status, 'expired'); assert.equal(M.balanceOf(s, nextMonth).topup, 1550);
    // top-ups expire after 12 months
    s = await M.getSub(st, acc, { now: M.addMonths(T0, 12) + 5000 });
    assert.equal(M.balanceOf(s, M.addMonths(T0, 12) + 5000).topup, 0);
  });
  test(label + ': annual plan grants monthly and the reset drops unused plan credits only', async () => {
    const acc = 'y' + label.length + '@biz.test';
    await M.grantPlan(st, acc, 'premium', { billing: 'annual', now: T0, idempotencyKey: key() });
    await M.grantTopup(st, acc, 't500', { now: T0, idempotencyKey: key() });
    await M.charge(st, acc, { action: 'chief_plan', idempotencyKey: key(), now: T0 });
    const t = M.addMonths(T0, 1) + 1, s = await M.getSub(st, acc, { now: t });
    assert.equal(s.status, 'active'); assert.equal(s.plan_left, 6000); assert.equal(M.topupLeft(s, t), 500);
    const led = await M.adapterFor(st).listLedger(acc);
    assert.ok(led.some((r) => r.kind === 'expire_plan' && r.credits === -5995));
  });
  test(label + ': Front Desk grace stops at −50, other actions blocked at 0, debt repaid from next grant', async () => {
    const acc = 'g' + label.length + '@biz.test', now = T0;
    await M.ensureSub(st, acc, { now });
    await M.charge(st, acc, { action: 'website_build', credits: 150, idempotencyKey: key(), now });
    let s = await M.getSub(st, acc, { now });
    assert.equal(M.room(s, 'chief_plan', 1, now).ok, false);
    await assert.rejects(M.charge(st, acc, { action: 'chief_plan', idempotencyKey: key(), now, force: false }), /Not enough credits/);
    for (let i = 0; i < 50; i++) { assert.equal(M.room(await M.getSub(st, acc, { now }), 'frontdesk_reply', 1, now).ok, true); await M.charge(st, acc, { action: 'frontdesk_reply', idempotencyKey: key(), now, force: false }); }
    s = await M.getSub(st, acc, { now });
    assert.equal(M.balanceOf(s, now).total, -50); assert.equal(M.room(s, 'frontdesk_reply', 1, now).ok, false);
    await M.grantTopup(st, acc, 't500', { now, idempotencyKey: key() });
    assert.equal(M.balanceOf(await M.getSub(st, acc, { now }), now).total, 450);
  });
  test(label + ': agency clients spend from the owner pool', async () => {
    const users = { 'own@ag.test': { role: 'customer' }, 'c1@cl.test': { kind: 'client', agency: 'own@ag.test' }, 'c2@cl.test': { kind: 'client', agency: 'own@ag.test' } };
    await st.put('as_users', JSON.stringify(users), 1);
    assert.equal(await M.poolOf(st, 'c1@cl.test'), 'own@ag.test'); assert.equal(await M.poolOf(st, 'c2@cl.test'), 'own@ag.test');
    await M.grantPlan(st, 'own@ag.test', 'agency', { now: T0, idempotencyKey: key() });
    for (const w of ['c1@cl.test', 'c2@cl.test']) await M.charge(st, await M.poolOf(st, w), { action: 'chief_plan', workspace: w, idempotencyKey: key(), now: T0 });
    assert.equal((await M.getSub(st, 'own@ag.test', { now: T0 })).plan_left, 18000 - 10);
  });
}
await suite(memStore(), 'kv');

let PGlite = null; try { ({ PGlite } = await import('@electric-sql/pglite')); } catch { /* skipped */ }
if (PGlite) {
  const { sqlStore, appGrantSql } = await import('../lib/db.js');
  const { systemStore } = await import('../lib/tenancy.js');
  const db = new PGlite();
  let chain = Promise.resolve();
  const serial = (fn) => { const p = chain.then(fn, fn); chain = p.catch(() => {}); return p; };
  const q = (text, params = []) => serial(async () => (await db.query(text, params)).rows);
  const tx = (pre, text, params = []) => serial(() => db.transaction(async (t) => { await t.exec(pre); return (await t.query(text, params)).rows; }));
  await sqlStore(q, { tx }).init();
  await q(`create role aaas_app_m login nosuperuser nobypassrls nocreaterole nocreatedb`);
  for (const s of appGrantSql('aaas_app_m')) { try { await q(s); } catch (e) { if (!/aaas_users|view/.test(s)) throw e; } }
  await q(`set role aaas_app_m`);
  const sys = systemStore(sqlStore(q, { tx }), 'test');
  await suite(sys, 'postgres');
  test('postgres: the ledger is append-only for the app login and RLS hides other tenants', async () => {
    await assert.rejects(sys.sql(`update ${sys.meterNames.ledger} set credits = 0`, []), /permission denied/);
    const other = sys.forTenant('someone@else.test');
    assert.equal((await other.sql(`select count(*)::int n from ${sys.meterNames.ledger}`, []))[0].n, 0);
  });
}
