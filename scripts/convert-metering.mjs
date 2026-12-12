// One-time conversion of the STAGING store to credit metering (Step 0 default 3).
// Usage: DATABASE_URL=<staging launch schema url> PG_SCHEMA=launch node scripts/convert-metering.mjs [--apply] [--carry]
// Default is a dry run that prints what would happen. Never point this at production.
import { store } from '../lib/backend.js';
import { systemStore } from '../lib/tenancy.js';
import { convertAll } from '../lib/meter-api.js';
const apply = process.argv.includes('--apply'), carry = process.argv.includes('--carry');
if (/aidentify\.site|prod/i.test(String(process.env.APP_URL || ''))) { console.error('Refusing: APP_URL looks like production.'); process.exit(2); }
const st = systemStore(await store(), 'metering conversion');
const r = await convertAll(st, { dryRun: !apply, carry, by: 'convert-script' });
console.log(JSON.stringify({ dryRun: r.dryRun, count: r.count, rows: r.rows.map((x) => ({ ...x, email: x.email.replace(/^(.).*(@.*)$/, '$1***$2') })) }, null, 1));
