#!/usr/bin/env node
// Fix "password authentication failed for user …" in one step (v2.15.12):   npm run db:fix
//   1. reads DATABASE_URL from .env (or the environment) and tries to log in with it
//   2. if that login fails, asks ONCE for the PostgreSQL admin password (user "postgres", the password you chose when
//      you installed PostgreSQL), then creates the login and database named in DATABASE_URL, or resets the login's
//      password to the one in DATABASE_URL. Nothing in .env is changed and no password is printed.
//   3. runs the normal table setup (npm run db:setup)
// Options:  --admin-user postgres   --admin-password <pw>  (or env PGADMIN_PASSWORD; otherwise it asks)
//           --app-role   (TEN-1) also create the app's own login aaas_app with the admin login, for when the owner login
//                        may not create logins; the setup then grants it and points DATABASE_URL at it.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import { connect, dbLoginProblem, appRoleSql, APP_ROLE } from '../lib/db.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ENV_FILE = process.env.AIDENTIFY_ENV_FILE || path.join(ROOT, '.env');
const args = process.argv.slice(2);
const opt = (n) => { const i = args.indexOf('--' + n); return i >= 0 && args[i + 1] ? args[i + 1] : ''; };
const mask = (u) => String(u).replace(/(\/\/[^:/@]+:)[^@]*@/, '$1****@');

