#!/usr/bin/env node
// Set up PostgreSQL for this app in one step (v2.15.5):  npm run db:setup  [-- --url postgres://user:pass@host:5432/db]
//   1. finds the database: --url, else DATABASE_URL (environment or .env), else the local default
//      postgres://aaas:aaas@localhost:5432/aaas (what docker compose and scripts/setup-postgres.sh create)
//   2. connects and creates the app's tables and the readable views (aaas_users, aaas_logins, aaas_businesses,
//      aaas_enquiries, aaas_leads, aaas_posts)
//   3. copies what is already in data/kv.json into the database (first time only; checked row by row)
//   4. (TEN-1) creates the app's own login aaas_app (no superuser, no BYPASSRLS, cannot create roles or databases; data
//      rights only) and grants it what the app needs. The login you ran this with stays the OWNER (tables, migrations).
//   5. .env: DATABASE_ADMIN_URL = the owner login (kept, never lost), DATABASE_URL = aaas_app. Safe to run again: an
//      existing DATABASE_ADMIN_URL is the owner, and the app login's password is not changed on a re-run.
//      Creating aaas_app needs CREATEROLE; if this login lacks it: npm run db:fix -- --app-role (asks for the admin password).
//   6. prints how many users / sign-ins / businesses are in it
// The connection string's password is never printed.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import { connect, sqlStore, appRoleSql, applyGrants, rlsProblems, assertSystemRead, SYSTEM_PRE, APP_ROLE } from '../lib/db.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ENV_FILE = process.env.AIDENTIFY_ENV_FILE || path.join(ROOT, '.env');
const DEFAULT_URL = 'postgres://aaas:aaas@localhost:5432/aaas';
const args = process.argv.slice(2);
const opt = (n) => { const i = args.indexOf('--' + n); return i >= 0 && args[i + 1] ? args[i + 1] : ''; };
export const mask = (u) => String(u).replace(/(\/\/[^:/@]+:)[^@]*@/, '$1****@');

function envFileValue(key) {
  if (!fs.existsSync(ENV_FILE)) return '';
  for (const line of fs.readFileSync(ENV_FILE, 'utf8').split(/\r?\n/)) {
    const equals = line.indexOf('=');
    if (equals < 0) continue;
    const name = line.slice(0, equals).trim();
    if (name !== key || !/^[A-Z0-9_]+$/.test(name)) continue;
    let value = line.slice(equals + 1).trim();
    for (let j = 0; j < value.length; j++) if (value[j] === '#' && (j === 0 || /\s/.test(value[j - 1]))) { value = value.slice(0, j).trim(); break; } // inline # comment, as server.js reads it
    if (value.length >= 2 && (value[0] === '"' || value[0] === "'") && value[value.length - 1] === value[0]) value = value.slice(1, -1);
    return value;
  }
  return '';
}
// KEY=… in .env: replaces an empty/old line or adds one (the rest of .env is untouched)
export function writeEnvKey(file, key, value) {
  if (!/^[A-Z0-9_]+$/.test(key)) throw new Error('bad key');
  const txt = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const line = key + '=' + value;
  const keyLine = new RegExp('^[ \\t]*' + key + '[ \\t]*=[^\\r\\n]*$', 'm');
  const out = keyLine.test(txt) ? txt.replace(keyLine, () => line) : txt + (txt.endsWith('\n') || !txt ? '' : '\n') + line + '\n';
  fs.writeFileSync(file, out);
}
export const writeEnvUrl = (file, url) => writeEnvKey(file, 'DATABASE_URL', url);
const userOf = (u) => { try { return decodeURIComponent(new URL(u).username); } catch { return ''; } };
// TEN-1: which login is the owner and which is the app, from what .env says now. Pure, so a re-run is predictable:
//   DATABASE_ADMIN_URL set → it is the owner; DATABASE_URL is left alone unless the app login gets a new password.
//   DATABASE_ADMIN_URL empty → the current DATABASE_URL (or --url) is the owner, and moves to DATABASE_ADMIN_URL.
export function planLogins({ arg = '', admin = '', url = '', appUser = APP_ROLE }) {
  const owner = arg || admin || (userOf(url) === appUser ? '' : url);
  const appUrl = userOf(url) === appUser ? url : '';
  return { owner, appUrl, moveOwner: !admin && !!owner };
}
export function withLogin(url, user, password) { const u = new URL(url); u.username = encodeURIComponent(user); u.password = encodeURIComponent(password); return u.toString(); }

