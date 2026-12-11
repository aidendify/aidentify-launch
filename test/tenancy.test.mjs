// TEN-1.1: who owns a storage key, and the scoped store that keeps one account out of another's rows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers.mjs';
import { ownerOf, ownerOfPrefix, scoped, systemStore, canDelegate, TenancyError, SYSTEM_OWNER, SYSTEM_KEYS, SYSTEM_FAMILIES, TENANT_FAMILIES } from '../lib/tenancy.js';

// a plain in-memory store with the same methods as the real ones
function memStore(seed = {}) {
  const m = new Map(Object.entries(seed).map(([k, v]) => [k, { k, v: typeof v === 'string' ? v : JSON.stringify(v), at: 1 }]));
  return {
    kind: 'file',
    async get(k) { return m.get(k) || null; },
    async put(k, v, at) { m.set(k, { k, v, at }); },
    async del(k) { m.delete(k); },
    async getMany(keys) { return keys.map((k) => m.get(k)).filter(Boolean); },
    async delMany(keys) { let n = 0; for (const k of keys) if (m.delete(k)) n++; return n; },
    async listPrefix(p) { return [...m.values()].filter((r) => r.k.startsWith(p)); },
    async update(k, fn) { const cur = m.get(k)?.v ?? null; const next = await fn(cur); if (next !== undefined) m.set(k, { k, v: next, at: 2 }); return next; },
    async all() { return [...m.values()]; },
    async lock() { return async () => {}; },
    m,
  };
}
const A = 'alice@biz.test', B = 'bob@shop.test';
const seed = () => ({ ['as_data:' + A]: { a: 1 }, ['as_data:' + B]: { b: 1 }, ['as_rt:' + A]: [], ['as_rt:' + B]: [], ['as_outc:' + A + ':c1']: {}, ['as_outc:' + B + ':c2']: {}, as_users: { [A]: { name: 'A' }, [B]: { name: 'B' } }, 'as_tok:abcdef0123456789': { email: B } });

test('ownership comes from the key: email suffix = that account, the allowlist = system, anything else is refused', () => {
  assert.deepEqual(ownerOf('as_data:Alice@Biz.test'), { owner: A, system: false }, 'owner is the email, lower-cased');
  assert.equal(ownerOf('as_outc:' + A + ':camp-1').owner, A, 'compound key: the email between the first two colons');
  assert.equal(ownerOf('as_lsq:' + B).owner, B);
  assert.equal(ownerOf('as_conno:' + A).owner, A, 'pending connector sign-ins are private to the account');
  for (const k of ['as_users', 'as_settings', 'as_sys_aipool', 'as_sys_composio_ac:gmail', 'as_usage:2026-12', 'as_tok:abcdef0123456789', 'as_cform:deadbeef', 'as_waid:12345', 'as_otp:' + A, 'as_pwreset:by:' + A, 'as_wle:' + A])
    assert.equal(ownerOf(k).owner, SYSTEM_OWNER, k + ' is a system row');
  for (const k of ['as_data:', 'as_data:not-an-email', 'something', 'as_newthing', 'as_newthing:12345']) assert.throws(() => ownerOf(k), (e) => e instanceof TenancyError && e.code === 'unknown_key', k + ' is refused');
  assert.equal(ownerOfPrefix('as_rt:'), null, 'a prefix that spans accounts');
  assert.equal(ownerOfPrefix('as_outc:' + A + ':'), A);
  assert.equal(ownerOfPrefix('as_tok:'), SYSTEM_OWNER);
});

test('a tenant store reads and writes its own rows and system rows, and is refused another account\'s rows', async () => {
  const base = memStore(seed()), st = scoped(base, { scope: 'tenant', email: A });
  assert.ok(await st.get('as_data:' + A));
  assert.ok(await st.get('as_users'), 'system rows stay readable');
  await st.put('as_mem:' + A, '[]', 1);
  for (const [op, run] of [
    ['get', () => st.get('as_data:' + B)], ['put', () => st.put('as_data:' + B, '{}', 1)], ['del', () => st.del('as_data:' + B)],
    ['update', () => st.update('as_data:' + B, () => '{}')], ['getMany', () => st.getMany(['as_data:' + A, 'as_data:' + B])], ['delMany', () => st.delMany(['as_rt:' + B])],
    ['list another account', () => st.listPrefix('as_outc:' + B + ':')], ['all', () => st.all()],
  ]) await assert.rejects(run, (e) => e instanceof TenancyError && e.code === 'cross_tenant', op);
  assert.ok(base.m.has('as_data:' + B) && base.m.has('as_rt:' + B), 'nothing of B was changed');
});

