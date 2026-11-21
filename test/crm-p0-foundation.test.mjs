// CRM P0: migrations, sign-in, API keys and scopes, members, tenant isolation, errors, rate limit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { startCrm, crmDbUp, CRM_TEST_DB, dropSchema } from './crm-helpers.mjs';
const up = await crmDbUp();
const skip = up ? false : 'no CRM test database (CRM_TEST_DATABASE_URL)';

test('migrations are idempotent and create every table', { skip }, async () => {
  const schema = 't_mig_' + crypto.randomBytes(4).toString('hex');
  process.env.CRM_DB_SCHEMA = schema;
  const { default: pg } = await import('pg');
  const { migrate } = await import('../lib/crm/db.js');
  const p = new pg.Pool({ connectionString: CRM_TEST_DB });
  try {
    assert.deepEqual(await migrate(p), ['001_init.sql', '002_perf_indexes.sql']);
    assert.deepEqual(await migrate(p), [], 'second run changes nothing');
    const t = (await p.query('select table_name from information_schema.tables where table_schema = $1', [schema])).rows.map((r) => r.table_name);
    for (const name of ['workspace', 'business', 'handle', 'opportunity', 'activity', 'draft', 'sequence', 'enrollment', 'thread', 'message', 'trigger_event', 'booking', 'form', 'webhook', 'audit_log', 'api_key']) assert.ok(t.includes(name), name);
  } finally { await p.end(); await dropSchema(schema); delete process.env.CRM_DB_SCHEMA; }
});

test('auth, keys, scopes, members, isolation', { skip, timeout: 60000 }, async () => {
  const s = await startCrm();
  try {
    assert.equal((await s.call('GET', '/me')).status, 401, 'no token');
    assert.equal((await s.call('GET', '/me', undefined, 'garbage.token')).status, 401, 'bad session');
    assert.equal((await s.call('GET', '/me', undefined, 'crmk_nope_nope')).status, 401, 'bad key');
    const A = await s.signup('a-owner@example.com'), B = await s.signup('b-owner@example.com');
    const me = await s.call('GET', '/me', undefined, A); assert.equal(me.status, 200); assert.equal(me.d.scope, 'admin');
    // seeded defaults
    const pl = (await s.call('GET', '/pipelines', undefined, A)).d; assert.equal(pl[0].stages.length, 10); assert.equal(pl[0].stages[4].name, 'Replied');
    assert.equal((await s.call('GET', '/sequences', undefined, A)).d.length, 2);
    // keys
    const rk = (await s.call('POST', '/keys', { name: 'reader', scope: 'read' }, A)).d, wk = (await s.call('POST', '/keys', { name: 'routine', scope: 'write' }, A)).d;
    assert.match(rk.key, /^crmk_/);
    const listed = (await s.call('GET', '/keys', undefined, A)).d; assert.ok(listed.every((k) => !('hash' in k) && !('key' in k)), 'secrets never listed');
    assert.equal((await s.call('GET', '/businesses', undefined, rk.key)).status, 200);
    assert.equal((await s.call('POST', '/businesses', { name: 'X' }, rk.key)).status, 403, 'read key cannot write');
    const created = await s.call('POST', '/businesses', { name: 'Key Clinic', handles: [{ kind: 'email', value: 'k@clinic.example' }] }, wk.key); assert.equal(created.status, 200);
    assert.equal((await s.call('DELETE', '/businesses/' + created.d.id, undefined, wk.key)).status, 403, 'write key cannot delete');
    assert.equal((await s.call('POST', '/keys', { name: 'x' }, wk.key)).status, 403, 'keys cannot mint keys');
    assert.equal((await s.call('GET', '/keys', undefined, wk.key)).status, 403);
    assert.equal((await s.call('DELETE', '/keys/' + wk.id, undefined, A)).status, 200);
    assert.equal((await s.call('GET', '/me', undefined, wk.key)).status, 401, 'revoked key fails at once');
    // tenant isolation
    assert.equal((await s.call('GET', '/businesses/' + created.d.id, undefined, B)).status, 404);
    assert.equal((await s.call('PATCH', '/businesses/' + created.d.id, { name: 'hijack' }, B)).status, 404);
    assert.equal((await s.call('GET', '/businesses', undefined, B)).d.total, 0);
    assert.equal((await s.call('POST', '/activities', { business_id: created.d.id, type: 'note', body: 'x' }, B)).status, 404);
    // someone who already owns a CRM workspace cannot be added to another
    assert.equal((await s.call('POST', '/members', { email: 'b-owner@example.com' }, A)).status, 409);
  } finally { await s.stop(); }
});

