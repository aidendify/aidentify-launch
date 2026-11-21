// CRM P5: dashboard numbers equal SQL over the same tables; empty days are zero; the daily brief.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startCrm, crmDbUp, CRM_TEST_DB } from './crm-helpers.mjs';
const skip = (await crmDbUp()) ? false : 'no CRM test database';

test('dashboard and brief', { skip, timeout: 60000 }, async () => {
  const s = await startCrm();
  const { default: pg } = await import('pg'); const db = new pg.Client({ connectionString: CRM_TEST_DB }); await db.connect(); await db.query(`set search_path to ${s.schema}`);
  try {
    const A = await s.signup('p5@example.com');
    const empty = (await s.call('GET', '/dashboard?days=7', undefined, A)).d;
    assert.equal(empty.days.length, 7); assert.equal(empty.totals.businesses, 0); assert.deepEqual(empty.touches, []);
    const mk = async (n, cat) => (await s.call('POST', '/businesses', { name: 'Biz ' + n, category: cat, tags: ['warmup-exempt'], handles: [{ kind: 'instagram', value: '@biz' + n }, { kind: 'email', value: `b${n}@x.example` }] }, A)).d.id;
    const ids = []; for (let i = 0; i < 6; i++) ids.push(await mk(i, i < 4 ? 'Clinics / Dental' : 'Coaches'));
    const day = (d) => `2026-11-${String(d).padStart(2, '0')}T11:00:00+05:30`;
    // Nov 15: 3 IG first DMs; Nov 17: 2 emails; Nov 16 empty; replies on 1 IG and 1 email
    for (const i of [0, 1, 4]) await s.call('POST', '/activities', { business_id: ids[i], type: 'dm_first', channel: 'instagram', body: 'Quick question about enquiries?', at: day(15), now: day(15) }, A);
    for (const i of [2, 5]) await s.call('POST', '/activities', { business_id: ids[i], type: 'email_sent', channel: 'email', body: 'hello', at: day(17), now: day(17) }, A);
    await s.call('POST', '/activities', { business_id: ids[0], type: 'dm_reply', channel: 'instagram', body: 'yes', at: day(18) }, A);
    await s.call('POST', '/activities', { business_id: ids[2], type: 'email_reply', channel: 'email', body: 'ok', at: day(18) }, A);
    await s.call('POST', '/tasks', { title: 'due', due_at: day(18) }, A);
    const now = '2026-11-18T20:00:00+05:30';
    const d = (await s.call('GET', `/dashboard?days=5&now=${encodeURIComponent(now)}`, undefined, A)).d;
    assert.deepEqual(d.days, ['2026-11-14', '2026-11-15', '2026-11-16', '2026-11-17', '2026-11-18']);
    const ig = d.touches.find((t) => t.channel === 'instagram'), em = d.touches.find((t) => t.channel === 'email');
    assert.deepEqual(ig.values, [0, 3, 0, 0, 0]); assert.deepEqual(em.values, [0, 0, 0, 2, 0], 'empty days are 0');
    const sqlTouch = (await db.query("select count(*)::int n from activity where direction = 'out' and at >= '2026-11-14T00:00:00+05:30' and at < '2026-11-19T00:00:00+05:30'")).rows[0].n;
    assert.equal(d.touches.reduce((a, t) => a + t.values.reduce((x, y) => x + y, 0), 0), sqlTouch);
    const rc = Object.fromEntries(d.reply_by_channel.map((r) => [r.channel, r]));
    assert.deepEqual([rc.instagram.contacted, rc.instagram.replied, rc.instagram.reply_rate], [3, 1, 33.3]);
    assert.deepEqual([rc.email.contacted, rc.email.replied, rc.email.reply_rate], [2, 1, 50]);
    const cat = Object.fromEntries(d.reply_by_category.map((r) => [r.category, r]));
    assert.deepEqual([cat.Clinics.businesses, cat.Clinics.contacted, cat.Clinics.replied], [4, 3, 2]);
    assert.deepEqual([cat.Coaches.businesses, cat.Coaches.contacted, cat.Coaches.replied], [2, 2, 0]);
    const funnel = Object.fromEntries(d.funnel.map((f) => [f.name, f.n]));
    const sqlF = Object.fromEntries((await db.query('select s.name, count(o.id)::int n from stage s left join opportunity o on o.stage_id = s.id group by 1')).rows.map((r) => [r.name, r.n]));
    assert.deepEqual(funnel, sqlF); assert.equal(funnel.Replied, 2); assert.equal(funnel.Contacted, 3); assert.equal(funnel.New, 1);
    assert.deepEqual([d.totals.businesses, d.totals.contacted, d.totals.replied], [6, 5, 2]);
    assert.equal(d.tasks.due_today, 1);
    const br = (await s.call('GET', `/brief?now=${encodeURIComponent(now)}`, undefined, A)).d;
    assert.equal(br.date, '2026-11-18'); assert.equal(br.replies_24h.length, 2); assert.equal(br.tasks_due.length, 1); assert.equal(br.totals.replied, 2);
    assert.equal(br.touched_today, 0);
    assert.equal((await s.call('GET', '/dashboard?days=0', undefined, A)).status, 400);
  } finally { await db.end(); await s.stop(); }
});
