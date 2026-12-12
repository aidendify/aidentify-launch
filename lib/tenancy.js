// TEN-1: tenant isolation for the key-value store (pooled pattern: one table, every row owned by a tenant).
//
// A tenant is one business account. Who owns a row is decided from its key, here, and nowhere else:
//   • a key whose suffix is an email ("as_data:owner@biz.com", "as_outc:owner@biz.com:<id>") belongs to that account (a tenant row);
//   • a short, explicit allowlist of families are SYSTEM rows: app-wide records (as_users, as_settings…), routing indexes looked up before the
//     owner is known (share-link tokens, webhook phone ids…) and sign-in artefacts (one-time codes, reset tokens);
//   • anything else is refused. So a family nobody classified errs towards "private", never towards "shared".
//
// Every store a request or a background job uses is a SCOPED view of the real store:
//   tenant  → its own rows + system rows (a signed-in customer, or background work for one account)
//   public  → system rows only (share pages, webhooks, widgets before the owner is known); switch with forTenant(owner) once a routing row names it
//   system  → everything (admins, backup/restore, scripts, and the step of a background job that lists accounts). Explicit, never the default.
// The same rule runs again inside Postgres (Row-Level Security), from the scope and owner this file computes. With no scope, nothing is visible.
//
// TENANCY=enforce (default) refuses a cross-tenant access; TENANCY=audit only logs it (for a first deploy on an existing database).

import crypto from 'node:crypto';
export class TenancyError extends Error {
  constructor(code, message) { super(message); this.name = 'TenancyError'; this.code = code; this.status = code === 'unknown_key' ? 500 : 403; }
}

export const SYSTEM_TENANT = '00000000-0000-0000-0000-000000000000';
export const SYSTEM_OWNER = '__system__';

// App-wide rows with no suffix at all.
export const SYSTEM_KEYS = new Set(['as_users', 'as_admin', 'as_requests', 'as_settings', 'as_settings_audit', 'as_engage', 'as_postdue']);
// Families whose suffix is NOT the owning account: routing indexes, sign-in artefacts, platform rows. The value names the owner when there is one.
export const SYSTEM_FAMILIES = [
  'as_sys_',                                                   // platform rows (as_sys_aipool, as_sys_cron, as_sys_composio_ac:<slug>)
  'as_usage:',                                                 // platform AI usage per month
  'as_tok:', 'as_trk:', 'as_wgt:', 'as_cform:',                // share links, tracking pixels, chat widget, booking form (token → owner)
  'as_cpay:', 'as_cpayev:', 'as_cwamid:', 'as_cwaphone:',      // payment links, payment events, WhatsApp message ids and phones (→ owner)
  'as_waid:', 'as_wavt:', 'as_smsid:',                         // WhatsApp phone-number id, verify token, SMS number (→ owner)
  'as_tghook:', 'as_tgbot:', 'as_slhook:', 'as_slteam:',       // Telegram and Slack webhook ids (→ owner)
  'as_conntk:', 'as_ctrigtok:', 'as_agdom:',                   // one-time connector hop, Composio trigger token, agency custom domain (→ owner)
  'as_otp:', 'as_pwreset:', 'as_wl:', 'as_wle:',               // sign-in codes and reset tokens (used before sign-in), waitlist (not an account)
  'as_sess', 'as_rl', 'as_throttle',                           // legacy session and rate-limit rows from older versions
  'as_wb_site:', 'as_wb_ver:', 'as_wb_pub:', 'as_wb_slug:', 'as_wb_host:', 'as_launch_slug:', 'as_launch_host:', 'as_launch_cache:', // website builder records & routing (launch host → site, launch AI cache)
  'as_pay:', 'as_pay_utr:', 'as_corder:',                      // UPI payments and recharge orders
];
// Families whose suffix is the owning account's email (documentation and the code-coverage test; ownership itself comes from the email shape).
export const TENANT_FAMILIES = [
  'as_abt:', 'as_act:', 'as_ag:', 'as_agaudit:', 'as_aguse:', 'as_aikey:', 'as_appr:', 'as_board:', 'as_book:', 'as_cfy:', 'as_chcred:', 'as_chidx:',
  'as_clinic:', 'as_conn:', 'as_conno:', 'as_connp:', 'as_conv:', 'as_cos:', 'as_credits:', 'as_creq:', 'as_ctrig:', 'as_cusage:', 'as_data:', 'as_fch:',
  'as_cust:', 'as_fd:', 'as_fseen:', 'as_groups:', 'as_inbox:', 'as_live:', 'as_lsq:', 'as_lsrc:', 'as_mailfrom:', 'as_mem:', 'as_outc:', 'as_outopt:', 'as_pb:', 'as_pub:', 'as_rt:',
  'as_leadseen:', 'as_rules:', 'as_run:', 'as_site:', 'as_skills:', 'as_slack:', 'as_slack_seen:', 'as_soc:', 'as_tl:', 'as_toks:', 'as_tpl:', 'as_trks:', 'as_vis:',
  'as_prompts:', 'as_wf:', 'as_wfr:', 'as_xbrowser:',
  'as_wb_idx:', 'as_cledger:', 'as_plan:', 'as_launch_site:',
  'as_msub:', 'as_mled:', 'as_mevt:', 'as_midem:', 'as_hsum:', 'as_mwarn:',  // METER-1 file-store metering rows, chat summaries, low-credit warnings
];

