// CRM P1: businesses, handles, dedupe, merge, tags, custom fields, CSV export, Sheet import (dry run + idempotent apply).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { startCrm, crmDbUp, CRM_TEST_DB, dropSchema } from './crm-helpers.mjs';
import { normHandle, normPhone } from '../lib/crm/util.js';
import { parseWhen, parseDmStatus, parseSentLog, splitCity } from '../lib/crm/import-sheet.js';
const skip = (await crmDbUp()) ? false : 'no CRM test database';

test('handle normalisation', () => {
  assert.equal(normPhone('+91 86866 76781'), '918686676781');
  assert.equal(normPhone('8686676781'), '918686676781');
  assert.equal(normHandle('instagram', 'https://www.instagram.com/PlatinaDental/'), 'platinadental');
  assert.equal(normHandle('instagram', '@platinadental'), 'platinadental');
  assert.equal(normHandle('instagram', 'https://facebook.com/x'), '', 'wrong host rejected');
  assert.equal(normHandle('facebook', 'https://www.facebook.com/p/Gnathos-Dental-Clinic-100083936883629/'), 'gnathos-dental-clinic-100083936883629');
  assert.equal(normHandle('facebook', 'https://www.facebook.com/people/Amaya-Clinics/61552106986600/'), 'amaya-clinics/61552106986600');
  assert.equal(normHandle('linkedin', 'https://www.linkedin.com/company/foo/about/'), 'company/foo');
  assert.equal(normHandle('website', 'https://www.Example.in/contact'), 'example.in');
  assert.equal(normHandle('email', 'Not An Email'), '');
});
test('sheet parsers', () => {
  assert.equal(parseWhen('2026-11-13 10:28 IST'), '2026-11-13T10:28:00+05:30');
  assert.equal(parseWhen('Sent FB 20 Nov 1:44 PM'), '2026-11-20T13:44:00+05:30');
  assert.deepEqual(parseDmStatus('Sent IG 15 Nov 2026; Sent FB 18 Nov 2026').map((x) => x.channel), ['instagram', 'facebook']);
  assert.deepEqual(parseDmStatus('IG sent 15 Nov; X inbox closed').map((x) => x.channel), ['instagram']);
  assert.deepEqual(parseDmStatus('Pending'), []);
  assert.deepEqual(parseSentLog('2026-11-10 Email; day-3 follow-up 2026-11-13 10:28 IST; Last note 2026-11-17 (same thread)').map((x) => x.type), ['email_sent', 'email_followup', 'email_followup']);
  assert.deepEqual(splitCity('Hyderabad (KPHB & Kondapur)'), { city: 'Hyderabad', area: 'KPHB & Kondapur' });
});

