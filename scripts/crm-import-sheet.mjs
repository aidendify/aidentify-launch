#!/usr/bin/env node
// Import the Leads Sheet snapshot into the local CRM.
//   node scripts/crm-import-sheet.mjs --snapshot /workspace/crm-import/sheet-snapshot.json --owner you@example.com [--apply] [--report out.json]
// Without --apply it is a dry run (one transaction, rolled back). Needs CRM_DATABASE_URL (and CRM_DB_SCHEMA if not "crm").
import fs from 'node:fs';
const arg = (k, d = '') => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
if (!process.env.CRM_DATABASE_URL) { console.error('Set CRM_DATABASE_URL.'); process.exit(1); }
const { importSheet } = await import('../lib/crm/import-sheet.js');
const { closePool } = await import('../lib/crm/db.js');
const snapshot = JSON.parse(fs.readFileSync(arg('snapshot'), 'utf8'));
const rep = await importSheet({ snapshot, ownerEmail: arg('owner'), dryRun: !process.argv.includes('--apply') });
if (arg('report')) fs.writeFileSync(arg('report'), JSON.stringify(rep, null, 2), { mode: 0o600 });
console.log(JSON.stringify({ dry_run: rep.dry_run, tabs: rep.tabs, merges: rep.merges.length, handle_conflicts: rep.handle_conflicts.length, unparsed: rep.unparsed.length, unknown_status: rep.unknown_status.length, unexplained: rep.unexplained.length, totals_after: rep.totals_after, stages: rep.stages }, null, 2));
await closePool();
