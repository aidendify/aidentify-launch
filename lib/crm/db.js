// AIdentify CRM storage. Postgres when CRM_DATABASE_URL is a postgres URL.
// Local and tests can use PGlite (CRM_DATABASE_URL=pglite:memory, or unset off Vercel).
// Migrations in ./migrations run in name order, once each, under an advisory lock.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'migrations');
const env = (k, d = '') => (process.env[k] ?? d).toString().trim();
let poolP = null;

export const schemaName = () => { const s = env('CRM_DB_SCHEMA', 'crm'); if (!/^[a-z_][a-z0-9_]{0,40}$/.test(s)) throw new Error('CRM_DB_SCHEMA must be lower-case letters, digits or _'); return s; };

export function crmEnabled() {
  const u = env('CRM_DATABASE_URL');
  if (u === 'off' || u === '0' || u === 'false') return false;
  if (u) return true;
  if (process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME) return false;
  return true;
}

function driverKind() {
  const u = env('CRM_DATABASE_URL');
  if (!u || u === 'pglite' || u.startsWith('pglite:')) return 'pglite';
  return 'pg';
}

function pglitePath() {
  const u = env('CRM_DATABASE_URL');
  if (!u || u === 'pglite' || u === 'pglite:' || u === 'pglite:file') {
    const root = env('AIDENTIFY_DATA_DIR') || path.join(process.cwd(), 'data');
    return path.join(root, 'crm-pglite');
  }
  if (u === 'pglite:memory') return undefined;
  return u.slice('pglite:'.length);
}

const DATE_OID = 1082;
const INT8_OID = 20;
function ymd(v) {
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v)) return v.slice(0, 10);
  const d = v instanceof Date ? v : new Date(v);
  if (Number.isNaN(d.getTime())) return v;
  return d.toISOString().slice(0, 10);
}
function coerceRows(result) {
  const fields = result.fields || [];
  const rows = result.rows || [];
  if (!fields.length) return rows;
  return rows.map((row) => {
    const out = { ...row };
    for (const f of fields) {
      const v = out[f.name];
      if (v == null) continue;
      if (f.dataTypeID === DATE_OID) out[f.name] = ymd(v);
      else if (f.dataTypeID === INT8_OID && typeof v === 'bigint') out[f.name] = Number(v);
    }
    return out;
  });
}
function statementCount(sql) {
  const stripped = String(sql).replace(/--[^\n]*/g, '').replace(/'([^']|'')*'/g, "''");
  return stripped.split(';').map((s) => s.trim()).filter(Boolean).length;
}

async function pglitePool() {
  const { PGlite } = await import('@electric-sql/pglite');
  const where = pglitePath();
  if (where) await fs.mkdir(where, { recursive: true });
  const db = new PGlite(where);
  await db.waitReady;
  const run = async (text, params = []) => {
    if ((!params || !params.length) && statementCount(text) > 1) { await db.exec(text); return { rows: [] }; }
    const r = await db.query(text, params);
    return { rows: coerceRows(r) };
  };
  return {
    kind: 'pglite',
    async query(text, params) { return run(text, params); },
    async connect() { return { query: (t, a) => run(t, a), release() {} }; },
    async end() { await db.close(); },
    on() {},
  };
}

export async function pool() {
  if (!crmEnabled()) throw new Error('CRM is off');
  if (!poolP) poolP = (async () => {
    if (driverKind() === 'pglite') return pglitePool();
    const { default: pg } = await import('pg');
    pg.types.setTypeParser(20, (v) => Number(v));
    pg.types.setTypeParser(1082, (v) => v);
    const s = schemaName();
    const p = new pg.Pool({ connectionString: env('CRM_DATABASE_URL'), max: Number(env('CRM_DB_POOL_MAX', '10')) || 10, idleTimeoutMillis: 30000, options: `-c search_path=${s}` });
    p.on('error', (e) => console.error('CRM Postgres pool:', e.message));
    await migrate(p);
    return p;
  })().catch((e) => { poolP = null; throw e; });
  return poolP;
}

export async function migrate(p) {
  const s = schemaName(), c = await p.connect();
  try {
    await c.query('select pg_advisory_lock(hashtext($1))', ['crm_migrate:' + s]).catch(() => {});
    await c.query(`create schema if not exists "${s}"`);
    await c.query(`set search_path to "${s}"`);
    await c.query('create table if not exists _migrations (id text primary key, at timestamptz not null default now())');
    const done = new Set((await c.query('select id from _migrations')).rows.map((r) => r.id));
    const files = (await fs.readdir(DIR)).filter((f) => f.endsWith('.sql')).sort();
    const ran = [];
    for (const f of files) {
      if (done.has(f)) continue;
      const sql = await fs.readFile(path.join(DIR, f), 'utf8');
      await c.query('begin');
      try { await c.query(sql); await c.query('insert into _migrations (id) values ($1)', [f]); await c.query('commit'); ran.push(f); }
      catch (e) { await c.query('rollback'); throw new Error(`Migration ${f} failed: ${e.message}`); }
    }
    return ran;
  } finally { await c.query('select pg_advisory_unlock(hashtext($1))', ['crm_migrate:' + s]).catch(() => {}); c.release(); }
}

async function ready() {
  const p = await pool();
  if (!p._migrated && p.kind === 'pglite') { await migrate(p); p._migrated = true; }
  return p;
}
export async function q(text, params = []) { const p = await ready(); return (await p.query(text, params)).rows; }
export async function one(text, params = []) { return (await q(text, params))[0] || null; }
export async function tx(fn) {
  const p = await ready(), c = await p.connect();
  try {
    await c.query('begin');
    const out = await fn({ q: async (t, a = []) => (await c.query(t, a)).rows, one: async (t, a = []) => (await c.query(t, a)).rows[0] || null });
    await c.query('commit'); return out;
  } catch (e) { await c.query('rollback').catch(() => {}); throw e; } finally { c.release(); }
}
export async function closePool() { if (poolP) { const p = await poolP.catch(() => null); poolP = null; if (p) await p.end(); } }