test('create, edit, dedupe, upsert, merge, tags, fields, export', { skip, timeout: 60000 }, async () => {
  const s = await startCrm();
  try {
    const A = await s.signup('p1@example.com');
    const a = await s.call('POST', '/businesses', { name: 'Smile Dental', category: 'Clinics / Dental', city: 'Hyderabad', priority: 'High', website: 'https://smiledental.example', handles: [{ kind: 'whatsapp', value: '+91 90000 11111' }, { kind: 'email', value: 'Hello@SmileDental.example' }, { kind: 'instagram', value: 'https://instagram.com/smiledental' }], tags: ['clinic'] }, A);
    assert.equal(a.status, 200); assert.equal(a.d.created, true);
    // dedupe: phone digits (phone vs whatsapp), email case, domain, handle, name+city
    for (const [body, by] of [[{ name: 'Other', handles: [{ kind: 'phone', value: '9000011111' }] }, 'phone'], [{ name: 'Other', handles: [{ kind: 'email', value: 'hello@smiledental.example' }] }, 'email'], [{ name: 'Other', website: 'www.smiledental.example/about' }, 'website'], [{ name: 'Other', handles: [{ kind: 'instagram', value: '@SmileDental' }] }, 'instagram'], [{ name: 'smile dental', city: 'Hyderabad' }, 'name']]) {
      const r = await s.call('POST', '/businesses', body, A); assert.equal(r.status, 409, by); assert.equal(r.d.id, a.d.id); assert.equal(r.d.matched_by, by === 'phone' ? 'phone' : by);
    }
    const up = await s.call('POST', '/businesses', { name: 'Smile Dental Kondapur', upsert: true, area: 'Kondapur', handles: [{ kind: 'phone', value: '9000011111' }, { kind: 'facebook', value: 'https://facebook.com/smiledental' }] }, A);
    assert.equal(up.d.id, a.d.id); assert.equal(up.d.created, false);
    let b = (await s.call('GET', '/businesses/' + a.d.id, undefined, A)).d;
    assert.equal(b.area, 'Kondapur', 'upsert fills empty fields'); assert.equal(b.name, 'Smile Dental', 'upsert keeps existing values');
    assert.ok(b.handles.some((h) => h.kind === 'facebook')); assert.equal(b.opportunity.stage, 'New');
    // edit
    const p = await s.call('PATCH', '/businesses/' + a.d.id, { priority: 'Low', notes: 'Call after 6', tags: ['clinic', 'hyderabad'] }, A);
    assert.equal(p.d.priority, 'Low'); assert.deepEqual(p.d.tags, ['clinic', 'hyderabad']);
    assert.equal((await s.call('PATCH', '/businesses/' + a.d.id, { priority: 'Urgent' }, A)).status, 400);
    // custom field: add, set, filter, export
    assert.equal((await s.call('POST', '/fields', { key: 'chairs', label: 'Dental chairs', type: 'number' }, A)).status, 200);
    assert.equal((await s.call('PATCH', '/businesses/' + a.d.id, { fields: { chairs: 'many' } }, A)).status, 400);
    assert.equal((await s.call('PATCH', '/businesses/' + a.d.id, { fields: { nope: 1 } }, A)).status, 400);
    assert.equal((await s.call('PATCH', '/businesses/' + a.d.id, { fields: { chairs: 6 } }, A)).d.fields.chairs, 6);
    assert.equal((await s.call('GET', '/businesses?field=chairs:6', undefined, A)).d.total, 1);
    assert.equal((await s.call('GET', '/businesses?field=chairs:7', undefined, A)).d.total, 0);
    const csv = await s.call('GET', '/export.csv', undefined, A, true);
    assert.equal(csv.status, 200); assert.match(csv.headers.get('content-type'), /text\/csv/);
    assert.match(csv.text.split('\n')[0], /field:chairs/); assert.match(csv.text, /Smile Dental/); assert.match(csv.text, /,6\s*$/m);
    // merge a duplicate made by hand
    const c = await s.call('POST', '/businesses', { name: 'Smile Dental (old row)', city: 'Hyd', handles: [{ kind: 'linkedin', value: 'https://linkedin.com/company/smiledental' }], tags: ['old'] }, A);
    await s.call('POST', '/activities', { business_id: c.d.id, type: 'note', body: 'old note' }, A);
    const m = await s.call('POST', '/businesses/' + a.d.id + '/merge', { from_id: c.d.id }, A);
    assert.equal(m.status, 200); assert.ok(m.d.handles.some((h) => h.kind === 'linkedin')); assert.ok(m.d.tags.includes('old'));
    assert.equal((await s.call('GET', '/businesses/' + c.d.id, undefined, A)).status, 404);
    const tl = (await s.call('GET', '/businesses/' + a.d.id + '/timeline', undefined, A)).d.activities;
    assert.ok(tl.some((x) => x.body === 'old note')); assert.ok(tl.some((x) => x.type === 'merge'));
    // search + filters
    assert.equal((await s.call('GET', '/businesses?q=smiledental.example', undefined, A)).d.total, 1, 'search covers handles');
    assert.equal((await s.call('GET', '/businesses?tag=hyderabad&category=dental&city=hyd', undefined, A)).d.total, 1);
  } finally { await s.stop(); }
});

