// Postgres storage (Neon or any Postgres). One key-value table, the same shape as data/kv.json.
//
//   Driver:  Neon URLs (*.neon.tech) use @neondatabase/serverless over HTTPS (works on Vercel and behind firewalls);
//            every other URL uses node-postgres ("pg") with a connection pool. DB_DRIVER=neon|pg forces one.
//   Schema:  DATABASE_SCHEMA=<name> keeps the tables in their own Postgres schema (tests, several apps in one database).
//   Tables:  agentsphere_kv (k, v, at, ver, updated_at): the data. The old name is kept so existing databases keep working.
//            agentsphere_locks: short leases, so only one server instance changes one workspace at a time.
//            agentsphere_migrations: which schema steps have run.
//   Writes:  put() is an upsert. update() is compare-and-swap on "ver" and retries, so two servers saving the same key
//            at the same moment cannot silently drop one of the changes. lock() gives a cross-instance lease.
//   Retries: transient network and Postgres errors (connection reset, admin shutdown, serialization) are retried.
//   Tenants: (TEN-1) every row has tenant_id → aaas_tenants (one per account; a nil-UUID row for system rows). Row-Level
//            Security (enabled and FORCED) lets an operation see and write only its context's rows: app.scope =
//            system (everything) | tenant (that account + system rows) | public (system rows); no context = nothing.
//            The context is set per operation inside one short transaction (set_config(..., true) = SET LOCAL).
import crypto from 'node:crypto';
import { ownerOf, tenancyMode, SYSTEM_TENANT, SYSTEM_OWNER } from './tenancy.js';
import { METER_PLANS } from './pricing.js';

const env = (k, d = '') => (process.env[k] ?? d).toString().trim();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TRANSIENT = /ECONNRESET|ETIMEDOUT|EPIPE|ECONNREFUSED|EAI_AGAIN|fetch failed|socket hang up|Connection terminated|timeout|terminating connection|too many connections/i;
const TRANSIENT_CODES = new Set(['57P01', '57P02', '57P03', '08000', '08003', '08006', '08001', '08004', '40001', '40P01', '53300']);
export const isTransient = (e) => !!e && (TRANSIENT_CODES.has(e.code) || TRANSIENT.test(String(e.message || e)));

// "The app cannot log in to / reach its database" in plain words, or '' for any other error (v2.15.12).
// 28P01 wrong password · 28000 no such login / not allowed · 3D000 no such database · connection refused / unknown host.
export function dbLoginProblem(e) {
  if (!e) return '';
  const code = e.code || '', msg = String(e.message || '') + ' ' + (Array.isArray(e.errors) ? e.errors.map((x) => x && (x.message || x.code)).join(' ') : '');
  const user = (msg.match(/for user "([^"]+)"/) || [])[1];
  if (code === '28P01' || /password authentication failed/i.test(msg))
    return `The app can't log in to its PostgreSQL database: the password in DATABASE_URL (.env) is not the password of the database login${user ? ` "${user}"` : ''}. Fix: run "npm run db:fix" in the AaaS folder, then restart with "npm start".`;
  if (code === '28000' || /role "[^"]+" does not exist|no pg_hba\.conf entry/i.test(msg))
    return `The app can't log in to its PostgreSQL database: the login${user ? ` "${user}"` : ''} in DATABASE_URL (.env) does not exist there. Fix: run "npm run db:fix" in the AaaS folder, then restart with "npm start".`;
  if (code === '3D000' || /database "[^"]+" does not exist/i.test(msg))
    return 'The database named in DATABASE_URL (.env) does not exist yet. Fix: run "npm run db:fix" in the AaaS folder, then restart with "npm start".';
  if (code === 'ECONNREFUSED' || code === 'ENOTFOUND' || /ECONNREFUSED|ENOTFOUND|getaddrinfo/i.test(msg))
    return 'PostgreSQL is not running (or DATABASE_URL in .env points to the wrong place). Start PostgreSQL, or run "npm run db:fix", then restart with "npm start".';
  return '';
}

export function driverFor(url) {
  const forced = env('DB_DRIVER').toLowerCase();
  if (forced === 'neon' || forced === 'pg') return forced;
  try { return /\.neon\.tech$/i.test(new URL(url).hostname) ? 'neon' : 'pg'; } catch { return 'pg'; }
}