const EMAIL = /^[^\s@:]+@[^\s@:]+$/;
const lower = (s) => String(s || '').trim().toLowerCase();

// → { owner: '<email>' } for a tenant row, { owner: SYSTEM_OWNER } for a system row; throws for a key nobody classified.
export function ownerOf(k) {
  const key = String(k || '');
  if (SYSTEM_KEYS.has(key)) return { owner: SYSTEM_OWNER, system: true };
  if (SYSTEM_FAMILIES.some((f) => key.startsWith(f))) return { owner: SYSTEM_OWNER, system: true };
  const colon = key.indexOf(':');
  if (key.startsWith('as_') && colon > 3) {
    const rest = key.slice(colon + 1), next = rest.indexOf(':');
    const email = next < 0 ? rest : rest.slice(0, next); // as_outc:<email>:<id>
    if (EMAIL.test(email)) return { owner: lower(email), system: false };
  }
  throw new TenancyError('unknown_key', `Storage key family "${familyOf(key)}" is not classified in lib/tenancy.js (tenant or system), so it is refused.`);
}
export const familyOf = (k) => { const s = String(k || ''); const i = s.indexOf(':'); return i < 0 ? s : s.slice(0, i + 1); };
// a prefix (for listPrefix) → the owner it is limited to, SYSTEM_OWNER, or null when it spans several accounts ("as_rt:")
export function ownerOfPrefix(prefix) {
  const p = String(prefix || '');
  if (SYSTEM_FAMILIES.some((f) => p.startsWith(f)) || SYSTEM_KEYS.has(p)) return SYSTEM_OWNER;
  const colon = p.indexOf(':');
  if (colon < 0) return null;
  const rest = p.slice(colon + 1), next = rest.indexOf(':');
  const email = next < 0 ? rest : rest.slice(0, next);
  return EMAIL.test(email) ? lower(email) : null;
}

export const tenancyMode = () => (lower(process.env.TENANCY) === 'audit' ? 'audit' : 'enforce');

// Agency links, checked from the server's own user records (never from what a page sends):
//   • the agency owner, or same-agency staff (owner/admin/member), may act on one of that agency's clients;
//   • a client or a staff member may spend from the agency owner's shared wallet (the agency id is the owner's email).
export function canDelegate(users, me, target) {
  const a = lower(me), b = lower(target), U = users || {};
  if (!a || !b) return false;
  if (a === b) return true;
  const mine = U[a] || {}, theirs = U[b] || {};
  if (theirs.kind === 'client' && theirs.agency) {
    const ag = lower(theirs.agency);
    if (ag === a) return true;
    if (mine.kind === 'staff' && lower(mine.agency) === ag && ['owner', 'admin', 'member'].includes(mine.agencyRole)) return true;
  }
  if ((mine.kind === 'client' || mine.kind === 'staff') && mine.agency && lower(mine.agency) === b) return true;
  // the agency itself (its id is the owner's email) manages its own staff logins
  if (theirs.kind === 'staff' && lower(theirs.agency) === a) return true;
  return false;
}

const parseJson = (s, d) => { try { return s ? JSON.parse(s) : d; } catch { return d; } };
const shown = (k) => familyOf(k) + (String(k).includes('@') ? '<account>' : '…');