const SNAP = {
  Leads: [
    ['Date added', 'Business Name', 'Category', 'City / Area', 'Contact signals', 'Pain signal', 'Personalised opener (draft)', 'Priority', 'Status', 'Notes', 'Next action', 'Phone (WhatsApp)', 'WhatsApp message', 'WhatsApp link (click to send)', 'Email', 'Email subject', 'Email body', 'Email link (click to send)', 'Sent date', 'Reply', 'Instagram URL', 'Facebook URL', 'LinkedIn URL', 'DM text', 'DM status'],
    ['2026-11-10', 'Alpha Dental', 'Clinics / Dental', 'Hyderabad (Kondapur)', 'Website: alpha.example', 'pain', 'opener', 'High', 'Closed, no reply', 'n', 'x', '919000000001', 'wa', '', 'a@alpha.example', 'Sub', 'Body', '', '2026-11-10 Email; day-3 follow-up 2026-11-13 10:28 IST; Last note 2026-11-17', '', 'https://instagram.com/alphadental', '', '', 'dm', 'Sent IG 21 Nov 2026'],
    ['2026-11-11', 'Beta Skin', 'Clinics / Skin', 'Bengaluru', '', '', '', 'Medium', 'Bounced', '', '', '919000000002', '', '', 'b@beta.example', '', '', '', '2026-11-11 Email', 'Email bounced 2026-11-11 (address not found).', '', 'https://facebook.com/p/Beta-Skin-123/', '', '', 'Pending'],
    ['2026-11-12', 'Gamma Coach', 'Coaches / tutors', 'Hyderabad', '', '', '', 'Low', 'New', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', ''],
  ],
  "Todays Focus": [['Date added', 'Business Name'], ['2026-11-10', 'Alpha Dental']],
  'DM targets': [['Date added', 'Clinic', 'Niche', 'Area', 'Source', 'Website', 'Instagram URL', 'Facebook URL', 'X handle', 'Instagram DM', 'Facebook DM', 'X DM (no link)', 'DM status', 'Notes'],
    ['2026-11-15', 'Alpha Dental', 'Dental', 'Hyderabad', 'Leads', '', 'https://instagram.com/alphadental', 'https://facebook.com/alphadentalhyd', 'alphadental', 'hi', 'hi', '', 'IG sent 15 Nov; FB sent 18 Nov', ''],
    ['2026-11-16', 'Delta Hair', 'Hair', 'Bengaluru (HSR)', 'search', 'delta.example', 'https://instagram.com/deltahair', '', '', 'hi', '', '', 'Ready — not sent', '']],
  'Social leads': [['Date', 'Platform', 'Handle/Profile URL', 'Post/Trigger word', 'Comment text', 'Status', 'Next action', 'Notes'], ['2026-11-20', 'Instagram', 'https://instagram.com/epsilonclinic', 'DEMO', 'DEMO please', 'new', '', '']],
};
test('sheet import: dry run writes nothing, apply matches the dry run, re-run adds nothing', { skip, timeout: 60000 }, async () => {
  const schema = 't_imp_' + crypto.randomBytes(4).toString('hex');
  process.env.CRM_DATABASE_URL = CRM_TEST_DB; process.env.CRM_DB_SCHEMA = schema;
  const { importSheet } = await import('../lib/crm/import-sheet.js');
  const { q, closePool } = await import('../lib/crm/db.js');
  try {
    const dry = await importSheet({ snapshot: SNAP, ownerEmail: 'imp@example.com', dryRun: true });
    assert.equal((await q('select count(*)::int n from business'))[0].n, 0, 'dry run rolled back');
    assert.deepEqual(dry.tabs.Leads, { rows: 3, created: 3, matched_existing: 0, activities: 9, handles_conflict: 0 });
    assert.equal(dry.tabs['DM targets'].matched, 1); assert.equal(dry.tabs['DM targets'].created, 1);
    assert.equal(dry.tabs['Social leads'].imported, 1); assert.equal(dry.unexplained.length, 0);
    const real = await importSheet({ snapshot: SNAP, ownerEmail: 'imp@example.com', dryRun: false });
    assert.deepEqual(real.totals_after, dry.totals_after, 'apply = dry run');
    assert.deepEqual(real.stages, dry.stages);
    const st = Object.fromEntries(real.stages.map((x) => [x.name, x.n]));
    assert.equal(st['Closed no reply'], 1); assert.equal(st.Contacted, 1); assert.equal(st.Researched, 1); assert.equal(st.New, 2, 'Delta (DM target, not sent) and the social lead');
    const alpha = (await q("select id from business where name = 'Alpha Dental'"))[0].id;
    const h = await q('select kind, norm, validity from handle where business_id = $1 order by kind', [alpha]);
    assert.deepEqual(h.map((x) => x.kind), ['email', 'facebook', 'instagram', 'website', 'whatsapp', 'x'], 'DM targets added FB and X to the Leads record');
    const dms = await q("select channel from activity where business_id = $1 and type = 'dm_first' order by channel", [alpha]);
    assert.deepEqual(dms.map((x) => x.channel), ['facebook', 'instagram'], 'IG from Leads, FB from DM targets, no duplicate IG');
    assert.equal((await q("select validity from handle where kind = 'email' and norm = 'b@beta.example'"))[0].validity, 'bounced');
    assert.equal((await q("select count(*)::int n from business_tag bt join tag g on g.id = bt.tag_id where g.name = 'warmup-exempt'"))[0].n, 2, 'Pending + Ready backlog exempt');
    assert.equal((await q("select count(*)::int n from smart_list where name like 'Today%'"))[0].n, 1);
    const again = await importSheet({ snapshot: SNAP, ownerEmail: 'imp@example.com', dryRun: false });
    assert.deepEqual(again.totals_after, real.totals_after, 're-run creates nothing new');
    assert.equal(again.tabs.Leads.created, 0); assert.equal(again.tabs.Leads.matched_existing, 3);
  } finally { await closePool(); await dropSchema(schema); delete process.env.CRM_DATABASE_URL; delete process.env.CRM_DB_SCHEMA; }
});

test('phone numbers from spreadsheet number cells', async () => {
  const { normPhone, cleanPhoneText } = await import('../lib/crm/util.js');
  assert.equal(normPhone('917799888879.0'), '917799888879');
  assert.equal(cleanPhoneText('917799888879.0'), '917799888879');
  assert.equal(normPhone('9848022222'), '919848022222');
  assert.equal(cleanPhoneText('12.50'), '12.50', 'only number-cell artifacts are touched');
});