// the real reason (Node's "connection refused" can come with an empty message)
export function connectError(e) {
  const m = (e && (e.message || e.code)) || '';
  if (m.trim()) return m;
  const inner = e && Array.isArray(e.errors) ? e.errors.map((x) => x && (x.message || x.code)).filter(Boolean) : [];
  return inner.length ? [...new Set(inner)].join('; ') : 'no answer from the database server (is PostgreSQL running on that host and port?)';
}
export function connectHint(why) {
  if (/password authentication failed|role .* does not exist/i.test(why)) return 'PostgreSQL is running, but this login is wrong. Create the login and database (docs/POSTGRES.md §1), or fix the user/password in --url, then run npm run db:setup again.';
  if (/database .* does not exist/i.test(why)) return 'PostgreSQL is running, but that database does not exist yet: create it (docs/POSTGRES.md §1), then run npm run db:setup again.';
  return 'Start PostgreSQL first:\n  - with Docker:   docker compose up -d db\n  - on Ubuntu/EC2: sudo bash scripts/setup-postgres.sh\n  - on Windows:    install PostgreSQL 16 (docs/POSTGRES.md), check: Get-Service postgresql*\nthen run npm run db:setup again (or pass --url for another database).';
}
async function main() {
  const fromArg = opt('url'), fromEnv = (process.env.DATABASE_URL || '').trim() || envFileValue('DATABASE_URL');
  const adminEnv = (process.env.DATABASE_ADMIN_URL || '').trim() || envFileValue('DATABASE_ADMIN_URL');
  const appUser = opt('app-user') || APP_ROLE;
  const plan = planLogins({ arg: fromArg, admin: adminEnv, url: fromEnv, appUser });
  if (!plan.owner && fromEnv) { console.error('DATABASE_URL is the app login (' + appUser + '), which may not change tables. Put the owner login in DATABASE_ADMIN_URL (or pass --url), then run again.'); process.exit(2); }
  const url = plan.owner || DEFAULT_URL;
  if (!process.env.DATABASE_SCHEMA && envFileValue('DATABASE_SCHEMA')) process.env.DATABASE_SCHEMA = envFileValue('DATABASE_SCHEMA');
  console.log('PostgreSQL: ' + mask(url) + (fromArg ? ' (from --url)' : fromEnv ? ' (from DATABASE_URL)' : ' (local default)'));
  let c;
  try { c = await connect(url, { retries: 1 }); await c.q('select 1'); }
  catch (e) {
    const why = connectError(e);
    console.error('\nCould not connect: ' + why);
    console.error(connectHint(why));
    process.exit(2);
  }
  const st0 = sqlStore(c.q, { driver: c.driver, close: c.close, tx: c.tx });
  await st0.init();
  const st = st0.bind({ scope: 'system' }); // TEN-1: read every row (Row-Level Security would show nothing without a scope)
  console.log('✓ Tables and views ready (aaas_users, aaas_logins, aaas_businesses, aaas_enquiries, aaas_leads, aaas_posts).');
  // first time: bring over what the app saved in data/kv.json
  const dataDir = process.env.AIDENTIFY_DATA_DIR ? path.resolve(process.env.AIDENTIFY_DATA_DIR) : path.join(ROOT, 'data');
  const kv = path.join(dataDir, 'kv.json'), hasUsers = !!(await st.get('as_users'));
  await assertSystemRead(st); // never conclude "no users yet" (and copy old data over live data) from a read RLS filtered
  if (fs.existsSync(kv) && !hasUsers && !args.includes('--no-copy')) {
    console.log('Copying data/kv.json into PostgreSQL…');
    const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'db-migrate.mjs'), 'from-file', '--file', kv], { env: { ...process.env, DATABASE_URL: url, DATABASE_ADMIN_URL: url }, stdio: 'inherit' });
    if (r.status !== 0) { console.error('Copy failed; nothing in data/kv.json was changed. Fix the message above and run again.'); await st.close(); process.exit(3); }
  } else if (hasUsers) console.log('✓ The database already has the app’s data (no copy needed).');
  // ---- TEN-1: the app's own login ----
  let appUrl = plan.appUrl, code = 0;
  const given = (process.env.AAAS_APP_PASSWORD || '').trim(); // from npm run db:fix -- --app-role
  const password = given || (appUrl ? '' : crypto.randomBytes(24).toString('base64url')); // a re-run keeps the current password
  try {
    const cur = (await c.q('select (rolsuper or rolbypassrls or rolcreaterole or rolcreatedb) as unsafe from pg_roles where rolname = $1', [appUser]))[0];
    // create it, make it safe, or give it a password; a safe login that already works is left as it is (no CREATEROLE needed)
    if (!cur || cur.unsafe || (!given && password)) for (const text of appRoleSql(appUser, given ? '' : password)) await c.q(text);
    if (password) appUrl = withLogin(url, appUser, password);
    await applyGrants(c.q, appUser, process.env.DATABASE_SCHEMA || '');
    console.log('✓ App login "' + appUser + '" ready: no superuser, no BYPASSRLS, data rights only (Row-Level Security applies).');
  } catch (e) {
    if (e.code !== '42501' && !/permission denied|must have|createrole/i.test(e.message)) throw e;
    console.error('\n✗ This login may not create the app login "' + appUser + '" (it needs CREATEROLE). Run once:\n    npm run db:fix -- --app-role\n  (it asks for the PostgreSQL admin password, creates "' + appUser + '", then runs this setup again).');
    appUrl = ''; code = 5;
  }
  if (appUrl) { // the app login must really be under Row-Level Security
    const a = await connect(appUrl, { retries: 1 });
    try { const p = await rlsProblems(a.q, process.env.DATABASE_SCHEMA || ''); if (p.length) { console.error('✗ ' + p.join(' ')); appUrl = ''; code = 6; } }
    finally { await a.close().catch(() => {}); }
  }
  if (!args.includes('--no-env')) {
    if (plan.moveOwner) { writeEnvKey(ENV_FILE, 'DATABASE_ADMIN_URL', url); console.log('✓ DATABASE_ADMIN_URL written to .env (the owner login: tables and migrations).'); }
    if (appUrl && appUrl !== fromEnv) { writeEnvKey(ENV_FILE, 'DATABASE_URL', appUrl); console.log('✓ DATABASE_URL written to .env (the app login "' + appUser + '") — npm start uses PostgreSQL with Row-Level Security.'); }
  }
  const n = async (sql) => { try { return Number((await c.tx(SYSTEM_PRE, sql))[0].n) || 0; } catch { return 0; } };
  const S = process.env.DATABASE_SCHEMA ? '"' + process.env.DATABASE_SCHEMA + '".' : '';
  console.log(`\nIn the database now: ${await n(`select count(*) n from ${S}aaas_users`)} users, ${await n(`select count(*) n from ${S}aaas_logins`)} sign-ins recorded, ${await n(`select count(*) n from ${S}aaas_businesses`)} businesses.`);
  console.log('See them: npm run users -- --since 2026-11-01   ·   SQL guide: docs/POSTGRES.md');
  await st.close();
  if (code) process.exit(code);
}
if (import.meta.url === 'file://' + process.argv[1] || process.argv[1]?.endsWith('db-setup.mjs')) main().catch((e) => { console.error(e.message); process.exit(1); });
