// AIdentify CRM API: /api/crm/v1/*. Relational Postgres (lib/crm/db.js). Mounted from lib/backend.js.
// Auth: the app's session token (owner = admin, member = write) or an API key "crmk_..." with scope read | write | admin.
// Public routes (booking page, lead forms) live under /api/crm/v1/public/ and are rate limited per IP.
import crypto from 'node:crypto';
import { crmEnabled, q, one, tx } from './db.js';
import { CrmError, obj } from './util.js';
import { seedWorkspace } from './seed.js';
import { audit } from './audit.js';

const env = (k, d = '') => (process.env[k] ?? d).toString().trim();
const ROUTES = [];
// scope: read | write | admin ; session: true = only a signed-in person (no API key) ; public: no auth
export function route(method, pattern, scope, fn, opts = {}) {
  const keys = []; const rx = new RegExp('^' + pattern.replace(/:([a-z_]+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
  ROUTES.push({ method, rx, keys, scope, fn, ...opts });
}
const RANK = { read: 1, write: 2, admin: 3 };

// --- rate limit (per principal, per minute; in memory per server process) ---
const hits = new Map();
function rateLimit(key, max) {
  if (!max) return;
  const now = Date.now(), w = (hits.get(key) || []).filter((t) => now - t < 60e3);
  if (w.length >= max) throw new CrmError(429, 'rate_limited', 'Too many requests. Try again in a minute.', { retryAfter: Math.ceil((60e3 - (now - w[0])) / 1000) });
  w.push(now); hits.set(key, w); if (hits.size > 20000) hits.clear();
}
export const _resetRateLimits = () => hits.clear();

export const hashKey = (s) => crypto.createHash('sha256').update(s).digest('hex');
async function fromKey(token) {
  const k = await one('select k.*, w.owner_email from api_key k join workspace w on w.id = k.workspace_id where k.hash = $1', [hashKey(token)]);
  if (!k || k.revoked_at) throw new CrmError(401, 'bad_key', 'This API key is not valid or was revoked.');
  q('update api_key set last_used_at = now() where id = $1', [k.id]).catch(() => {});
  return { ws: Number(k.workspace_id), actor: 'key:' + k.prefix, scope: k.scope, viaKey: true, keyId: Number(k.id) };
}
async function fromSession(session) {
  const who = await session(); // throws 401 when signed out
  let m = await one('select workspace_id, role from member where email = $1 order by (role = \'owner\') desc limit 1', [who.email]);
  // Staff accounts only get in when they already own or belong to a workspace (e.g. AIdentify's own CRM, created by the import).
  if (!m && (who.role === 'admin' || who.role === 'pricing')) throw new CrmError(403, 'customers_only', 'Staff accounts do not have a CRM workspace.');
  if (!m) {
    m = await tx(async (t) => {
      const w = await t.one('insert into workspace (name, owner_email) values ($1, $2) on conflict (owner_email) do update set name = workspace.name returning id', [(who.name || who.email.split('@')[0]) + ' CRM', who.email]);
      await t.q("insert into member (workspace_id, email, role) values ($1, $2, 'owner') on conflict do nothing", [w.id, who.email]);
      await seedWorkspace(t, Number(w.id));
      return { workspace_id: w.id, role: 'owner' };
    });
  }
  return { ws: Number(m.workspace_id), actor: who.email, scope: m.role === 'owner' ? 'admin' : 'write', role: m.role, viaKey: false };
}

export async function crmHandle({ method, pathname, body, headers = {}, ip = '', query = new URLSearchParams(), session }) {
  if (!crmEnabled()) throw new CrmError(503, 'crm_off', 'The CRM is not switched on here. Set CRM_DATABASE_URL.');
  await import('./routes.js'); // registers every route once
  const sub = pathname.slice('/api/crm/v1'.length) || '/';
  const r = ROUTES.find((x) => x.method === method && x.rx.test(sub));
  if (!r) {
    if (ROUTES.some((x) => x.rx.test(sub))) throw new CrmError(405, 'method_not_allowed', 'That method is not allowed here.');
    throw new CrmError(404, 'not_found', 'No such CRM endpoint.');
  }
  const params = {}; const m = sub.match(r.rx); r.keys.forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]); });
  let parsed = {};
  if (method !== 'GET' && method !== 'DELETE' && !r.raw) {
    try { parsed = typeof body === 'string' ? (body.trim() ? JSON.parse(body) : {}) : (body || {}); } catch { throw new CrmError(400, 'bad_json', 'The request body is not valid JSON.'); }
    obj(parsed);
  }
  if (r.public) {
    rateLimit('pub:' + ip, Number(env('CRM_PUBLIC_RATE_LIMIT', '20')));
    return r.fn({ body: parsed, raw: body, query, params, ip, headers });
  }
  const auth = String(headers.authorization || headers.Authorization || '');
  const tok = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!tok) throw new CrmError(401, 'signed_out', 'Sign in or send an API key.');
  const ctx = tok.startsWith('crmk_') ? await fromKey(tok) : await fromSession(session);
  rateLimit('p:' + ctx.actor, Number(env('CRM_RATE_LIMIT', '600')));
  if (r.session && ctx.viaKey) throw new CrmError(403, 'session_only', 'This needs a signed-in owner, not an API key.');
  if (RANK[ctx.scope] < RANK[r.scope]) throw new CrmError(403, 'forbidden', `This needs ${r.scope} access; you have ${ctx.scope}.`);
  const out = await r.fn({ ...ctx, body: parsed, raw: body, query, params, ip, headers });
  if (method !== 'GET' && r.audit !== false) audit(ctx, method + ' ' + r.rx.source.replace(/\\|\^|\$/g, ''), sub, parsed).catch(() => {});
  return out;
}
// For the security test: every registered route with its access rule.
export async function routeTable() { await import('./routes.js'); return ROUTES.map((r) => ({ method: r.method, path: r.rx.source.replace(/^\^|\$$/g, '').replace(/\(\[\^\/\]\+\)/g, () => ':p').replace(/\\/g, ""), keys: r.keys, scope: r.scope, public: !!r.public, session: !!r.session })); }

// Open (or create) the workspace owned by an AIdentify account. Used when a published site receives a lead.
export async function workspaceForOwner(email, name = '') {
  const who = String(email || '').trim().toLowerCase();
  if (!who) throw new CrmError(400, 'bad_email', 'A workspace needs an owner email.');
  const existing = await one("select workspace_id from member where email = $1 order by (role = 'owner') desc limit 1", [who]);
  if (existing) return Number(existing.workspace_id);
  const row = await tx(async (t) => {
    const w = await t.one('insert into workspace (name, owner_email) values ($1, $2) on conflict (owner_email) do update set name = workspace.name returning id', [(name || who.split('@')[0]) + ' CRM', who]);
    await t.q("insert into member (workspace_id, email, role) values ($1, $2, 'owner') on conflict do nothing", [w.id, who]);
    const seeded = await t.one('select 1 from pipeline where workspace_id = $1 limit 1', [w.id]);
    if (!seeded) await seedWorkspace(t, Number(w.id));
    return w;
  });
  return Number(row.id);
}
