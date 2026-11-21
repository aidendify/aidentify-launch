// CRM P2: pipeline board, stage moves with timeline lines, stage editing, smart lists that match SQL.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startCrm, crmDbUp, CRM_TEST_DB } from './crm-helpers.mjs';
const skip = (await crmDbUp()) ? false : 'no CRM test database';

test('board, drag to a stage, reload, stage edits, smart lists', { skip, timeout: 60000 }, async () => {
  const s = await startCrm();
  const { default: pg } = await import('pg'); const db = new pg.Client({ connectionString: CRM_TEST_DB }); await db.connect(); await db.query(`set search_path to ${s.schema}`);
  try {
    const A = await s.signup('p2@example.com');
    const ids = [];
    for (const [name, cat, city, pr] of [['Hyd Dental', 'Clinics / Dental', 'Hyderabad', 'High'], ['Blr Skin', 'Clinics / Skin', 'Bengaluru', 'Medium'], ['Hyd Coach', 'Coaches', 'Hyderabad', 'Low'], ['Hyd Skin', 'Clinics / Skin', 'Hyderabad (Madhapur)', 'High']])
      ids.push((await s.call('POST', '/businesses', { name, category: cat, city, priority: pr, handles: [{ kind: 'instagram', value: '@' + name.replace(/\s/g, '').toLowerCase() }] }, A)).d.id);
    let board = (await s.call('GET', '/board', undefined, A)).d;
    assert.equal(board.stages.length, 10); assert.equal(board.stages[0].cards.length, 4);
    const replied = board.stages.find((x) => x.name === 'Replied');
    const card = board.stages[0].cards.find((c) => c.id === ids[0]);
    const mv = await s.call('PATCH', '/opportunities/' + card.opportunity_id, { stage_id: replied.id }, A);
    assert.equal(mv.status, 200); assert.equal(mv.d.stage, 'Replied');
    board = (await s.call('GET', '/board', undefined, A)).d;
    assert.ok(board.stages.find((x) => x.name === 'Replied').cards.some((c) => c.id === ids[0]), 'reload shows the move');
    const tl = (await s.call('GET', `/businesses/${ids[0]}/timeline`, undefined, A)).d.activities;
    assert.ok(tl.some((a) => a.type === 'stage_change' && a.body === 'New → Replied'));
    // moving backwards is allowed from the board (force)
    const newStage = board.stages[0];
    assert.equal((await s.call('PATCH', '/opportunities/' + card.opportunity_id, { stage_id: newStage.id }, A)).d.stage, 'New');
    // board filter
    assert.equal((await s.call('GET', '/board?city=bengaluru', undefined, A)).d.stages[0].cards.length, 1);
    // stage editing: rename, add, and refuse removing a stage in use
    const pl = (await s.call('GET', '/pipelines', undefined, A)).d[0];
    const edited = pl.stages.map((x) => ({ id: x.id, name: x.name === 'Trial' ? 'Pilot' : x.name, kind: x.kind }));
    edited.splice(6, 0, { name: 'Proposal sent' });
    const put = await s.call('PUT', `/pipelines/${pl.id}/stages`, { stages: edited }, A);
    assert.equal(put.status, 200); assert.ok(put.d.some((x) => x.name === 'Pilot')); assert.equal(put.d[6].name, 'Proposal sent');
    const noNew = edited.filter((x) => x.name !== 'New');
    assert.equal((await s.call('PUT', `/pipelines/${pl.id}/stages`, { stages: noNew }, A)).status, 409, 'New still has businesses');
    assert.equal((await s.call('PUT', `/pipelines/${pl.id}/stages`, { stages: [{ name: 'A' }, { name: 'a' }] }, A)).status, 400);
    // smart lists: saved filters equal SQL
    const sl = await s.call('POST', '/smart-lists', { name: 'Hyd clinics', filters: { category: 'clinic', city: 'hyderabad' } }, A); assert.equal(sl.status, 200);
    assert.equal((await s.call('POST', '/smart-lists', { name: 'bad', filters: { evil: 1 } }, A)).status, 400);
    const items = (await s.call('GET', `/smart-lists/${sl.d.id}/items`, undefined, A)).d;
    const sql = (await db.query("select count(*)::int n from business where category ilike '%clinic%' and (city ilike '%hyderabad%' or area ilike '%hyderabad%')")).rows[0].n;
    assert.equal(items.total, sql); assert.equal(items.total, 2); assert.equal(items.items[0].priority, 'High', 'smart list sorts by priority');
    let lists = (await s.call('GET', '/smart-lists', undefined, A)).d; assert.equal(lists.find((l) => l.id === sl.d.id).count, 2);
    await s.call('PATCH', '/businesses/' + ids[3], { city: 'Pune' }, A);
    lists = (await s.call('GET', '/smart-lists', undefined, A)).d; assert.equal(lists.find((l) => l.id === sl.d.id).count, 1, 'count follows record changes');
    assert.equal(lists.length, 4, 'three seeded lists plus ours');
  } finally { await db.end(); await s.stop(); }
});
