// CRM P4: inbound DMs land unread in the inbox, reply drafts go to approvals, CLINIC / DEMO / RECALL triggers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startCrm, crmDbUp } from './crm-helpers.mjs';
const skip = (await crmDbUp()) ? false : 'no CRM test database';

test('inbox and social triggers', { skip, timeout: 60000 }, async () => {
  const s = await startCrm();
  try {
    const A = await s.signup('p4@example.com');
    const b = (await s.call('POST', '/businesses', { name: 'Smile Dental', handles: [{ kind: 'instagram', value: 'https://instagram.com/smile.dental/' }] }, A)).d.id;
    const seq = (await s.call('GET', '/sequences', undefined, A)).d.find((x) => x.channel === 'instagram');
    await s.call('POST', '/enrollments', { sequence_id: seq.id, business_id: b }, A);
    assert.equal((await s.call('POST', '/messages', { channel: 'instagram', handle: '@nobody.here', body: 'hi', external_id: 'm0' }, A)).status, 404);
    const r = await s.call('POST', '/messages', { channel: 'instagram', handle: '@Smile.Dental', body: 'Hi, yes we miss calls at night', external_id: 'ig-m1', account: 'ai.aidentify' }, A);
    assert.equal(r.status, 200); assert.equal(r.d.business_id, b); assert.equal(r.d.stage, 'Replied');
    assert.equal((await s.call('POST', '/messages', { channel: 'instagram', handle: '@smile.dental', body: 'dup', external_id: 'ig-m1' }, A)).d.duplicate, true);
    let inbox = (await s.call('GET', '/inbox?unread=1', undefined, A)).d;
    assert.equal(inbox.length, 1); assert.equal(inbox[0].business, 'Smile Dental'); assert.equal(inbox[0].last.direction, 'in');
    assert.equal((await s.call('GET', '/enrollments', undefined, A)).d[0].status, 'stopped', 'a reply stops the sequence');
    const th = (await s.call('GET', '/threads/' + inbox[0].id, undefined, A)).d; assert.equal(th.messages.length, 1);
    await s.call('POST', `/threads/${inbox[0].id}/read`, {}, A);
    assert.equal((await s.call('GET', '/inbox?unread=1', undefined, A)).d.length, 0);
    assert.equal((await s.call('GET', '/inbox', undefined, A)).d.length, 1);
    // after a reply, a link is allowed in the reply draft
    const rd = await s.call('POST', `/threads/${inbox[0].id}/reply-draft`, { body: 'Thanks! Here is a short demo: https://aidentify.example/demo' }, A);
    assert.equal(rd.status, 200); assert.equal(rd.d.kind, 'reply'); assert.equal(rd.d.status, 'pending'); assert.deepEqual(rd.d.lint, []);
    assert.ok((await s.call('GET', '/drafts?status=pending', undefined, A)).d.some((d) => d.id === rd.d.id), 'reply draft waits in approvals');
    // a second message re-opens the conversation as unread
    await s.call('POST', '/messages', { channel: 'instagram', handle: '@smile.dental', body: 'Also, price?', external_id: 'ig-m2' }, A);
    inbox = (await s.call('GET', '/inbox?unread=1', undefined, A)).d; assert.equal(inbox.length, 1);
    // WhatsApp inbound matches on the number
    const w = (await s.call('POST', '/businesses', { name: 'WA Clinic', handles: [{ kind: 'whatsapp', value: '98480 11111' }] }, A)).d.id;
    assert.equal((await s.call('POST', '/messages', { channel: 'whatsapp', handle: '+919848011111', body: 'ok', external_id: 'wa1' }, A)).d.business_id, w);
    // trigger words: new business, opportunity in Replied, task due in 2 hours, idempotent
    const t1 = await s.call('POST', '/trigger-events', { platform: 'instagram', handle: '@new.clinic.hyd', comment_text: 'clinic please', external_id: 'c1', city: 'Hyderabad' }, A);
    assert.equal(t1.status, 200); assert.equal(t1.d.trigger_word, 'CLINIC'); assert.equal(t1.d.created_business, true); assert.equal(t1.d.stage, 'Replied');
    const nb = (await s.call('GET', '/businesses/' + t1.d.business_id, undefined, A)).d;
    assert.equal(nb.source, 'Social: instagram'); assert.ok(nb.tags.includes('social-lead')); assert.equal(nb.opportunity.stage, 'Replied');
    const tasks = (await s.call('GET', '/tasks', undefined, A)).d.filter((x) => x.business_id === t1.d.business_id); assert.equal(tasks.length, 1); assert.match(tasks[0].title, /CLINIC/);
    assert.equal((await s.call('POST', '/trigger-events', { platform: 'instagram', handle: '@new.clinic.hyd', comment_text: 'CLINIC', external_id: 'c1' }, A)).d.duplicate, true);
    const t2 = await s.call('POST', '/trigger-events', { platform: 'instagram', profile_url: 'https://www.instagram.com/smile.dental', trigger_word: 'demo', external_id: 'c2' }, A);
    assert.equal(t2.d.business_id, b, 'existing business matched by handle'); assert.equal(t2.d.created_business, false);
    assert.equal((await s.call('POST', '/trigger-events', { platform: 'instagram', handle: '@x', comment_text: 'nice post', external_id: 'c3' }, A)).status, 400);
    assert.equal((await s.call('POST', '/trigger-events', { platform: 'tiktok', handle: '@x', trigger_word: 'DEMO', external_id: 'c4' }, A)).status, 400);
    assert.equal((await s.call('GET', '/trigger-events', undefined, A)).d.length, 2);
  } finally { await s.stop(); }
});
