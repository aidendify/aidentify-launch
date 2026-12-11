# Database and tenant isolation (TEN-1)

One app, one database, the same tables for every customer ("pooled" multi-tenancy). Every row carries the account it
belongs to, and **two independent locks** keep one account out of another's rows:

1. **The app** (`lib/tenancy.js`): every request, webhook and background job gets a store that is scoped to one account.
   Reading or writing another account's key is refused before any SQL runs.
2. **PostgreSQL Row-Level Security**: the database itself hides every row that is not the current account's, even if
   lock 1 had a bug.

Setup, views and ready-made queries: [POSTGRES.md](POSTGRES.md). Backups: [BACKUPS.md](BACKUPS.md).

## 1. What a tenant is

- **Tenant = one business account** (one email). An agency's client is its own tenant.
- **System rows** belong to nobody and are shared: the account list `as_users`, platform settings, routing indexes
  (share links, webhooks), usage counters. They sit under the fixed tenant `00000000-0000-0000-0000-000000000000`.
- Who owns a row comes **from its key** (`as_data:<email>`, `as_conno:<email>`, ...) through one function, `ownerOf(key)`
  in `lib/tenancy.js`, used by both locks. A key family that is not registered there is **refused**: a new feature must
  register its keys, it cannot silently create shared rows.

## 2. Scopes

| Scope | Who | Sees |
|---|---|---|
| `tenant` | a signed-in customer; background work for one account | its own rows + system rows |
| `public` | share pages, webhooks, widgets, before the owner is known | system rows only; switches to `tenant` once a routing row names the owner |
| `system` | `role = admin` only, migrations, backup and the scripts, the "which accounts are due" step of background jobs | everything (logged) |
| none | anything else | **nothing**: reads return no rows, writes fail |

- The account id is **never taken from the browser**: it comes from the signed session token and the stored user.
- Agency owners and staff act on a client only when `as_users` proves the link (`st.delegate(client)`).
- The `pricing` team sees billing data only. Backup/restore in Settings are admin-only.
- `TENANCY=audit` (first deploy on an existing database): lock 1 only logs what it would refuse and SQL runs in system
  scope. Watch the log, then remove the setting (`enforce` is the default).

## 3. How PostgreSQL enforces it

- `aaas_tenants(id uuid, email)`; `agentsphere_kv.tenant_id uuid not null references aaas_tenants`, index
  `(tenant_id, k)`.
- `enable` + `force row level security` on `agentsphere_kv` and `aaas_logins` (FORCE: the table owner is under the rules
  too). Policy: `app.scope = 'system'` → all rows; `'tenant'` → `tenant_id` = the account or the system tenant;
  `'public'` → the system tenant; not set → none.
- Every store operation is **one short transaction**: `set_config('app.scope', …, true)` (= `SET LOCAL`) and the statement.
  The setting ends with the transaction, so a pooled connection never carries an account into the next request. A failed
  transaction is rolled back and its connection discarded.
- **Two logins:**
  - `DATABASE_ADMIN_URL`: the **owner**. It creates the tables and runs migrations. Only `npm run db:setup` and the
    server's start-up migration step use it.
  - `DATABASE_URL`: **`aaas_app`**. It can read and write rows and nothing else: no superuser, no BYPASSRLS, no
    CREATEROLE or CREATEDB, and it does not own the tables, so it cannot switch Row-Level Security off.
- **Start-up guard:** the server refuses to start (exit, or 503 on serverless) when the `DATABASE_URL` login is a
  superuser, has BYPASSRLS, owns the tables, or the tables are not under forced RLS. On this computer only,
  `ALLOW_DB_SUPERUSER=1` starts anyway with a warning.

## 4. Set it up (in this order)

```
npm run db:fix      # only if the login in .env is refused (wrong password, 28P01)
npm run db:setup    # tables + migrations, creates aaas_app, moves your login to DATABASE_ADMIN_URL,
                    # points DATABASE_URL at aaas_app, checks that aaas_app really is under RLS
npm start
```

If `db:setup` stops with "no CREATEROLE": `npm run db:fix -- --app-role` (creates `aaas_app` with the `postgres` admin,
then finishes the setup). Running `db:setup` again changes nothing.

**Docker (`docker compose up -d`):** `aaas` is the owner and `aaas_app` the app login; the server creates `aaas_app` on
start from the two URLs in `docker-compose.yml` (set `AAAS_APP_PASSWORD` in your shell to choose its password).

**EC2 (`sudo bash scripts/setup-postgres.sh`):** creates `aaas_app` with the `postgres` admin and runs `db:setup`.

**Neon / hosted Postgres:** the login Neon gives you owns the tables once it has created them, so the guard refuses it
as `DATABASE_URL` (it may also have BYPASSRLS through Neon's admin role). Put it in `DATABASE_ADMIN_URL` and run
`npm run db:setup` once to create `aaas_app`. **UNVERIFIED** on a real Neon project.

## 5. Looking at the data yourself (psql, pgAdmin)

The rows are under FORCE RLS, so **a session with no scope sees 0 rows**, including the owner's. That is the lock working.

- As the `postgres` superuser: you see everything.
- As the owner (`DATABASE_ADMIN_URL`), to read everything for this session:
  ```sql
  select set_config('app.scope', 'system', false);
  ```
- As `aaas_app` (`DATABASE_URL`): same command. `aaas_app` is a data login, not a reporting login; prefer the owner.
- `npm run users`, `npm run db:export-to-file` and `node scripts/db-backup.mjs backup` already open in system scope. They
  **refuse** a read that did not run in system scope, so a backup can never be silently empty.

## 6. Files outside the database

- Agent project folders: `data/projects/<account key>/<project>`. The account key is the first 20 hex characters of a
  SHA-256 of the email: stable, never the email itself. Folders made before TEN-1 (`data/projects/<project>`) are no
  longer used; move them by hand if needed.
- S3 picture uploads: `aaas-media/<account key>/<id>` (`aaas-media/shared/<id>` when the picture has no account).

## 7. Limits (said plainly)

- **`as_users` is one system row** holding every account, including password hashes. Every signed-in request can read
  it, because sign-in needs it. Moving accounts to their own table with its own RLS is the recommended next step.
- **Row-Level Security here is based on a setting the app sets.** It stops a bug in the app's own code from crossing
  accounts. It does **not** stop SQL injection running as `aaas_app`: injected SQL could set `app.scope` itself. The app
  sends only parameterised SQL; keep it that way.
- **Open decision:** the readable views (`aaas_users`, ...) run with the reader's rights on PostgreSQL 15+
  (`security_invoker`), so the read-only reporting login in POSTGRES.md section 4 would need the raw table. Until this is
  decided, report with `npm run users` or as the owner (section 5).
- There are no SQL relations between rows (each row is one JSON value), so "composite tenant foreign keys" do not apply.
  The one foreign key is `agentsphere_kv.tenant_id → aaas_tenants`.
- No vector store or Redis is in use; if one is added, give every entry the account key the same way.