function envFileValue(key) {
  if (!fs.existsSync(ENV_FILE)) return '';
  for (const line of fs.readFileSync(ENV_FILE, 'utf8').split(/\r?\n/)) {
    const i = line.indexOf('=');
    if (i < 0 || line.slice(0, i).trim() !== key) continue;
    let v = line.slice(i + 1).trim();
    for (let j = 0; j < v.length; j++) if (v[j] === '#' && (j === 0 || /\s/.test(v[j - 1]))) { v = v.slice(0, j).trim(); break; } // inline # comment, as server.js reads it
    if (v.length >= 2 && (v[0] === '"' || v[0] === "'") && v.at(-1) === v[0]) v = v.slice(1, -1);
    return v;
  }
  return '';
}
// typed characters are shown as * (works in Windows PowerShell/cmd and macOS/Linux terminals)
function askHidden(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (s) => { if (s.includes(question)) rl.output.write(s); else if (s === '\r\n' || s === '\n' || s === '\r') rl.output.write('\n'); else rl.output.write('*'.repeat(s.length)); };
    rl.question(question, (a) => { rl.close(); resolve(a); });
  });
}
const qIdent = (s) => '"' + String(s).replace(/"/g, '""') + '"';
const qLit = (s) => "'" + String(s).replace(/'/g, "''") + "'";

async function tryLogin(url) {
  let c;
  try { c = await connect(url, { retries: 0 }); await c.q('select 1'); await c.close(); return ''; }
  catch (e) { try { await c?.close(); } catch { /* ignore */ } return dbLoginProblem(e) || String(e.message || e); }
}

async function main() {
  const url = (process.env.DATABASE_URL || '').trim() || envFileValue('DATABASE_URL');
  if (!url) {
    console.log('DATABASE_URL is empty in .env, so the app uses its local file (data/kv.json). Nothing to fix.');
    console.log('To use PostgreSQL, put e.g. DATABASE_URL=postgres://aidentify:CHOOSE-A-PASSWORD@127.0.0.1:5432/aidentify in .env and run npm run db:fix again.');
    return;
  }
  let u; try { u = new URL(url); } catch { console.error('DATABASE_URL in .env is not a valid address: ' + mask(url)); process.exit(2); }
  const user = decodeURIComponent(u.username), pass = decodeURIComponent(u.password), dbName = decodeURIComponent(u.pathname.replace(/^\//, '')) || user;
  console.log('Checking ' + mask(url) + ' …');
  const first = await tryLogin(url);
  const appRole = args.includes('--app-role');
  if (!first && !appRole) { console.log('✓ The app can log in to PostgreSQL. Running table setup…'); return setup(); }
  if (first) console.log('✗ ' + first);
  if (/not running|wrong place/.test(first)) {
    console.error('\nStart PostgreSQL first:\n  Windows: press Win+R, type services.msc, find "postgresql-x64-…", click Start.\n  Mac:     brew services start postgresql@16\n  Linux:   sudo service postgresql start\nThen run npm run db:fix again.');
    process.exit(2);
  }
  if (!user || !pass) { console.error('DATABASE_URL must contain a user and a password, e.g. postgres://aidentify:PASSWORD@127.0.0.1:5432/aidentify'); process.exit(2); }

  const adminUser = opt('admin-user') || 'postgres';
  let adminPw = opt('admin-password') || process.env.PGADMIN_PASSWORD || '';
  if (!adminPw) {
    console.log(`\nTo repair it I need the PostgreSQL admin password once (user "${adminUser}": the password you chose when you installed PostgreSQL).`);
    adminPw = await askHidden('PostgreSQL admin password: ');
  }
  const admin = new URL(url); admin.username = encodeURIComponent(adminUser); admin.password = encodeURIComponent(adminPw); admin.pathname = '/postgres';
  let c;
  try { c = await connect(admin.toString(), { retries: 0 }); await c.q('select 1'); }
  catch (e) {
    console.error('\n✗ Could not log in as "' + adminUser + '": ' + (dbLoginProblem(e) ? 'wrong admin password.' : e.message));
    console.error('Run npm run db:fix again with the admin password you set when installing PostgreSQL.');
    process.exit(3);
  }
  let appEnv = {};
  if (appRole) { // TEN-1: the app login, created by the admin; its password goes to the setup, which writes it into .env
    const pw = crypto.randomBytes(24).toString('base64url');
    for (const text of appRoleSql(opt('app-user') || APP_ROLE, pw)) await c.q(text);
    console.log('✓ App login "' + (opt('app-user') || APP_ROLE) + '" created (no superuser, no BYPASSRLS).');
    appEnv = { AAAS_APP_PASSWORD: pw };
    if (!first) { await c.close(); return setup(appEnv); }
  }
  const role = await c.q('select 1 from pg_roles where rolname = $1', [user]);
  if (role.length) { await c.q(`alter role ${qIdent(user)} with login password ${qLit(pass)}`); console.log(`✓ Login "${user}" now uses the password from .env.`); }
  else { await c.q(`create role ${qIdent(user)} with login password ${qLit(pass)}`); console.log(`✓ Login "${user}" created with the password from .env.`); }
  const db = await c.q('select 1 from pg_database where datname = $1', [dbName]);
  if (!db.length) { await c.q(`create database ${qIdent(dbName)} owner ${qIdent(user)}`); console.log(`✓ Database "${dbName}" created.`); }
  else { await c.q(`grant all privileges on database ${qIdent(dbName)} to ${qIdent(user)}`); }
  await c.close();
  // PostgreSQL 15+: the public schema needs an explicit grant for a non-owner
  try { const d = new URL(admin.toString()); d.pathname = '/' + encodeURIComponent(dbName); const c2 = await connect(d.toString(), { retries: 0 }); await c2.q(`grant all on schema public to ${qIdent(user)}`); await c2.close(); } catch { /* owner already has it */ }
  const again = await tryLogin(url);
  if (again) { console.error('✗ Still cannot log in: ' + again); process.exit(4); }
  console.log('✓ The app can log in to PostgreSQL now. Running table setup…');
  return setup(appEnv);
}
function setup(extra = {}) {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'db-setup.mjs')], { stdio: 'inherit', env: { ...process.env, ...extra } });
  if (r.status === 0) console.log('\nDone. Restart the app: close the npm start window (Ctrl+C) and run npm start again.');
  process.exit(r.status || 0);
}
main().catch((e) => { console.error(e.message); process.exit(1); });