// The scoped view. `base` is the real store (file or Postgres); `ctx` = { scope, email?, reason? }.
// The real store receives the context with every call (Postgres turns it into the RLS session settings of that one transaction).
export function scoped(base, ctx) {
  if (!base) throw new TenancyError('no_store', 'No store.');
  const scope = ctx && ctx.scope;
  if (!['tenant', 'public', 'system'].includes(scope)) throw new TenancyError('no_tenant_context', 'A store was used without a tenant context.');
  const me = scope === 'tenant' ? lower(ctx.email) : '';
  if (scope === 'tenant' && !EMAIL.test(me)) throw new TenancyError('no_tenant_context', 'A tenant store needs the account email.');
  const c = Object.freeze({ scope, email: me || undefined, reason: ctx.reason || undefined });
  const raw = typeof base.bind === 'function' && base.bindable ? base.bind(c) : base;

  const refuse = (op, k, why) => {
    const msg = `Tenant isolation: ${op} of ${shown(k)} refused (${why}).`;
    if (tenancyMode() === 'audit') { console.warn('[tenancy audit] would refuse: ' + msg); return; }
    throw new TenancyError('cross_tenant', msg);
  };
  const allowedOwner = (owner) => scope === 'system' || owner === SYSTEM_OWNER || (scope === 'tenant' && owner === me);
  const check = (op, k) => {
    const { owner } = ownerOf(k); // unknown families throw in every mode
    if (!allowedOwner(owner)) refuse(op, k, scope === 'public' ? 'a public request reads only routing rows until it knows the owner' : 'it belongs to another account');
  };
  const visible = (row) => { try { return row && allowedOwner(ownerOf(row.k).owner); } catch { return false; } };

  const view = {
    scope, email: me || undefined, tenancy: c,
    get kind() { return base.kind; }, get driver() { return base.driver; }, get schema() { return base.schema; }, get fallbackReason() { return base.fallbackReason; },
    async get(k) { check('read', k); return raw.get(k); },
    async put(k, v, at) { check('write', k); return raw.put(k, v, at); },
    async del(k) { check('delete', k); return raw.del(k); },
    async update(k, fn, opts) { check('write', k); return raw.update(k, fn, opts); },
    async getMany(keys) { for (const k of keys) check('read', k); return raw.getMany(keys); },
    async delMany(keys) { for (const k of keys) check('delete', k); return raw.delMany(keys); },
    // listing filters silently, the way RLS does: a prefix that spans accounts returns only the rows this scope may see
    async listPrefix(prefix) {
      const owner = ownerOfPrefix(prefix);
      if (owner && owner !== SYSTEM_OWNER && !allowedOwner(owner)) { refuse('list', prefix, 'it belongs to another account'); }
      const rows = await raw.listPrefix(prefix);
      return scope === 'system' || tenancyMode() === 'audit' ? rows : rows.filter(visible);
    },
    async all() { if (scope !== 'system') refuse('read all', 'as_*', 'only the system scope may read every row'); return raw.all(); },
    async lock(name, opts) { return base.lock(name, opts); },
    async flush() { return base.flush ? base.flush() : undefined; },

    // ---- switching scope
    forTenant(email, reason = '') {
      const e = lower(email);
      if (scope === 'tenant') { if (e === me) return view; throw new TenancyError('cross_tenant', 'A tenant store cannot switch to another account; use delegate().'); }
      return scoped(base, { scope: 'tenant', email: e, reason: reason || (scope + '→tenant') });
    },
    forPublic() { return scope === 'system' ? scoped(base, { scope: 'public' }) : scope === 'public' ? view : (() => { throw new TenancyError('cross_tenant', 'A tenant store cannot become public.'); })(); },
    forSystem(reason) {
      if (scope !== 'system') throw new TenancyError('cross_tenant', 'Only the system scope may hand out system access.');
      return reason ? scoped(base, { scope: 'system', reason }) : view;
    },
    // act for another account when the user records prove an agency link (see canDelegate)
    async delegate(target, reason = 'delegate') {
      const t = lower(target);
      if (scope === 'system') return scoped(base, { scope: 'tenant', email: t, reason });
      if (scope !== 'tenant') throw new TenancyError('cross_tenant', 'A public store cannot delegate.');
      if (t === me) return view;
      const users = parseJson((await raw.get('as_users'))?.v, {}) || {};
      if (!canDelegate(users, me, t)) {
        if (tenancyMode() === 'audit') { console.warn(`[tenancy audit] would refuse: delegate to another account (${reason}).`); return scoped(base, { scope: 'tenant', email: t, reason }); }
        throw new TenancyError('cross_tenant', `Tenant isolation: acting for another account refused (${reason}): no agency link between the two accounts.`);
      }
      return scoped(base, { scope: 'tenant', email: t, reason: reason + ' by ' + me });
    },
  };
  // only a store that has the sign-in log table offers logEvent (the file store writes data/logins.jsonl instead)
  if (typeof base.logEvent === 'function') view.logEvent = (...a) => base.logEvent(...a);
  // METER-1: SQL on the metering tables runs in this view's tenant context (the database's Row-Level Security filters it)
  if (typeof raw.sql === 'function') { view.sql = (text, params) => raw.sql(text, params); view.meterNames = raw.meterNames; }
  return view;
}

