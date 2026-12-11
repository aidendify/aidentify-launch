// TEN-1.5: the app's own database login, the startup guard, scripts that never read blind, and idempotent .env plumbing.
// PGlite (PostgreSQL 18 in WebAssembly) stands in for the server: roles, grants and Row-Level Security are the real thing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sqlStore, appRoleSql, applyGrants, rlsProblems, assertSystemRead, ensureAppLogin, SYSTEM_PRE } from '../lib/db.js';
import { systemStore } from '../lib/tenancy.js';
import { planLogins, writeEnvKey, withLogin } from '../scripts/db-setup.mjs';

let PGlite = null; try { ({ PGlite } = await import('@electric-sql/pglite')); } catch { /* skipped below */ }
const skip = !PGlite && 'install devDependencies (@electric-sql/pglite)';
const A = 'alice@biz.test', B = 'bob@shop.test';

async function db() {
  const pg = new PGlite();
  let chain = Promise.resolve();
  const serial = (fn) => { const p = chain.then(fn, fn); chain = p.catch(() => {}); return p; };
  const q = (text, params = []) => serial(async () => (await pg.query(text, params)).rows);
  const tx = (pre, text, params = []) => serial(() => pg.transaction(async (t) => { await t.exec(pre); return (await t.query(text, params)).rows; }));
  const owner = sqlStore(q, { tx }); await owner.init();
  return { pg, q, tx, owner };
}