test('members get write access, not admin', { skip, timeout: 60000 }, async () => {
  const s = await startCrm();
  try {
    const A = await s.signup('own@example.com');
    await s.call('GET', '/me', undefined, A);
    assert.equal((await s.call('POST', '/members', { email: 'staff@example.com' }, A)).status, 200);
    const M = await s.signup('staff@example.com');
    const me = (await s.call('GET', '/me', undefined, M)).d; assert.equal(me.scope, 'write'); assert.equal(me.workspace.owner_email, 'own@example.com');
    const b = await s.call('POST', '/businesses', { name: 'Shared Clinic' }, M); assert.equal(b.status, 200);
    assert.equal((await s.call('GET', '/businesses/' + b.d.id, undefined, A)).status, 200, 'owner sees member writes');
    assert.equal((await s.call('DELETE', '/businesses/' + b.d.id, undefined, M)).status, 403);
    assert.equal((await s.call('POST', '/keys', { name: 'm' }, M)).status, 403);
    assert.equal((await s.call('DELETE', '/businesses/' + b.d.id, undefined, A)).status, 200);
    const audit = (await s.call('GET', '/audit', undefined, A)).d; assert.ok(audit.some((x) => x.actor === 'staff@example.com'), 'audit records who');
  } finally { await s.stop(); }
});

test('errors are 4xx with a message, never a stack', { skip, timeout: 60000 }, async () => {
  const s = await startCrm();
  try {
    const A = await s.signup('err@example.com');
    const bj = await s.call('POST', '/businesses', '{not json', A); assert.equal(bj.status, 400); assert.equal(bj.d.error, 'bad_json');
    assert.equal((await s.call('POST', '/businesses', [], A)).status, 400);
    assert.equal((await s.call('GET', '/nope', undefined, A)).status, 404);
    assert.equal((await s.call('PUT', '/businesses', {}, A)).status, 405);
    assert.equal((await s.call('GET', '/businesses/abc', undefined, A)).status, 400);
    assert.equal((await s.call('POST', '/businesses', { name: 'x'.repeat(201) }, A)).status, 400);
    assert.equal((await s.call('GET', '/businesses?limit=100000', undefined, A)).status, 400);
    assert.equal((await s.call('GET', "/businesses?q=' or 1=1 --", undefined, A)).d.total, 0, 'search is parameterised');
  } finally { await s.stop(); }
});

test('rate limit answers 429 past the per-minute budget', { skip, timeout: 60000 }, async () => {
  const s = await startCrm({ CRM_RATE_LIMIT: '5', CRM_PUBLIC_RATE_LIMIT: '3' });
  try {
    const A = await s.signup('rl@example.com');
    const codes = []; for (let i = 0; i < 7; i++) codes.push((await s.call('GET', '/me', undefined, A)).status);
    assert.deepEqual(codes.slice(0, 5), [200, 200, 200, 200, 200]); assert.equal(codes[6], 429);
    const pub = []; for (let i = 0; i < 4; i++) pub.push((await s.call('GET', '/public/forms/nope')).status);
    assert.equal(pub[3], 429);
  } finally { await s.stop(); }
});
