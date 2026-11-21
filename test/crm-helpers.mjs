// CRM test harness: a real server on a throwaway Postgres schema (dropped afterwards). Skips when no test database.
import crypto from 'node:crypto';
import { startServer } from './helpers.mjs';
export const CRM_TEST_DB = process.env.CRM_TEST_DATABASE_URL || 'postgres://crm:crm_local_dev@127.0.0.1:5432/aidentify_crm_test';
export async function crmDbUp() { try { const { default: pg } = await import('pg'); const c = new pg.Client({ connectionString: CRM_TEST_DB }); await c.connect(); await c.end(); return true; } catch { return false; } }
export async function dropSchema(schema) { const { default: pg } = await import('pg'); const c = new pg.Client({ connectionString: CRM_TEST_DB }); await c.connect(); await c.query(`drop schema if exists "${schema}" cascade`); await c.end(); }
export async function startCrm(extra = {}) {
  const schema = 't_' + crypto.randomBytes(5).toString('hex');
  const s = await startServer({ RATE_LIMIT: 'off', AI_PROVIDER: 'mock', AI_MOCK: 'on', CRM_DATABASE_URL: CRM_TEST_DB, CRM_DB_SCHEMA: schema, CRM_ALLOW_CLOCK: '1', CRM_WEBHOOK_ALLOW_PRIVATE: '1', CRM_RATE_LIMIT: '0', CRM_PUBLIC_RATE_LIMIT: '0', ...extra });
  const call = async (method, p, body, token, raw = false) => {
    const r = await fetch(s.base + '/api/crm/v1' + p, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)) });
    if (raw) return { status: r.status, text: await r.text(), headers: r.headers };
    let d = null; try { d = await r.json(); } catch { /* not json */ }
    return { status: r.status, d };
  };
  const signup = async (email, name = 'Owner') => (await s.api('/api/auth/signup', { email, name, password: 'Crm-test-pass-123!' })).d.token;
  return { ...s, schema, call, signup, stop: async () => { await s.stop(); await dropSchema(schema); } };
}
