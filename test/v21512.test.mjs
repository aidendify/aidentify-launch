// v2.15.12: a wrong database password is explained in plain words (never "Google sign-in failed"),
// and a local server keeps sign-in working on data/kv.json instead of failing every request.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { dbLoginProblem } from '../lib/db.js';

test('dbLoginProblem: wrong password, missing login, missing database, server down, other errors', () => {
  const pw = dbLoginProblem(Object.assign(new Error('password authentication failed for user "aidentify"'), { code: '28P01' }));
  assert.match(pw, /password in DATABASE_URL/); assert.match(pw, /"aidentify"/); assert.match(pw, /npm run db:fix/);
  assert.match(dbLoginProblem(Object.assign(new Error('role "aidentify" does not exist'), { code: '28000' })), /does not exist there/);
  assert.match(dbLoginProblem(Object.assign(new Error('database "aidentify" does not exist'), { code: '3D000' })), /does not exist yet/);
  assert.match(dbLoginProblem(Object.assign(new Error(''), { code: 'ECONNREFUSED' })), /not running/);
  assert.match(dbLoginProblem({ errors: [{ code: 'ECONNREFUSED', message: 'connect ECONNREFUSED 127.0.0.1:5432' }] }), /not running/);
  assert.equal(dbLoginProblem(new Error('duplicate key value')), '');
  assert.equal(dbLoginProblem(null), '');
});

test('wiring: store tests the login and falls back locally; Google callback and the 500 handler use the plain message', () => {
  const be = fs.readFileSync(new URL('../lib/backend.js', import.meta.url), 'utf8');
  assert.match(be, /await c\.q\('select 1'\)/);
  assert.match(be, /!hostedMode\(\) && env\('DB_FALLBACK'\)/);
  assert.match(be, /new HttpError\(503, 'db_login', why\)/);
  assert.match(fs.readFileSync(new URL('../lib/authx.js', import.meta.url), 'utf8'), /dbLoginProblem\(e\) \|\| 'Google sign-in failed: '/);
  assert.match(fs.readFileSync(new URL('../server.js', import.meta.url), 'utf8'), /error: 'db_login'/);
  assert.equal(JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).scripts['db:fix'], 'node scripts/db-fix.mjs');
});