// The real store, wrapped once: system scope, from which requests and jobs take narrower views.
export const systemStore = (base, reason = 'system') => scoped(base, { scope: 'system', reason });

// Switch to the account a trusted lookup has named (a token's routing row, a webhook's phone id, a signed OAuth state, a job's list):
//   public / system scope → that account's tenant scope; tenant scope → only with a proven agency link (delegate); a plain store (unit tests) → unchanged.
// Call it at the point where the owner is learned, never with an email taken from a request body.
export async function reach(st, email, reason = 'lookup') {
  if (!st || typeof st.forTenant !== 'function') return st;
  if (st.scope === 'tenant') return st.email === lower(email) ? st : st.delegate(email, reason);
  return st.forTenant(email, reason);
}

// An agency's view: the agency's own account, plus each of its clients and staff, reached one key at a time.
// Every operation is routed to the one account that owns its key and runs as exactly that tenant (one RLS tenant per
// transaction in Postgres). Reaching another account goes through delegate(), which re-checks the agency link in the
// server's user records at that moment, so an account outside the agency is refused, and a client created during the
// request is reachable as soon as its user record exists.
export async function across(st, homeEmail, reason = 'agency') {
  if (!st || typeof st.forTenant !== 'function') return st;
  const home = await reach(st, homeEmail, reason), id = lower(homeEmail), views = new Map([[id, home]]);
  const to = async (owner) => { if (!views.has(owner)) views.set(owner, await home.delegate(owner, reason)); return views.get(owner); };
  const on = async (k) => { const o = ownerOf(k); return o.system ? home : to(o.owner); };
  const groups = async (keys) => { const m = new Map(); for (const k of keys) { const v = await on(k); m.set(v, [...(m.get(v) || []), k]); } return m; };
  return {
    scope: home.scope, email: home.email, tenancy: home.tenancy,
    get kind() { return home.kind; }, get driver() { return home.driver; }, get schema() { return home.schema; },
    async get(k) { return (await on(k)).get(k); },
    async put(k, v, at) { return (await on(k)).put(k, v, at); },
    async del(k) { return (await on(k)).del(k); },
    async update(k, fn, o) { return (await on(k)).update(k, fn, o); },
    async getMany(keys) {
      const got = new Map();
      for (const [v, ks] of await groups(keys)) for (const row of (await v.getMany(ks)) || []) if (row) got.set(row.k, row);
      return keys.map((k) => got.get(k)).filter(Boolean);
    },
    async delMany(keys) { for (const [v, ks] of await groups(keys)) await v.delMany(ks); },
    async listPrefix(prefix) { const o = ownerOfPrefix(prefix); return (o && o !== SYSTEM_OWNER ? await to(o) : home).listPrefix(prefix); },
    all: () => home.all(), lock: (n, o) => home.lock(n, o), flush: () => home.flush(),
    forTenant: (e, r) => (lower(e) === id ? home : home.forTenant(e, r)),
    forPublic: () => home.forPublic(), forSystem: (r) => home.forSystem(r),
    delegate: (t, r) => to(lower(t)),
    ...(typeof home.logEvent === 'function' ? { logEvent: (...x) => home.logEvent(...x) } : {}),
    ...(typeof home.sql === 'function' ? { sql: (t, p) => home.sql(t, p), meterNames: home.meterNames } : {}),
  };
}

// A short, stable, non-reversible folder name for one account (files on disk, object-store prefixes). Never the email itself.
export function tenantKey(email) {
  const e = lower(email);
  if (!EMAIL.test(e)) throw new TenancyError('no_tenant', 'Tenant isolation: this file belongs to an account, and none was given.');
  return crypto.createHash('sha256').update('aaas-tenant:' + e).digest('hex').slice(0, 20);
}
