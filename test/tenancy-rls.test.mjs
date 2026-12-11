// TEN-1.4: Row-Level Security in PostgreSQL (PGlite, a real PostgreSQL 18 in WebAssembly). The app connects as a role
// that is NOT a superuser and has no BYPASSRLS, so the database itself enforces: an account sees and writes only its
// own rows (plus system rows); no context sees nothing; the context never leaks from one operation to the next.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sqlStore } from '../lib/db.js';
import { systemStore, TenancyError, SYSTEM_TENANT } from '../lib/tenancy.js';

let PGlite = null; try { ({ PGlite } = await import('@electric-sql/pglite')); } catch { /* skipped below */ }
const A = 'alice@biz.test', B = 'bob@shop.test';

// one PGlite connection = one session, like one pooled connection. Operations are serialised so a transaction is never
// interleaved with another (a pool hands each transaction its own connection).
async function setup() {
  const db = new PGlite();
  let chain = Promise.resolve();
  const serial = (fn) => { const p = chain.then(fn, fn); chain = p.catch(() => {}); return p; };
  const q = (text, params = []) => serial(async () => (await db.query(text, params)).rows);
  const tx = (pre, text, params = []) => serial(() => db.transaction(async (t) => { await t.exec(pre); return (await t.query(text, params)).rows; }));
  // the owner (superuser here) creates the schema, as npm run db:setup does with DATABASE_ADMIN_URL
  const owner = sqlStore(q, { tx });
  await owner.init();
  // legacy rows written before TEN-1 would be backfilled; here the owner seeds through the system scope
  const sysO = systemStore(owner, 'seed');
  await sysO.put('as_data:' + A, '{"a":"A-SECRET"}', 1);
  await sysO.put('as_data:' + B, '{"b":"B-SECRET"}', 1);
  await sysO.put('as_users', '{}', 1);
  await sysO.put('as_tok:' + 'f'.repeat(32), '{"email":"' + A + '"}', 1);
  // the app's own login: no superuser, no BYPASSRLS, data rights only
  await q(`create role aaas_app_t login nosuperuser nobypassrls nocreaterole nocreatedb`);
  await q(`grant usage on schema public to aaas_app_t`);
  await q(`grant select on agentsphere_migrations to aaas_app_t`);
  await q(`grant select, insert, update, delete on agentsphere_kv, agentsphere_locks, aaas_logins to aaas_app_t`);
  await q(`grant usage on sequence aaas_logins_id_seq to aaas_app_t`);
  await q(`grant execute on function aaas_tenant_id(text) to aaas_app_t`);
  await q(`set role aaas_app_t`);
  const who = (await q(`select current_user as u, (select rolsuper from pg_roles where rolname = current_user) as su, (select rolbypassrls from pg_roles where rolname = current_user) as by`))[0];
  assert.deepEqual(who, { u: 'aaas_app_t', su: false, by: false }, 'the test really runs as a role under RLS');
  const app = sqlStore(q, { tx }); // the app's store (migrations already ran)
  return { db, q, tx, app, sys: systemStore(app, 'test') };
}

test('RLS: each account sees and changes only its own rows (and system rows), enforced by PostgreSQL', { skip: !PGlite && 'install devDependencies (@electric-sql/pglite)' }, async () => {
  const { app, sys } = await setup();
  // bypass the JS guard on purpose: bind the raw store to A's context directly, so only the database stands in the way
  const rawA = app.bind({ scope: 'tenant', email: A });
  assert.match((await rawA.get('as_data:' + A)).v, /A-SECRET/);
  assert.equal(await rawA.get('as_data:' + B), null, 'B\'s row is invisible to A');
  assert.ok(await rawA.get('as_users'), 'system rows are visible');
  assert.deepEqual((await rawA.listPrefix('as_data:')).map((r) => r.k), ['as_data:' + A], 'a listing returns only A\'s rows');
  await rawA.del('as_data:' + B);
  await rawA.put('as_data:' + B, '{"hacked":1}', 2).catch(() => {}); // upsert on B's existing row: the update part is not allowed
  assert.match((await sys.forSystem('check').get('as_data:' + B)).v, /B-SECRET/, 'A could neither delete nor overwrite B\'s row');
  assert.equal((await rawA.update('as_data:' + B, () => '{"x":1}').catch(() => 'refused')), 'refused', 'compare-and-swap cannot create or change B\'s row');
  // the JS guard refuses first, with a clear error
  await assert.rejects(sys.forTenant(A).get('as_data:' + B), TenancyError);
  // system scope (admin, jobs) sees every row
  assert.equal((await sys.all()).filter((r) => r.k.startsWith('as_data:')).length, 2);
  // public: system rows only, until a routing row names the owner
  const rawPub = app.bind({ scope: 'public' });
  assert.ok(await rawPub.get('as_tok:' + 'f'.repeat(32)));
  assert.equal(await rawPub.get('as_data:' + A), null);
  assert.equal((await rawPub.put('as_data:' + A, '{}', 3).then(() => 'written', () => 'refused')), 'refused', 'public cannot write an account row');
});