test('startup guard: a superuser, the table owner, and RLS that is not forced are refused; the app login passes', { skip }, async () => {
  const { q } = await db();
  assert.match((await rlsProblems(q)).join(' '), /not in force/, 'PGlite\'s default login is a superuser');
  for (const text of appRoleSql('aaas_app')) await q(text); // no password: PGlite has no network logins
  assert.equal(await applyGrants(q, 'aaas_app'), true);
  const attrs = (await q(`select rolsuper, rolbypassrls, rolcreaterole, rolcreatedb, rolcanlogin from pg_roles where rolname = 'aaas_app'`))[0];
  assert.deepEqual(attrs, { rolsuper: false, rolbypassrls: false, rolcreaterole: false, rolcreatedb: false, rolcanlogin: true });
  await q('set role aaas_app');
  assert.deepEqual(await rlsProblems(q), [], 'the app login is under Row-Level Security and cannot switch it off');
  await q('reset role');
  // the table owner (not a superuser) could switch RLS off: refused
  await q(`create role owner_t nosuperuser nobypassrls`); await q(`grant usage, create on schema public to owner_t`);
  await q(`alter table agentsphere_kv owner to owner_t`);
  await q('set role owner_t');
  assert.match((await rlsProblems(q)).join(' '), /owns the app's tables/);
  await q('reset role');
  // RLS enabled but not forced: refused
  await q(`alter table agentsphere_kv no force row level security`);
  await q('set role aaas_app');
  assert.match((await rlsProblems(q)).join(' '), /not in force/);
  await q('reset role');
  // BYPASSRLS: refused
  await q(`alter table agentsphere_kv force row level security`);
  await q(`create role bypass_t nosuperuser bypassrls`); await q(`grant usage on schema public to bypass_t`); await q(`grant select on agentsphere_kv to bypass_t`);
  await q('set role bypass_t');
  assert.match((await rlsProblems(q)).join(' '), /not in force/);
});

test('the app login works through its grants, and sees only its context\'s rows', { skip }, async () => {
  const { q, tx, owner } = await db();
  const so = systemStore(owner, 'seed');
  await so.put('as_data:' + A, '{"a":1}', 1); await so.put('as_data:' + B, '{"b":1}', 1);
  for (const text of appRoleSql('aaas_app')) await q(text);
  await applyGrants(q, 'aaas_app');
  await q('set role aaas_app');
  const app = sqlStore(q, { tx }); await app.init(); // schema current: no DDL by the app login
  const sys = systemStore(app, 'test');
  const a = sys.forTenant(A);
  assert.ok(await a.get('as_data:' + A));
  await a.put('as_rt:' + A, '[]', 2);
  await a.logEvent(A, 'login', 'password');
  assert.equal((await sys.all()).filter((r) => r.k.startsWith('as_data:')).length, 2, 'system scope sees all');
  assert.equal((await q('select count(*)::int as n from aaas_logins'))[0].n, 0, 'sign-in lines are readable only in system scope');
  assert.equal((await tx(SYSTEM_PRE, 'select count(*)::int as n from aaas_logins'))[0].n, 1);
  await assert.rejects(q(`alter table agentsphere_kv disable row level security`), /must be owner/, 'the app login cannot switch RLS off');
});

test('the app login never runs DDL: a schema behind this version stops with what to run', { skip }, async () => {
  const { q } = await db();
  for (const text of appRoleSql('aaas_app')) await q(text);
  await applyGrants(q, 'aaas_app');
  await q(`delete from agentsphere_migrations where version = 25`);
  await q('set role aaas_app');
  await assert.rejects(sqlStore(q).init(), /npm run db:setup/);
});

test('scripts refuse a read that did not run in system scope (no empty or partial backup that looks complete)', { skip }, async () => {
  const { q, tx, owner } = await db();
  await systemStore(owner, 'seed').put('as_data:' + A, '{}', 1);
  for (const text of appRoleSql('aaas_app')) await q(text);
  await applyGrants(q, 'aaas_app');
  await q('set role aaas_app');
  const app = sqlStore(q, { tx });
  const blind = await app.all();
  assert.equal(blind.length, 0, 'an unbound read sees nothing under RLS…');
  await assert.rejects(assertSystemRead(app, blind.length), /did not run in system scope/, '…and is refused, not written as an empty backup');
  await assert.rejects(assertSystemRead(app.bind({ scope: 'tenant', email: A })), /did not run in system scope/);
  const sys = app.bind({ scope: 'system' }), rows = await sys.all();
  assert.equal((await assertSystemRead(sys, rows.length)).n, 1);
  await assert.rejects(assertSystemRead(sys, 0), /read 0 rows but the table holds 1/);
});

test('TENANCY=audit: the database runs as system (the JS guard only logs), for a first deploy on an existing database', { skip }, async () => {
  const { q, tx, owner } = await db();
  await systemStore(owner, 'seed').put('as_data:' + B, '{}', 1);
  for (const text of appRoleSql('aaas_app')) await q(text);
  await applyGrants(q, 'aaas_app');
  await q('set role aaas_app');
  const app = sqlStore(q, { tx });
  const before = process.env.TENANCY;
  try {
    process.env.TENANCY = 'audit';
    assert.ok(await app.bind({ scope: 'tenant', email: A }).get('as_data:' + B), 'audit: visible (and logged by the JS guard)');
    process.env.TENANCY = 'enforce';
    assert.equal(await app.bind({ scope: 'tenant', email: A }).get('as_data:' + B), null, 'enforce: hidden by the database');
  } finally { if (before === undefined) delete process.env.TENANCY; else process.env.TENANCY = before; }
});

test('server start with both URLs (Docker): the owner creates the app login once, safe, and never changes it after', { skip }, async () => {
  const { q } = await db();
  const OWNER = 'postgres://postgres:ownerpw@db:5432/aaas', APP = 'postgres://aaas_app:first-pw@db:5432/aaas';
  assert.equal(await ensureAppLogin(q, OWNER, OWNER), 'same', 'one login for both: nothing to create (the guard then refuses it)');
  assert.equal(await ensureAppLogin(q, APP, OWNER), 'created');
  const attrs = (await q(`select rolsuper, rolbypassrls, rolcreaterole, rolcreatedb, rolcanlogin from pg_roles where rolname = 'aaas_app'`))[0];
  assert.deepEqual(attrs, { rolsuper: false, rolbypassrls: false, rolcreaterole: false, rolcreatedb: false, rolcanlogin: true });
  assert.equal(await ensureAppLogin(q, 'postgres://aaas_app:other-pw@db:5432/aaas', OWNER), 'exists', 'an existing login is left as it is (no password change)');
  assert.equal(await ensureAppLogin(q, 'postgres://nopass_app@db:5432/aaas', OWNER), 'skipped', 'no password: not created');
  await q('set role aaas_app');
  assert.deepEqual(await rlsProblems(q), [], 'the created login passes the start-up guard');
});

test('db:setup .env plan: the owner moves to DATABASE_ADMIN_URL once; a re-run changes nothing', () => {
  const OWNER = 'postgres://aidentify:ownerpw@127.0.0.1:5432/aidentify', APP = withLogin(OWNER, 'aaas_app', 'apppw');
  // first run: DATABASE_URL is the owner
  assert.deepEqual(planLogins({ url: OWNER }), { owner: OWNER, appUrl: '', moveOwner: true });
  // re-run: both set → the admin URL is the owner, the app URL is kept, nothing moves
  assert.deepEqual(planLogins({ admin: OWNER, url: APP }), { owner: OWNER, appUrl: APP, moveOwner: false });
  // DATABASE_URL already the app login and no admin URL: no owner to migrate with (setup stops and says so)
  assert.deepEqual(planLogins({ url: APP }), { owner: '', appUrl: APP, moveOwner: false });
  // --url wins as the owner
  assert.equal(planLogins({ arg: OWNER, url: APP }).owner, OWNER);
  // .env writes replace one line each and keep everything else
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'aaas-env-')), '.env');
  fs.writeFileSync(f, '# keep me\nDATABASE_URL=' + OWNER + '\nOTHER=1\n');
  writeEnvKey(f, 'DATABASE_ADMIN_URL', OWNER); writeEnvKey(f, 'DATABASE_URL', APP);
  writeEnvKey(f, 'DATABASE_ADMIN_URL', OWNER); writeEnvKey(f, 'DATABASE_URL', APP); // a second run: same file
  const txt = fs.readFileSync(f, 'utf8');
  assert.equal(txt, '# keep me\nDATABASE_URL=' + APP + '\nOTHER=1\nDATABASE_ADMIN_URL=' + OWNER + '\n');
  fs.rmSync(path.dirname(f), { recursive: true, force: true });
});