// → { q(text, params) => rows, tx(pre, text, params) => rows, close(), driver }
// tx runs `pre` (the tenant context, a fixed set_config statement) and one statement in ONE transaction, on one connection.
export async function connect(url, { driver = driverFor(url), retries = 3 } = {}) {
  let raw, rawTx, close = async () => {};
  if (driver === 'neon') {
    const mod = await import('@neondatabase/serverless');
    const sql = mod.neon(url);
    raw = async (text, params) => sql.query(text, params);
    rawTx = async (pre, text, params) => (await sql.transaction([sql.query(pre), sql.query(text, params)]))[1];
  } else {
    const { default: pg } = await import('pg');
    const pool = new pg.Pool({ connectionString: url, max: Number(env('DB_POOL_MAX', '10')) || 10, idleTimeoutMillis: 30000, connectionTimeoutMillis: 15000 });
    pool.on('error', (e) => console.error('Postgres pool:', e.message)); // an idle client dropped; the pool replaces it
    raw = async (text, params) => (await pool.query(text, params)).rows;
    rawTx = async (pre, text, params) => {
      const c = await pool.connect();
      let ok = false;
      try {
        await c.query('begin; ' + pre); // simple query: no parameters, both values checked by the caller
        const rows = (await c.query(text, params)).rows;
        await c.query('commit'); ok = true;
        return rows;
      } finally {
        if (!ok) await c.query('rollback').catch(() => {});
        c.release(!ok); // a connection that failed mid-transaction is discarded, never reused
      }
    };
    close = () => pool.end();
  }
  const q = async (text, params = []) => {
    for (let i = 0; ; i++) {
      try { return await raw(text, params); }
      catch (e) { if (i >= retries || !isTransient(e)) throw e; await sleep(150 * 3 ** i + crypto.randomInt(100)); }
    }
  };
  const tx = async (pre, text, params = []) => {
    for (let i = 0; ; i++) {
      try { return await rawTx(pre, text, params); }
      catch (e) { if (i >= retries || !isTransient(e)) throw e; await sleep(150 * 3 ** i + crypto.randomInt(100)); }
    }
  };
  return { q, tx, close, driver };
}

const ident = (s) => { if (!/^[a-z_][a-z0-9_]{0,50}$/.test(s)) throw new Error('DATABASE_SCHEMA must be lower-case letters, digits and _'); return '"' + s + '"'; };