test('RLS: no context sees nothing and writes nothing (fails closed)', { skip: !PGlite && 'install devDependencies (@electric-sql/pglite)' }, async () => {
  const { q, app } = await setup();
  assert.equal((await q('select count(*)::int as n from agentsphere_kv'))[0].n, 0, 'a bare query with no context returns no rows');
  assert.equal((await app.all()).length, 0, 'the unbound store sees nothing');
  await assert.rejects(q(`insert into agentsphere_kv (k, v, tenant_id) values ('as_users', '{}', '${SYSTEM_TENANT}') on conflict (k) do update set v = excluded.v`), /row-level security/);
  await assert.rejects(app.bind({ scope: 'nonsense' }).get('as_users'), /unknown scope/);
});

test('RLS: the context lives only inside its transaction; the next operation on the same connection sees nothing', { skip: !PGlite && 'install devDependencies (@electric-sql/pglite)' }, async () => {
  const { q, tx, app } = await setup();
  assert.ok(await app.bind({ scope: 'tenant', email: A }).get('as_data:' + A));
  const left = (await q(`select current_setting('app.scope', true) as s, current_setting('app.tenant_id', true) as t`))[0];
  assert.ok(!left.s && !left.t, 'no scope or tenant left on the connection: ' + JSON.stringify(left));
  assert.equal((await q('select count(*)::int as n from agentsphere_kv'))[0].n, 0);
  // an operation that FAILS inside its transaction (after the context was set) does not leave the context behind either
  await assert.rejects(tx(`select set_config('app.scope', 'system', true)`, 'select 1/0'), /division by zero/);
  const after = (await q(`select current_setting('app.scope', true) as s`))[0];
  assert.ok(!after.s, 'rolled back with its transaction');
  assert.equal((await q('select count(*)::int as n from agentsphere_kv'))[0].n, 0);
});

test('RLS: compare-and-swap update under 8 concurrent writers loses nothing', { skip: !PGlite && 'install devDependencies (@electric-sql/pglite)' }, async () => {
  const { sys } = await setup();
  const a = sys.forTenant(A);
  await a.put('as_rt:' + A, '[]', 1);
  await Promise.all(Array.from({ length: 8 }, (_, i) => a.update('as_rt:' + A, (cur) => JSON.stringify([...JSON.parse(cur || '[]'), i]))));
  assert.deepEqual(JSON.parse((await a.get('as_rt:' + A)).v).sort(), [0, 1, 2, 3, 4, 5, 6, 7]);
});

test('migration: rows written before TEN-1 get their owner\'s tenant; an unknown key family stops the migration', { skip: !PGlite && 'install devDependencies (@electric-sql/pglite)' }, async () => {
  const db = new PGlite();
  const q = async (text, params = []) => (await db.query(text, params)).rows;
  // a database at migration 8 (before TEN-1)
  const pre = sqlStore(q); await pre.init();
  await q(`delete from agentsphere_migrations where version >= 9`);
  await q(`alter table agentsphere_kv disable row level security`); await q(`alter table agentsphere_kv no force row level security`);
  await q(`drop policy if exists aaas_tenant_rows on agentsphere_kv`);
  await q(`alter table agentsphere_kv drop constraint if exists agentsphere_kv_tenant_fk`);
  await q(`alter table agentsphere_kv drop column tenant_id`);
  for (const p of ['aaas_logins_add', 'aaas_logins_read', 'aaas_logins_remove']) await q(`drop policy if exists ${p} on aaas_logins`);
  await q(`insert into agentsphere_kv (k, v) values ('as_data:${A}', '{}'), ('as_users', '{}'), ('as_mystery:x', '{}')`);
  await assert.rejects(sqlStore(q).init(), /no known key family.*as_mystery/, 'never guessed as shared');
  await q(`delete from agentsphere_kv where k = 'as_mystery:x'`);
  await sqlStore(q).init();
  const rows = await q(`select k, tenant_id::text as t, (select email from aaas_tenants where id = tenant_id) as e from agentsphere_kv order by k`);
  assert.deepEqual(rows.map((r) => [r.k, r.e]), [['as_data:' + A, A], ['as_users', '__system__']]);
  assert.equal(rows[1].t, SYSTEM_TENANT);
  const nn = (await q(`select is_nullable from information_schema.columns where table_name = 'agentsphere_kv' and column_name = 'tenant_id'`))[0];
  assert.equal(nn.is_nullable, 'NO');
});