test('a listing across accounts returns only the rows the scope may see (as Row-Level Security does)', async () => {
  const base = memStore(seed());
  const mine = await scoped(base, { scope: 'tenant', email: A }).listPrefix('as_rt:');
  assert.deepEqual(mine.map((r) => r.k), ['as_rt:' + A]);
  assert.equal((await systemStore(base).listPrefix('as_rt:')).length, 2, 'the system scope sees every account');
  assert.equal((await scoped(base, { scope: 'public' }).listPrefix('as_rt:')).length, 0, 'public sees no account rows');
});

test('public reads routing rows only, then switches to the owner the routing row names', async () => {
  const base = memStore(seed()), pub = scoped(base, { scope: 'public' });
  const tok = JSON.parse((await pub.get('as_tok:abcdef0123456789')).v);
  await assert.rejects(() => pub.get('as_data:' + B), /refused/);
  const owner = pub.forTenant(tok.email);
  assert.ok(await owner.get('as_data:' + B));
  await assert.rejects(() => owner.get('as_data:' + A), /refused/, 'and only that owner');
});

test('no context, or a context without an account, is refused (fails closed)', () => {
  const base = memStore();
  assert.throws(() => scoped(base, null), /without a tenant context/);
  assert.throws(() => scoped(base, { scope: 'tenant' }), /needs the account email/);
  assert.throws(() => scoped(base, { scope: 'owner' }), /without a tenant context/);
});

test('a tenant store cannot widen itself: no switching account, no public, no system', () => {
  const st = scoped(memStore(), { scope: 'tenant', email: A });
  assert.equal(st.forTenant(A.toUpperCase()), st, 'same account is fine');
  assert.throws(() => st.forTenant(B), /cannot switch/);
  assert.throws(() => st.forSystem('x'), /Only the system scope/);
  assert.throws(() => st.forPublic(), /cannot become public/);
});

test('delegation works only when the user records prove an agency link', async () => {
  const OWNER = 'agency@ag.test', CLIENT = 'client@c.test', STAFF = 'staff@ag.test', OTHER = 'other@x.test', CLIENT2 = 'client2@c.test';
  const users = {
    [OWNER]: { kind: 'agency', agencyRole: 'owner', agency: OWNER }, [STAFF]: { kind: 'staff', agencyRole: 'member', agency: OWNER },
    [CLIENT]: { kind: 'client', agency: OWNER }, [CLIENT2]: { kind: 'client', agency: 'someone-else@ag2.test' }, [OTHER]: {},
  };
  assert.equal(canDelegate(users, OWNER, CLIENT), true, 'owner → own client');
  assert.equal(canDelegate(users, STAFF, CLIENT), true, 'same-agency staff → client');
  assert.equal(canDelegate(users, CLIENT, OWNER), true, 'client → agency wallet');
  assert.equal(canDelegate(users, OWNER, CLIENT2), false, 'not another agency\'s client');
  assert.equal(canDelegate(users, OTHER, CLIENT), false);
  assert.equal(canDelegate(users, CLIENT, CLIENT2), false, 'a client never reaches another client');
  assert.equal(canDelegate({ ...users, [STAFF]: { kind: 'staff', agencyRole: 'viewer', agency: OWNER } }, STAFF, CLIENT), false, 'unknown staff role: no');

  const base = memStore({ as_users: users, ['as_data:' + CLIENT]: {}, ['as_data:' + CLIENT2]: {} });
  const viaOwner = await scoped(base, { scope: 'tenant', email: OWNER }).delegate(CLIENT, 'agency');
  assert.ok(await viaOwner.get('as_data:' + CLIENT));
  await assert.rejects(() => scoped(base, { scope: 'tenant', email: OWNER }).delegate(CLIENT2, 'agency'), /no agency link/);
  await assert.rejects(() => scoped(base, { scope: 'tenant', email: OTHER }).delegate(CLIENT, 'agency'), /no agency link/);
});

test('TENANCY=audit logs instead of refusing (first deploy on an existing database); unknown keys are refused in every mode', async () => {
  const base = memStore(seed()), st = scoped(base, { scope: 'tenant', email: A });
  const warn = console.warn, seen = []; console.warn = (m) => seen.push(String(m));
  process.env.TENANCY = 'audit';
  try {
    assert.ok(await st.get('as_data:' + B), 'allowed in audit mode');
    assert.ok(seen.some((m) => /would refuse/.test(m) && !m.includes(B)), 'logged, without the other account\'s email');
    await assert.rejects(() => st.get('as_newthing:1'), (e) => e.code === 'unknown_key');
  } finally { delete process.env.TENANCY; console.warn = warn; }
});