// Half an emoji (a lone UTF-16 surrogate, e.g. text cut in the middle of 🎉) is fine for the app, but PostgreSQL
// refuses it as JSON, and one such record broke every report view ("invalid input syntax for type json").
// Saved text is cleaned first: a lone surrogate, raw or as a \uD83C escape, becomes U+FFFD (�). Whole emojis stay.
const LONE_HIGH = /\\u[dD][89abAB][0-9a-fA-F]{2}(?!\\u[dD][c-fC-F][0-9a-fA-F]{2})/g;
const LONE_LOW = /(?<!\\u[dD][89abAB][0-9a-fA-F]{2})\\u[dD][c-fC-F][0-9a-fA-F]{2}/g;
export function wellFormed(v) {
  if (typeof v !== 'string') return v;
  let s = typeof v.toWellFormed === 'function' ? v.toWellFormed() : v;
  if (s.includes('\\u')) s = s.replace(LONE_HIGH, '\\ufffd').replace(LONE_LOW, '\\ufffd');
  return s;
}
export function sqlStore(q, { schema = env('DATABASE_SCHEMA'), driver = 'pg', close = async () => {}, tx = null } = {}) {
  const S = schema ? ident(schema) + '.' : '';
  const QSN = ident(schema || 'public'), QS = QSN + '.'; // fully qualified, for the security definer function
  const T = S + 'agentsphere_kv', L = S + 'agentsphere_locks', M = S + 'agentsphere_migrations';
  // Every step is idempotent, so two instances starting at once are safe.
  const MIGRATIONS = [
    [1, `create table if not exists ${T} (k text primary key, v text, at bigint not null default 0, updated_at timestamptz not null default now())`],
    [2, `alter table ${T} add column if not exists ver bigint not null default 0`],
    [3, `create index if not exists agentsphere_kv_k_prefix on ${T} (k text_pattern_ops)`],
    [4, `create table if not exists ${L} (name text primary key, holder text not null, expires timestamptz not null)`],
    // v2.15.5: every sign-up and sign-in, one row each (written by the app)
    [5, `create table if not exists ${S}aaas_logins (id bigserial primary key, email text not null, event text not null, method text not null default 'password', at timestamptz not null default now())`],
    [6, `create index if not exists aaas_logins_at on ${S}aaas_logins (at desc)`],
    // v2.15.8: JSON read that never fails (half emojis repaired, anything else unreadable → null) for the views,
    // and a one-time repair of records saved before the app cleaned them
    [7, String.raw`create or replace function ${S}aaas_jsonb(t text) returns jsonb language plpgsql immutable as $f$
      begin
        return t::jsonb;
      exception when others then
        begin
          return regexp_replace(regexp_replace(t, '\\u[dD][89abAB][0-9a-fA-F]{2}(?!\\u[dD][c-fC-F][0-9a-fA-F]{2})', '\\ufffd', 'g'),
            '(?<!\\u[dD][89abAB][0-9a-fA-F]{2})\\u[dD][c-fC-F][0-9a-fA-F]{2}', '\\ufffd', 'g')::jsonb;
        exception when others then
          return null;
        end;
      end $f$`],
    [8, String.raw`update ${T} set v = regexp_replace(regexp_replace(v, '\\u[dD][89abAB][0-9a-fA-F]{2}(?!\\u[dD][c-fC-F][0-9a-fA-F]{2})', '\\ufffd', 'g'),
      '(?<!\\u[dD][89abAB][0-9a-fA-F]{2})\\u[dD][c-fC-F][0-9a-fA-F]{2}', '\\ufffd', 'g') where v ~ '\\u[dD][89a-fA-F][0-9a-fA-F]{2}'`],
    // ---- TEN-1: one tenant per account, tenant_id on every row, Row-Level Security (enabled and forced) ----
    [9, `create table if not exists ${S}aaas_tenants (id uuid primary key default gen_random_uuid(), email text not null unique, created_at timestamptz not null default now())`],
    [10, `insert into ${S}aaas_tenants (id, email) values ('${SYSTEM_TENANT}', '${SYSTEM_OWNER}') on conflict do nothing`],
    // the account's tenant id (created on first use). security definer with a pinned search_path: the app role needs no rights on aaas_tenants
    [11, `create or replace function ${QS}aaas_tenant_id(e text) returns uuid language plpgsql security definer set search_path = ${QSN}, pg_temp as $f$
      declare r uuid;
      begin
        if e is null or btrim(e) = '' then raise exception 'aaas_tenant_id: an account email is required'; end if;
        select id into r from ${QS}aaas_tenants where email = lower(btrim(e));
        if r is null then
          insert into ${QS}aaas_tenants (email) values (lower(btrim(e))) on conflict (email) do nothing returning id into r;
          if r is null then select id into r from ${QS}aaas_tenants where email = lower(btrim(e)); end if;
        end if;
        return r;
      end $f$`],
    [12, `revoke all on function ${QS}aaas_tenant_id(text) from public`],
    [13, `alter table ${T} add column if not exists tenant_id uuid`],
    // every existing row gets its owner's tenant (owner = lib/tenancy.js ownerOf(key)); then the column is required
    [14, async () => { await backfill(); await q(`alter table ${T} alter column tenant_id set not null`); }],
    [15, `do $d$ begin
      if not exists (select 1 from pg_constraint where conname = 'agentsphere_kv_tenant_fk' and conrelid = '${T}'::regclass) then
        alter table ${T} add constraint agentsphere_kv_tenant_fk foreign key (tenant_id) references ${S}aaas_tenants (id);
      end if; end $d$`],
    [16, `create index if not exists agentsphere_kv_tenant_k on ${T} (tenant_id, k text_pattern_ops)`],
    [17, `alter table ${T} enable row level security`],
    [18, `alter table ${T} force row level security`],
    [19, `drop policy if exists aaas_tenant_rows on ${T}`],
    [20, `create policy aaas_tenant_rows on ${T} using (case current_setting('app.scope', true)
        when 'system' then true
        when 'tenant' then tenant_id = '${SYSTEM_TENANT}'::uuid or tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
        when 'public' then tenant_id = '${SYSTEM_TENANT}'::uuid
        else false end) with check (case current_setting('app.scope', true)
        when 'system' then true
        when 'tenant' then tenant_id = '${SYSTEM_TENANT}'::uuid or tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
        when 'public' then tenant_id = '${SYSTEM_TENANT}'::uuid
        else false end)`],
    // sign-in log: any request may add its own line; only the system scope reads or removes lines
    [21, `alter table ${S}aaas_logins enable row level security`],
    [22, `alter table ${S}aaas_logins force row level security`],
    [23, `create policy aaas_logins_add on ${S}aaas_logins for insert with check (true)`],
    [24, `create policy aaas_logins_read on ${S}aaas_logins for select using (current_setting('app.scope', true) = 'system')`],
    [25, `create policy aaas_logins_remove on ${S}aaas_logins for delete using (current_setting('app.scope', true) = 'system')`],
    // ---- METER-1 (Dec 2026): plans, subscriptions, an append-only credit ledger and per-action usage events ----
    // Same tenant pattern as agentsphere_kv: tenant_id on every row, Row-Level Security enabled and forced. The ledger is
    // append-only for the app login (insert + read; rows are only removed in system scope when an account is deleted).
    [26, `create table if not exists ${S}plans (id text primary key, name text not null, price_inr integer not null, annual_inr integer not null,
        credits integer not null, workspaces integer not null, pooled boolean not null default false, trial_days integer not null default 0, updated_at timestamptz not null default now())`],
    [27, async () => { for (const p of METER_PLANS) await q(`insert into ${S}plans (id, name, price_inr, annual_inr, credits, workspaces, pooled, trial_days) values ($1,$2,$3,$4,$5,$6,$7,$8)
        on conflict (id) do update set name = excluded.name, price_inr = excluded.price_inr, annual_inr = excluded.annual_inr, credits = excluded.credits,
        workspaces = excluded.workspaces, pooled = excluded.pooled, trial_days = excluded.trial_days, updated_at = now()`, [p.id, p.name, p.priceInr, p.annualInr, p.credits, p.workspaces, p.pooled, p.trialDays]); }],
    [28, `create table if not exists ${S}subscriptions (account text primary key, tenant_id uuid not null references ${S}aaas_tenants (id),
        plan_id text not null references ${S}plans (id), status text not null, billing text not null default 'monthly',
        period_start timestamptz, period_end timestamptz, paid_until timestamptz, plan_left numeric(12,2) not null default 0, topup_left numeric(12,2) not null default 0,
        state jsonb not null default '{}'::jsonb, ver bigint not null default 0, created_at timestamptz not null default now(), updated_at timestamptz not null default now())`],
    [29, `create table if not exists ${S}credit_ledger (id bigserial primary key, tenant_id uuid not null references ${S}aaas_tenants (id), account text not null,
        workspace text, kind text not null, bucket text, credits numeric(12,2) not null, plan_after numeric(12,2), topup_after numeric(12,2), action text,
        usage_event_id text, idempotency_key text not null, detail jsonb, expires_at timestamptz, created_by text, created_at timestamptz not null default now())`],
    [30, `create unique index if not exists credit_ledger_idem on ${S}credit_ledger (idempotency_key)`],
    [31, `create index if not exists credit_ledger_account_at on ${S}credit_ledger (account, created_at desc)`],
    [32, `create table if not exists ${S}usage_events (id text primary key, tenant_id uuid not null references ${S}aaas_tenants (id), account text not null, workspace text,
        action text not null, idempotency_key text, status text not null, credits numeric(12,2) not null default 0, tier text, models text, calls integer not null default 0,
        tokens_in integer not null default 0, tokens_out integer not null default 0, cached_in integer not null default 0, cache_write integer not null default 0,
        cost_usd numeric(14,6) not null default 0, cost_inr numeric(14,4) not null default 0, escalated boolean not null default false, error text, meta jsonb,
        created_at timestamptz not null default now(), finished_at timestamptz)`],
    [33, `create index if not exists usage_events_account_at on ${S}usage_events (account, created_at desc)`],
    [34, `create index if not exists usage_events_action_at on ${S}usage_events (action, created_at desc)`],
    [35, `alter table ${S}subscriptions enable row level security`],
    [36, `alter table ${S}subscriptions force row level security`],
    [37, async () => { await q(`drop policy if exists meter_sub_rows on ${S}subscriptions`); await q(`create policy meter_sub_rows on ${S}subscriptions using (case current_setting('app.scope', true)
        when 'system' then true
        when 'tenant' then tenant_id = '${SYSTEM_TENANT}'::uuid or tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
        when 'public' then false
        else false end) with check (case current_setting('app.scope', true)
        when 'system' then true
        when 'tenant' then tenant_id = '${SYSTEM_TENANT}'::uuid or tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
        when 'public' then false
        else false end)`); }],
    [38, `alter table ${S}credit_ledger enable row level security`],
    [39, `alter table ${S}credit_ledger force row level security`],
    [40, async () => { await q(`drop policy if exists meter_ledger_read on ${S}credit_ledger`); await q(`create policy meter_ledger_read on ${S}credit_ledger for select using (case current_setting('app.scope', true)
        when 'system' then true
        when 'tenant' then tenant_id = '${SYSTEM_TENANT}'::uuid or tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
        when 'public' then false
        else false end)`); }],
    [41, async () => { await q(`drop policy if exists meter_ledger_add on ${S}credit_ledger`); await q(`create policy meter_ledger_add on ${S}credit_ledger for insert with check (case current_setting('app.scope', true)
        when 'system' then true
        when 'tenant' then tenant_id = '${SYSTEM_TENANT}'::uuid or tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
        when 'public' then false
        else false end)`); }],
    [42, async () => { await q(`drop policy if exists meter_ledger_remove on ${S}credit_ledger`); await q(`create policy meter_ledger_remove on ${S}credit_ledger for delete using (current_setting('app.scope', true) = 'system')`); }],
    [43, `alter table ${S}usage_events enable row level security`],
    [44, `alter table ${S}usage_events force row level security`],
    [45, async () => { await q(`drop policy if exists meter_event_rows on ${S}usage_events`); await q(`create policy meter_event_rows on ${S}usage_events using (case current_setting('app.scope', true)
        when 'system' then true
        when 'tenant' then tenant_id = '${SYSTEM_TENANT}'::uuid or tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
        when 'public' then false
        else false end) with check (case current_setting('app.scope', true)
        when 'system' then true
        when 'tenant' then tenant_id = '${SYSTEM_TENANT}'::uuid or tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
        when 'public' then false
        else false end)`); }],
    [46, `alter table ${S}plans enable row level security`],
    [47, `alter table ${S}plans force row level security`],
    [48, async () => { await q(`drop policy if exists meter_plans_read on ${S}plans`); await q(`create policy meter_plans_read on ${S}plans for select using (true)`); }],
    [49, async () => { await q(`drop policy if exists meter_plans_write on ${S}plans`); await q(`create policy meter_plans_write on ${S}plans for all using (current_setting('app.scope', true) = 'system') with check (current_setting('app.scope', true) = 'system')`); }],
  ];
  // TEN-1 backfill: the owner of each row comes from its key; a key no family claims stops the migration (never guessed as shared)
  async function backfill() {
    const rows = await q(`select k from ${T} where tenant_id is null`);
    const unknown = [], groups = new Map();
    for (const { k } of rows) {
      let o; try { o = ownerOf(k); } catch { unknown.push(k); continue; }
      const who = o.system ? SYSTEM_OWNER : o.owner;
      groups.set(who, [...(groups.get(who) || []), k]);
    }
    if (unknown.length) throw new Error(`Tenant isolation: ${unknown.length} stored row(s) belong to no known key family, so their owner is unknown: ${[...new Set(unknown.map((k) => String(k).replace(/[:@].*$/, '')))].slice(0, 10).join(', ')}. Add each family to lib/tenancy.js (tenant or system), then start again.`);
    for (const [who, keys] of groups) {
      const id = who === SYSTEM_OWNER ? SYSTEM_TENANT : String((await q(`select ${QS}aaas_tenant_id($1) as id`, [who]))[0].id);
      for (let i = 0; i < keys.length; i += 500) await q(`update ${T} set tenant_id = $1 where k = any($2::text[]) and tenant_id is null`, [id, keys.slice(i, i + 500)]);
    }
  }
  // Readable views over the app's data (no passwords, tokens or keys). Re-created on every start, so they always match
  // this version of the app. Times are shown in India time.
  const IST = (ms) => `(to_timestamp((${ms})::double precision / 1000) at time zone 'Asia/Kolkata')`;
  const CLINIC = `(select owner, c from (select substr(k, 11) as owner, ${S}aaas_jsonb(v) as c from ${T} where k like 'as_clinic:%' and v like '{%') z where c is not null)`;
  const VIEWS = [
    `create or replace view ${S}aaas_users as
      select u.key as email, u.value->>'name' as name, coalesce(u.value->>'role', 'customer') as account_type,
        ${IST("nullif(u.value->>'joined', '')")} as signed_up_at, ${IST("nullif(u.value->>'last', '')")} as last_seen_at,
        case when u.value->>'google' is not null then 'google' when coalesce(u.value->>'hash', '') = '' then 'email link' else 'password' end as sign_in_method,
        coalesce(u.value->>'suspended', '') not in ('', 'false', '0', 'null') as suspended,
        cl.c->>'biz' as business, cl.c->>'role' as industry, cl.c->>'city' as city, cl.c->>'phone' as business_phone
      from ${T} kv cross join lateral jsonb_each(coalesce(${S}aaas_jsonb(kv.v), '{}'::jsonb)) u
      left join ${CLINIC} cl on cl.owner = u.key
      where kv.k = 'as_users'`,
    `create or replace view ${S}aaas_businesses as
      select owner as email, c->>'biz' as business, c->>'role' as industry, c->>'city' as city, c->>'phone' as phone,
        coalesce(c->>'demo', '') not in ('', 'false', '0', 'null') as sample_data,
        jsonb_array_length(coalesce(c->'enquiries', '[]'::jsonb)) as enquiries, jsonb_array_length(coalesce(c->'leads', '[]'::jsonb)) as leads,
        jsonb_array_length(coalesce(c->'posts', '[]'::jsonb)) as posts, jsonb_array_length(coalesce(c->'patients', '[]'::jsonb)) as customers
      from ${CLINIC} x`,
    `create or replace view ${S}aaas_enquiries as
      select x.owner as business_email, x.c->>'biz' as business, e->>'name' as name, e->>'phone' as phone, e->>'email' as email,
        e->>'channel' as channel, e->>'message' as message, e->>'status' as status, e->>'source' as source, (e->>'at') as at
      from ${CLINIC} x cross join lateral jsonb_array_elements(case when jsonb_typeof(x.c->'enquiries') = 'array' then x.c->'enquiries' else '[]'::jsonb end) e`,
    `create or replace view ${S}aaas_leads as
      select x.owner as business_email, x.c->>'biz' as business, l->>'name' as name, l->>'phone' as phone, l->>'email' as email,
        l->>'channel' as channel, coalesce(l->>'stage', l->>'status') as stage, l->>'message' as message, (l->>'at') as at
      from ${CLINIC} x cross join lateral jsonb_array_elements(case when jsonb_typeof(x.c->'leads') = 'array' then x.c->'leads' else '[]'::jsonb end) l`,
    `create or replace view ${S}aaas_posts as
      select x.owner as business_email, x.c->>'biz' as business, p->>'text' as text, p->>'status' as status,
        (select string_agg(n, ', ') from jsonb_array_elements_text(case when jsonb_typeof(p->'platforms') = 'array' then p->'platforms' else '[]'::jsonb end) n) as networks,
        p->'publish'->>'status' as published, (p->>'at') as at
      from ${CLINIC} x cross join lateral jsonb_array_elements(case when jsonb_typeof(x.c->'posts') = 'array' then x.c->'posts' else '[]'::jsonb end) p`,
  ];
  let ready = null, pgVersion = 0;
  const init = () => (ready ||= (async () => {
    // TEN-1: only the login that owns the tables changes them. The app's own login (no superuser, no BYPASSRLS, data
    // rights only) never runs DDL: it checks that the schema is current and otherwise stops with what to run.
    const reg = (name) => (schema ? ident(schema) + '.' : '') + name;
    const has = Boolean((await q(`select to_regclass($1) is not null as ok`, [reg('agentsphere_migrations')]))[0].ok);
    const done = has ? new Set((await q(`select version from ${M}`)).map((r) => Number(r.version))) : new Set();
    const owns = !has || Boolean((await q(`select coalesce((select pg_has_role(current_user, c.relowner, 'MEMBER') from pg_class c where c.oid = to_regclass($1)), true) as ok`, [reg('agentsphere_kv')]))[0].ok);
    const pending = MIGRATIONS.filter(([v]) => !done.has(v));
    if (pending.length && !owns) throw new Error('The database schema is older than this version of the app, and this login may not change it (it is the app login, without owner rights). Run "npm run db:setup" (it migrates as the owner, DATABASE_ADMIN_URL), then start again.');
    if (pending.length) {
      if (schema) await q(`create schema if not exists ${ident(schema)}`);
      await q(`create table if not exists ${M} (version int primary key, applied_at timestamptz not null default now())`);
      for (const [v, step] of pending) {
        if (typeof step === 'function') await step(); else await q(step);
        await q(`insert into ${M} (version) values ($1) on conflict do nothing`, [v]);
      }
    }
    if (!owns) return; // the views belong to the owner; the app login only reads them
    try { pgVersion = Number((await q(`select current_setting('server_version_num') as n`))[0].n) || 0; } catch { pgVersion = 0; }
    // PostgreSQL 15+: the views run with the reader's rights, so Row-Level Security filters them as well (TEN-1)
    const invoker = (text) => (pgVersion >= 150000 ? text.replace(/^create or replace view (\S+) as/, 'create or replace view $1 with (security_invoker = true) as') : text);
    for (const text of VIEWS) { try { await q(invoker(text)); } catch (e) { console.error('Postgres view:', e.message); } } // views never stop the app
  })().catch((e) => { ready = null; throw e; }));

  // ---- TEN-1: the tenant context of one operation ----
  // Every operation of a bound store is one short transaction: set app.scope / app.tenant_id with set_config(..., true)
  // (= SET LOCAL, gone at commit), then the statement. Nothing outlives the transaction, so a pooled connection never
  // carries one account's context into the next request. Without tx (a bare query function, as some tests use) the
  // statement runs with no context: under Row-Level Security a non-superuser then sees and writes nothing (fails closed).
  const tenantIds = new Map();
  const tenantId = async (email) => {
    const e = String(email || '').toLowerCase();
    if (!e) throw new Error('Tenant isolation: a tenant operation needs the account.');
    if (!tenantIds.has(e)) { await init(); tenantIds.set(e, String((await q(`select ${QS}aaas_tenant_id($1) as id`, [e]))[0].id)); }
    return tenantIds.get(e);
  };
  const rowTenant = async (k) => { const o = ownerOf(k); return o.system ? SYSTEM_TENANT : tenantId(o.owner); };
  const preFor = async (ctx) => {
    // TENANCY=audit (first deploy on an existing database): the JS guard logs would-be refusals and the database runs as system
    const scope = ctx && ctx.scope && tenancyMode() === 'audit' ? 'system' : ctx && ctx.scope;
    if (!['system', 'tenant', 'public'].includes(scope)) throw new Error('Tenant isolation: unknown scope.');
    const tid = scope === 'tenant' ? await tenantId(ctx.email) : SYSTEM_TENANT;
    if (!UUID.test(tid)) throw new Error('Tenant isolation: bad tenant id.');
    return `select set_config('app.scope', '${scope}', true), set_config('app.tenant_id', '${tid}', true)`; // both values checked above
  };
  const runner = (ctx) => (!ctx || !tx) ? q : async (text, params = []) => tx(await preFor(ctx), text, params);

  const row = (r) => ({ k: r.k, v: r.v, at: Number(r.at) || 0 });
  const make = (run, ctx) => {
    const st = {
      kind: driver === 'neon' ? 'neon' : 'postgres',
      driver,
      schema: schema || 'public',
      init,
      close,
      // TEN-1: lib/tenancy.js binds a scope to this store; every operation then runs in that scope's context transaction
      bindable: !!tx,
      bind: (c) => make(runner(c), c),
      context: ctx || null,
      async all() { await init(); return (await run(`select k, v, at from ${T}`)).map(row); },
      // the scope this operation really ran in, and how many rows it can see, read in one transaction (scripts check it)
      async seen() { await init(); const r = (await run(`select coalesce(current_setting('app.scope', true), '') as scope, count(*)::bigint as n from ${T}`))[0]; return { scope: r.scope, n: Number(r.n) || 0 }; },
      // one row per sign-up / sign-in (aaas_logins)
      async logEvent(email, event, method) { await init(); await run(`insert into ${S}aaas_logins (email, event, method) values ($1, $2, $3)`, [String(email).slice(0, 200), String(event).slice(0, 20), String(method || 'password').slice(0, 20)]); },
      async get(k) { await init(); const r = await run(`select k, v, at, ver from ${T} where k = $1`, [k]); return r[0] ? { ...row(r[0]), ver: Number(r[0].ver) || 0 } : null; },
      async put(k, v, at) {
        await init();
        await run(`insert into ${T} (k, v, at, tenant_id) values ($1, $2, $3, $4)
                 on conflict (k) do update set v = excluded.v, at = excluded.at, ver = ${T}.ver + 1, updated_at = now()`, [k, wellFormed(v), Number(at) || Date.now(), await rowTenant(k)]);
      },
      async del(k) { await init(); await run(`delete from ${T} where k = $1`, [k]); },
      // METER-1: one statement on the metering tables, in this store's tenant context (RLS applies). meterNames → qualified names.
      async sql(text, params = []) { await init(); return run(text, params); },
      meterNames: { plans: S + 'plans', subscriptions: S + 'subscriptions', ledger: S + 'credit_ledger', events: S + 'usage_events', tenantFn: QS + 'aaas_tenant_id' },
      // several keys in one round trip (missing keys are left out)
      async getMany(keys) { await init(); if (!keys.length) return []; return (await run(`select k, v, at from ${T} where k = any($1::text[])`, [keys])).map(row); },
      // remove rows outright (no null placeholder rows left behind)
      async delMany(keys) { await init(); if (!keys.length) return 0; return (await run(`delete from ${T} where k = any($1::text[]) returning k`, [keys])).length; },
      async listPrefix(prefix) {
        await init();
        const like = String(prefix).replace(/[\\%_]/g, (c) => '\\' + c) + '%';
        return (await run(`select k, v, at from ${T} where k like $1 escape '\\'`, [like])).map(row);
      },
      // Read-modify-write without lost updates: fn(currentText|null) → new text (or undefined to leave it).
      // Each read and each write is its own short transaction: no row lock or connection is held while fn runs.
      async update(k, fn, { tries = 40 } = {}) {
        await init();
        for (let i = 0; i < tries; i++) {
          const cur = await st.get(k);
          const next = await fn(cur ? cur.v : null);
          if (next === undefined) return cur ? cur.v : null;
          const at = Date.now();
          const r = cur
            ? await run(`update ${T} set v = $2, at = $3, ver = ver + 1, updated_at = now() where k = $1 and ver = $4 returning k`, [k, wellFormed(next), at, cur.ver])
            : await run(`insert into ${T} (k, v, at, tenant_id) values ($1, $2, $3, $4) on conflict (k) do nothing returning k`, [k, wellFormed(next), at, await rowTenant(k)]);
          if (r.length) return next;
          await sleep(crypto.randomInt(Math.min(1000, 20 * 2 ** Math.min(i, 6)))); // someone else wrote first: read again and re-apply
        }
        throw new Error('Too many concurrent changes to ' + k + '; try again.');
      },
      // Cross-instance lease. Returns release(). Waits up to waitMs; a crashed holder's lease expires after ttlMs.
      async lock(name, { ttlMs = 30000, waitMs = 20000 } = {}) {
        await init();
        const holder = crypto.randomBytes(8).toString('hex'), end = Date.now() + waitMs;
        for (let i = 0; ; i++) {
          const r = await q(`insert into ${L} (name, holder, expires) values ($1, $2, now() + ($3::text || ' milliseconds')::interval)
                             on conflict (name) do update set holder = excluded.holder, expires = excluded.expires where ${L}.expires < now()
                             returning holder`, [name, holder, String(ttlMs)]);
          if (r[0] && r[0].holder === holder) return async () => { await q(`delete from ${L} where name = $1 and holder = $2`, [name, holder]).catch(() => {}); };
          if (Date.now() > end) throw new Error('Busy: another server is changing ' + name + '. Try again.');
          await sleep(Math.min(500, 20 * (i + 1)));
        }
      },
      async dropSchema() { if (!schema || schema === 'public') throw new Error('refusing to drop'); await q(`drop schema if exists ${ident(schema)} cascade`); ready = null; },
    };
    return st;
  };
  return make(q, null);
}

