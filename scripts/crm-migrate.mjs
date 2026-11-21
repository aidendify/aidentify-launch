#!/usr/bin/env node
// Run CRM migrations (idempotent). Needs CRM_DATABASE_URL; schema from CRM_DB_SCHEMA (default "crm").
if (!process.env.CRM_DATABASE_URL) { console.error('Set CRM_DATABASE_URL.'); process.exit(1); }
const { default: pg } = await import('pg');
const { migrate, schemaName } = await import('../lib/crm/db.js');
const p = new pg.Pool({ connectionString: process.env.CRM_DATABASE_URL });
const ran = await migrate(p);
console.log(ran.length ? `Applied to schema ${schemaName()}: ${ran.join(', ')}` : `Schema ${schemaName()} is up to date.`);
await p.end();