test('every storage key family used in the code is classified as tenant or system', () => {
  const files = [path.join(ROOT, 'server.js')];
  const walk = (d) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) walk(p); else if (/\.(m?js)$/.test(f.name)) files.push(p); } };
  for (const d of ['lib', 'api', 'scripts']) walk(path.join(ROOT, d));
  const NOT_KEYS = new Set(['as_cn_', 'as_conn', 'as_sys_', 'as_auth', 'as_autherr']); // a cookie name, prefix filters, URL fragments
  const found = new Set();
  for (const f of files) for (const m of fs.readFileSync(f, 'utf8').matchAll(/['"`](as_[a-z0-9_]+:?)/g)) found.add(m[1]);
  const known = (fam) => SYSTEM_KEYS.has(fam) || TENANT_FAMILIES.includes(fam) || SYSTEM_FAMILIES.some((s) => fam.startsWith(s) || s.startsWith(fam) && fam.endsWith(':') === s.endsWith(':') && fam === s);
  const missing = [...found].filter((fam) => !NOT_KEYS.has(fam) && !known(fam)).sort();
  assert.deepEqual(missing, [], 'classify these in lib/tenancy.js (TENANT_FAMILIES or SYSTEM_FAMILIES/SYSTEM_KEYS): ' + missing.join(', '));
  for (const fam of TENANT_FAMILIES) assert.equal(ownerOf(fam + 'x@y.test').owner, 'x@y.test', fam + ' resolves to its account');
});

// ---- TEN-1.2: switching at the point the owner is learned, and the agency view ----
test('reach(): public and system switch to the named account; a tenant reaches another account only through a proven link', async () => {
  const { reach } = await import('../lib/tenancy.js');
  const AG = 'agency@desk.test', CL = 'client@shop.test';
  const base = memStore({ ...seed(), as_users: { [AG]: { kind: 'agency', agency: AG, agencyRole: 'owner' }, [CL]: { kind: 'client', agency: AG }, [A]: {}, [B]: {} }, ['as_credits:' + AG]: { plan: 'agency' } });
  const sys = systemStore(base);
  const pub = sys.forPublic();
  await assert.rejects(pub.get('as_data:' + A), TenancyError, 'public cannot read a tenant row');
  assert.deepEqual(JSON.parse((await (await reach(pub, A)).get('as_data:' + A)).v), { a: 1 }, 'after a routing row names the owner');
  await assert.rejects((await reach(pub, A)).get('as_data:' + B), TenancyError, 'and only that owner');
  const a = sys.forTenant(A);
  assert.equal(await reach(a, A), a, 'same account: unchanged');
  await assert.rejects(reach(a, B), TenancyError, 'no link between two ordinary accounts');
  const client = sys.forTenant(CL);
  assert.ok(await (await reach(client, AG, 'wallet')).get('as_credits:' + AG), 'a client reads its agency wallet');
  assert.equal(await reach(base, B), base, 'a plain store (unit tests, scripts) is unchanged');
});

test('across(): an agency works on itself and its own clients and staff, one tenant per operation, never on a stranger', async () => {
  const { across } = await import('../lib/tenancy.js');
  const AG = 'agency@desk.test', CL = 'client@shop.test', ST = 'staff@desk.test', NEW = 'new@shop.test';
  const users = { [AG]: { kind: 'agency', agency: AG, agencyRole: 'owner' }, [CL]: { kind: 'client', agency: AG }, [ST]: { kind: 'staff', agency: AG, agencyRole: 'member' }, [A]: {}, [B]: {} };
  const base = memStore({ ...seed(), as_users: users, ['as_data:' + CL]: { c: 1 }, ['as_ag:' + AG]: { name: 'Desk' } });
  const sys = systemStore(base);
  for (const who of [AG, ST]) { // the owner, and a staff member acting for the agency
    const v = await across(sys.forTenant(who), AG, 'test');
    assert.deepEqual(JSON.parse((await v.get('as_ag:' + AG)).v), { name: 'Desk' });
    assert.deepEqual(JSON.parse((await v.get('as_data:' + CL)).v), { c: 1 }, who + ' reaches the agency client');
    await v.put('as_aguse:' + CL, '{}', 1);
    assert.ok(await v.get('as_users'), 'system rows stay readable');
    await assert.rejects(v.get('as_data:' + A), TenancyError, who + ' cannot reach a stranger');
    await assert.rejects(v.put('as_data:' + B, '{}', 1), TenancyError);
    const rows = await v.getMany(['as_data:' + CL, 'as_ag:' + AG]);
    assert.deepEqual(rows.map((r) => r.k), ['as_data:' + CL, 'as_ag:' + AG], 'getMany keeps the order of the keys');
  }
  const v = await across(sys.forTenant(AG), AG);
  await assert.rejects(v.get('as_data:' + NEW), TenancyError, 'not a client yet');
  users[NEW] = { kind: 'client', agency: AG }; base.m.set('as_users', { k: 'as_users', v: JSON.stringify(users), at: 3 });
  assert.equal(await v.get('as_data:' + NEW), null, 'a client created during the request is reachable once its user record exists');
  await assert.rejects(across(sys.forTenant(A), AG), TenancyError, 'an outsider cannot open the agency view');
});