// ---- TEN-1: the app's own login, and the startup check ----
export const APP_ROLE = 'aaas_app';
export const SYSTEM_PRE = `select set_config('app.scope', 'system', true), set_config('app.tenant_id', '${SYSTEM_TENANT}', true)`;
const qIdent = (x) => '"' + String(x).replace(/"/g, '""') + '"';
const qLit = (x) => "'" + String(x).replace(/'/g, "''") + "'";
const ROLE_NAME = /^[a-z_][a-z0-9_]{0,62}$/;

// Create or update the app login: LOGIN, no superuser, no BYPASSRLS, cannot create roles or databases.
// The password is set only when one is given (a re-run never rotates it by accident). Needs CREATEROLE (or a superuser).
export function appRoleSql(role = APP_ROLE, password = '') {
  if (!ROLE_NAME.test(role)) throw new Error('The app login name must be lower-case letters, digits and _.');
  const attrs = 'login nosuperuser nobypassrls nocreaterole nocreatedb noinherit' + (password ? ' password ' + qLit(password) : '');
  return [
    `do $r$ begin if not exists (select 1 from pg_roles where rolname = ${qLit(role)}) then create role ${qIdent(role)} ${attrs}; end if; end $r$`,
    `alter role ${qIdent(role)} ${attrs}`,
  ];
}
// What the app login may do: use the schema, read the migration list, read/write rows (RLS decides which), take
// leases, add sign-in lines, look up its tenant id. Run by the table owner after every migration (idempotent).
export function appGrantSql(role = APP_ROLE, schema = '') {
  if (!ROLE_NAME.test(role)) throw new Error('The app login name must be lower-case letters, digits and _.');
  const N = schema ? ident(schema) : 'public', S = N + '.', R = qIdent(role);
  return [
    `grant usage on schema ${N} to ${R}`,
    `grant select on ${S}agentsphere_migrations to ${R}`,
    `grant select, insert, update, delete on ${S}agentsphere_kv, ${S}agentsphere_locks to ${R}`,
    `grant select, insert, delete on ${S}aaas_logins to ${R}`,
    `grant usage, select on sequence ${S}aaas_logins_id_seq to ${R}`,
    `grant execute on function ${S}aaas_tenant_id(text) to ${R}`,
    // METER-1: plans are read-only reference rows; the ledger is append-only (no update); events are updated when an action ends
    `grant select on ${S}plans to ${R}`,
    `grant select, insert, update, delete on ${S}subscriptions to ${R}`,
    `grant select, insert, delete on ${S}credit_ledger to ${R}`,
    `grant usage, select on sequence ${S}credit_ledger_id_seq to ${R}`,
    `grant select, insert, update, delete on ${S}usage_events to ${R}`,
    `grant select on ${S}aaas_users, ${S}aaas_businesses, ${S}aaas_enquiries, ${S}aaas_leads, ${S}aaas_posts to ${R}`,
  ];
}

// Startup guard: [] when the app's login is under Row-Level Security and cannot switch it off, else the reasons.
// row_security_active() is false for a superuser, for BYPASSRLS, and when RLS is off (or not forced for the owner).
export async function rlsProblems(q, schema = '') {
  const reg = (schema ? ident(schema) + '.' : '') + 'agentsphere_kv';
  const r = (await q(`select current_user as who,
      coalesce(row_security_active(to_regclass($1)), false) as active,
      coalesce((select pg_has_role(current_user, c.relowner, 'MEMBER') from pg_class c where c.oid = to_regclass($1)), false) as owner,
      coalesce((select relrowsecurity and relforcerowsecurity from pg_class c where c.oid = to_regclass($1)), false) as forced`, [reg]))[0];
  const out = [];
  if (!r.active || !r.forced) out.push(`Row-Level Security is not in force for the database login "${r.who}" (it is a superuser or has BYPASSRLS, or RLS is off on agentsphere_kv).`);
  if (r.owner) out.push(`The database login "${r.who}" owns the app's tables, so it could switch Row-Level Security off.`);
  return out;
}
export const tenancyAudit = () => tenancyMode() === 'audit';
// Grant the app login its rights (run as the table owner; idempotent). false when that login does not exist yet.
export async function applyGrants(q, role = APP_ROLE, schema = env('DATABASE_SCHEMA')) {
  if (!ROLE_NAME.test(String(role || ''))) { console.warn('Grants skipped: the database login name is not plain lower-case letters, digits and _; grant its rights by hand (docs/DATABASE.md).'); return false; }
  if (!(await q('select 1 from pg_roles where rolname = $1', [role])).length) return false;
  const list = appGrantSql(role, schema);
  for (const [i, text] of list.entries()) {
    try { await q(text); }
    catch (e) { if (i === list.length - 1) console.warn('Grant on the readable views skipped: ' + e.message); else throw e; } // views never stop the app
  }
  return true;
}

// Scripts (backup, export, copy-in, reports): the owner login (DATABASE_ADMIN_URL, else DATABASE_URL), every operation
// in system scope. sys(text, params) runs one statement in a system-scope transaction (views, counts).
export const adminUrl = () => env('DATABASE_ADMIN_URL') || env('DATABASE_URL');
// The owner (q) makes sure the app login named in appUrl exists and has its rights. Used at server start when both URLs
// are given (Docker): a login that is missing is created with the password from appUrl; one that exists is never
// changed (no password rotation). Returns 'created' | 'exists' | 'same' (appUrl is the owner itself) | 'skipped'.
export async function ensureAppLogin(q, appUrl, ownerUrl, schema = env('DATABASE_SCHEMA')) {
  const part = (u, k) => { try { return decodeURIComponent(new URL(u)[k]); } catch { return ''; } };
  const user = part(appUrl, 'username'), pw = part(appUrl, 'password');
  if (!user || !ROLE_NAME.test(user)) return 'skipped';
  if (user === part(ownerUrl, 'username')) return 'same';
  let made = 'exists';
  if (!(await q('select 1 from pg_roles where rolname = $1', [user])).length) {
    if (!pw) return 'skipped';
    for (const text of appRoleSql(user, pw)) await q(text);
    made = 'created';
  }
  await applyGrants(q, user, schema);
  return made;
}
export async function openSystem(url, { schema = env('DATABASE_SCHEMA'), migrate = true } = {}) {
  const c = await connect(url);
  const base = sqlStore(c.q, { driver: c.driver, close: c.close, tx: c.tx, schema });
  if (migrate) await base.init();
  return { st: base.bind({ scope: 'system' }), base, sys: (text, params = []) => c.tx(SYSTEM_PRE, text, params), q: c.q, close: c.close, driver: c.driver };
}
// A read that did not run in system scope may have been filtered by Row-Level Security and still look complete
// (an empty backup, a "no users yet" that re-copies old data). Refuse it, with the scope and count read in one transaction.
export async function assertSystemRead(st, got) {
  const s = typeof st.seen === 'function' ? await st.seen() : { scope: '', n: -1 };
  if (s.scope !== 'system') throw new Error('Refusing: this database read did not run in system scope, so Row-Level Security may have hidden rows. Nothing was written.');
  if (typeof got === 'number' && got !== s.n) throw new Error(`Refusing: read ${got} rows but the table holds ${s.n}. Nothing was written.`);
  return s;
}
