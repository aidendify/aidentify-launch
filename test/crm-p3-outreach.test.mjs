// CRM P3: timeline, tasks, warm-up + caps + lint on first DMs, drafts and approval, email via the sink,
// Gmail reply / bounce / auto-reply matching, WhatsApp click-to-send, Day 0 / 3 / 7 sequences with a mocked clock.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { startCrm, crmDbUp } from './crm-helpers.mjs';
import { lintCopy } from '../lib/crm/lint.js';
import { classify } from '../lib/crm/gmail.js';
const skip = (await crmDbUp()) ? false : 'no CRM test database';
const D = (iso) => new Date(iso).toISOString();

test('copy lint rules', () => {
  const rules = (t, o) => lintCopy(t, o).map((x) => x.rule);
  assert.deepEqual(rules('See https://aidentify.example', { channel: 'instagram' }), ['no_link_first_touch']);
  assert.deepEqual(rules('See https://aidentify.example', { channel: 'instagram', replied: true }), []);
  assert.deepEqual(rules('Try it free', { channel: 'email' }), ['no_free']);
  assert.deepEqual(rules('Fast \u2014 simple'), ['no_em_dash']);
  assert.deepEqual(rules('Only ₹2,999'), ['no_price']);
  assert.deepEqual(rules('Built on ChatGPT'), ['no_vendor']);
  assert.deepEqual(rules('Cuts no-shows by 40%'), ['no_unbacked_metric']);
  assert.deepEqual(rules('How do you handle enquiries after 8:30 PM?', { channel: 'instagram' }), []);
});
test('gmail classify', () => {
  assert.equal(classify({ from: 'Mail Delivery Subsystem <mailer-daemon@googlemail.com>', subject: 'Delivery Status Notification (Failure)', body: 'Address not found: bad@x.example' }).kind, 'bounce');
  assert.deepEqual(classify({ from: 'mailer-daemon@googlemail.com', subject: 'x', body: 'bad@x.example' }).failed, ['bad@x.example']);
  assert.equal(classify({ from: 'Shop <info@shop.example>', subject: 'Automatic reply: hello' }).kind, 'auto');
  assert.equal(classify({ from: 'a@b.example', subject: 'Re: hi', headers: { 'auto-submitted': 'auto-replied' } }).kind, 'auto');
  assert.equal(classify({ from: 'Dr A <a@b.example>', subject: 'Re: hi' }).kind, 'reply');
});

test('touches, warm-up, caps, lint, tasks', { skip, timeout: 90000 }, async () => {
  const s = await startCrm();
  try {
    const A = await s.signup('p3a@example.com');
    const mk = async (n) => (await s.call('POST', '/businesses', { name: 'Clinic ' + n, category: 'Clinics / Dental', city: 'Hyderabad', handles: [{ kind: 'instagram', value: '@clinic' + n }] }, A)).d.id;
    const b1 = await mk(1);
    // DM before warm-up is refused
    const early = await s.call('POST', '/activities', { business_id: b1, type: 'dm_first', channel: 'instagram', body: 'Hi, how do you handle late enquiries?', now: '2026-11-20T10:00:00+05:30', at: '2026-11-20T10:00:00+05:30' }, A);
    assert.equal(early.status, 422); assert.equal(early.d.error, 'not_warmed');
    const w = await s.call('POST', '/activities', { business_id: b1, type: 'warm', channel: 'instagram', body: 'followed, liked 2 posts, 1 comment', at: '2026-11-19T10:00:00+05:30' }, A);
    assert.equal(w.d.stage, 'Warmed');
    const lint = await s.call('POST', '/activities', { business_id: b1, type: 'dm_first', channel: 'instagram', body: 'Hi, see https://aidentify.example', at: '2026-11-20T10:00:00+05:30' }, A);
    assert.equal(lint.status, 422); assert.equal(lint.d.error, 'lint_failed');
    const ok = await s.call('POST', '/activities', { business_id: b1, type: 'dm_first', channel: 'instagram', account: 'ai.aidentify', body: 'Hi, how do you handle late enquiries?', at: '2026-11-20T10:00:00+05:30', idem_key: 'ig:b1:1' }, A);
    assert.equal(ok.status, 200); assert.equal(ok.d.stage, 'Contacted');
    assert.equal((await s.call('POST', '/activities', { business_id: b1, type: 'dm_first', channel: 'instagram', body: 'x', at: '2026-11-20T10:00:00+05:30', idem_key: 'ig:b1:1' }, A)).d.duplicate, true, 'idempotent');
    assert.equal((await s.call('POST', '/activities', { business_id: b1, type: 'dm_first', channel: 'instagram', body: 'Hi again?', at: '2026-11-20T11:00:00+05:30' }, A)).status, 409, 'second first DM on same channel');
    const tl = (await s.call('GET', `/businesses/${b1}/timeline`, undefined, A)).d.activities;
    assert.ok(tl.some((a) => a.type === 'dm_first' && a.account === 'ai.aidentify' && a.channel === 'instagram'));
    // caps: 10 IG first DMs per IST day, the 11th is 429. Today's date so /caps reflects it.
    await s.call('PUT', '/settings', { caps: { instagram: 3 } }, A);
    const now = new Date(); const yday = new Date(now.getTime() - 2 * 864e5).toISOString();
    const codes = [];
    for (let i = 2; i <= 5; i++) { const b = await mk(i); await s.call('POST', '/activities', { business_id: b, type: 'warm', channel: 'instagram', at: yday }, A); codes.push((await s.call('POST', '/activities', { business_id: b, type: 'dm_first', channel: 'instagram', body: 'Quick question about your enquiries?' }, A)).status); }
    assert.deepEqual(codes, [200, 200, 200, 429]);
    const caps = (await s.call('GET', '/caps', undefined, A)).d.caps; assert.deepEqual(caps.instagram, { used: 3, limit: 3, left: 0 });
    await s.call('PUT', '/settings', { caps: { instagram: 10 } }, A);
    assert.equal((await s.call('PUT', '/settings', { caps: { tiktok: 3 } }, A)).status, 400);
    // warmup-exempt tag skips the warm-up rule
    const b9 = await mk(9); await s.call('POST', `/businesses/${b9}/tags`, { add: ['warmup-exempt'] }, A);
    assert.equal((await s.call('POST', '/activities', { business_id: b9, type: 'dm_first', channel: 'instagram', body: 'Quick question about bookings?' }, A)).status, 200);
    // tasks
    const t1 = await s.call('POST', '/tasks', { business_id: b1, title: 'Check reply', due_at: new Date(Date.now() - 3600e3).toISOString() }, A);
    await s.call('POST', '/tasks', { title: 'Later', due_at: new Date(Date.now() + 5 * 864e5).toISOString() }, A);
    assert.equal((await s.call('GET', '/tasks?view=today', undefined, A)).d.length, 1);
    assert.equal((await s.call('GET', '/tasks?view=overdue', undefined, A)).d.length, 1);
    assert.equal((await s.call('PATCH', '/tasks/' + t1.d.id, { done: true }, A)).d.done_at !== null, true);
    assert.ok((await s.call('GET', `/businesses/${b1}/timeline`, undefined, A)).d.activities.some((a) => a.type === 'task_done'));
    assert.equal((await s.call('GET', '/tasks?view=today', undefined, A)).d.length, 0);
    // routine queues
    const qd = (await s.call('GET', '/queue?type=dm&channel=instagram', undefined, A)).d; assert.ok(qd.items.every((x) => ![b1, b9].includes(x.id)), 'already DMed not in queue');
    const qw = (await s.call('GET', '/queue?type=warm&channel=instagram', undefined, A)).d; assert.ok(qw.items.some((x) => x.id === b9), 'b9 never warmed');
  } finally { await s.stop(); }
});

test('drafts, approval, email sink, Gmail matching, WhatsApp link', { skip, timeout: 90000 }, async () => {
  const s = await startCrm();
  const sink = path.join(s.dir, 'data', 'crm-email-sink.jsonl');
  try {
    const A = await s.signup('p3b@example.com');
    assert.deepEqual((await s.call('GET', '/email/status', undefined, A)).d, { transport: 'sink', from: 'contact.aidentify@gmail.com' });
    const b = (await s.call('POST', '/businesses', { name: 'Mail Clinic', handles: [{ kind: 'email', value: 'dr@mailclinic.example' }, { kind: 'whatsapp', value: '+91 98480 22222' }] }, A)).d.id;
    const bad = await s.call('POST', '/drafts', { business_id: b, channel: 'email', subject: 'Hello', body: 'Try it free \u2014 only ₹999' }, A);
    assert.equal(bad.d.lint.length, 3);
    assert.equal((await s.call('POST', `/drafts/${bad.d.id}/decision`, { decision: 'approve' }, A)).status, 422, 'lint blocks approval');
    await s.call('PATCH', `/drafts/${bad.d.id}`, { body: 'How do you handle enquiries after closing time?' }, A);
    const sent = await s.call('POST', `/drafts/${bad.d.id}/decision`, { decision: 'approve' }, A);
    assert.equal(sent.status, 200); assert.equal(sent.d.status, 'sent'); assert.equal(sent.d.result.transport, 'sink');
    const lines = fs.readFileSync(sink, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.equal(lines.length, 1); assert.equal(lines[0].to, 'dr@mailclinic.example'); assert.equal(lines[0].from, 'contact.aidentify@gmail.com');
    const tl = (await s.call('GET', `/businesses/${b}/timeline`, undefined, A)).d;
    assert.ok(tl.activities.some((a) => a.type === 'email_sent')); assert.equal(tl.messages[0].direction, 'out');
    assert.equal((await s.call('GET', `/businesses/${b}`, undefined, A)).d.opportunity.stage, 'Contacted');
    assert.equal((await s.call('POST', `/drafts/${bad.d.id}/decision`, { decision: 'approve' }, A)).status, 409, 'no double send');
    // Gmail sync: auto-reply (no stage change), then a real reply in the thread (Replied), then a duplicate
    const msgId = sent.d.result.messageId;
    const auto = (await s.call('POST', '/email/sync', { messages: [{ id: 'g1', threadId: 't1', from: 'Mail Clinic <dr@mailclinic.example>', to: 'contact.aidentify@gmail.com', subject: 'Automatic reply: Hello', body: 'We will get back to you', inReplyTo: msgId }] }, A)).d;
    assert.equal(auto.auto, 1); assert.equal((await s.call('GET', `/businesses/${b}`, undefined, A)).d.opportunity.stage, 'Contacted');
    const rep = (await s.call('POST', '/email/sync', { messages: [{ id: 'g2', threadId: 't1', from: 'Dr M <dr@mailclinic.example>', subject: 'Re: Hello', body: 'Yes, call me', inReplyTo: msgId }, { id: 'g3', from: 'stranger@nowhere.example', subject: 'hi', body: 'x' }, { id: 'g4', from: 'contact.aidentify@gmail.com', subject: 'own', body: 'x' }] }, A)).d;
    assert.equal(rep.replies, 1); assert.equal(rep.unmatched, 1); assert.equal(rep.skipped_own, 1);
    assert.equal((await s.call('GET', `/businesses/${b}`, undefined, A)).d.opportunity.stage, 'Replied');
    assert.equal((await s.call('POST', '/email/sync', { messages: [{ id: 'g2', from: 'dr@mailclinic.example', subject: 'Re: Hello', body: 'Yes' }] }, A)).d.duplicates, 1);
    const inbox = (await s.call('GET', '/inbox?unread=1', undefined, A)).d; assert.equal(inbox.length, 1); assert.equal(inbox[0].business, 'Mail Clinic');
    // bounce marks the address bounced
    const b2 = (await s.call('POST', '/businesses', { name: 'Bounce Clinic', handles: [{ kind: 'email', value: 'nobody@bounce.example' }] }, A)).d.id;
    const bo = (await s.call('POST', '/email/sync', { messages: [{ id: 'g5', from: 'Mail Delivery Subsystem <mailer-daemon@googlemail.com>', subject: 'Delivery Status Notification (Failure)', body: "Address not found. Your message wasn't delivered to nobody@bounce.example" }] }, A)).d;
    assert.equal(bo.bounces, 1);
    assert.equal((await s.call('GET', `/businesses/${b2}`, undefined, A)).d.handles[0].validity, 'bounced');
    const d2 = await s.call('POST', '/drafts', { business_id: b2, channel: 'email', subject: 'x', body: 'y' }, A); assert.equal(d2.d.to_addr, '', 'bounced address not used');
    // fixture provider
    // WhatsApp: link, approve gives a wa.me link, nothing is sent until marked sent
    const wl = (await s.call('GET', `/businesses/${b}/whatsapp-link?text=${encodeURIComponent('Hi team')}`, undefined, A)).d;
    assert.equal(wl.link, 'https://wa.me/919848022222?text=Hi%20team');
    const wd = await s.call('POST', '/drafts', { business_id: b, channel: 'whatsapp', body: 'Hi Mail Clinic team, can we talk?' }, A);
    const wa = (await s.call('POST', `/drafts/${wd.d.id}/decision`, { decision: 'approve' }, A)).d;
    assert.equal(wa.status, 'approved'); assert.match(wa.wa_link, /^https:\/\/wa\.me\/919848022222\?text=/);
    assert.equal(fs.readFileSync(sink, 'utf8').trim().split('\n').length, 1, 'WhatsApp never goes through the mail sink');
    const ms = await s.call('POST', `/drafts/${wd.d.id}/mark-sent`, {}, A); assert.equal(ms.d.status, 'sent');
    assert.ok((await s.call('GET', `/businesses/${b}/timeline`, undefined, A)).d.activities.some((a) => a.type === 'whatsapp_sent'));
    // reject path
    const rj = await s.call('POST', '/drafts', { business_id: b, channel: 'instagram', body: 'hello?' }, A);
    assert.equal((await s.call('POST', `/drafts/${rj.d.id}/decision`, { decision: 'reject', note: 'tone' }, A)).d.status, 'rejected');
  } finally { await s.stop(); }
});

test('sequences: day 0, 3, 7 then closed; a reply stops it', { skip, timeout: 90000 }, async () => {
  const s = await startCrm();
  try {
    const A = await s.signup('p3c@example.com');
    const seq = (await s.call('GET', '/sequences', undefined, A)).d.find((x) => x.channel === 'email');
    const mk = async (n) => (await s.call('POST', '/businesses', { name: 'Seq ' + n, opener: 'Hi Seq ' + n + ' team, how do you handle late enquiries?', handles: [{ kind: 'email', value: `seq${n}@x.example` }] }, A)).d.id;
    const b1 = await mk(1), b2 = await mk(2);
    const start = '2026-12-01T09:00:00+05:30';
    for (const b of [b1, b2]) assert.equal((await s.call('POST', '/enrollments', { sequence_id: seq.id, business_id: b, start_at: start, now: start }, A)).status, 200);
    assert.equal((await s.call('POST', '/enrollments', { sequence_id: seq.id, business_id: b1, start_at: start }, A)).status, 409);
    const run = async (at) => (await s.call('POST', '/sequences/run', { now: at }, A)).d;
    assert.deepEqual(await run('2026-12-01T09:05:00+05:30'), { drafted: 2, stopped: 0, closed: 0, skipped: 0 }, 'day 0');
    assert.deepEqual(await run('2026-12-03T09:05:00+05:30'), { drafted: 0, stopped: 0, closed: 0, skipped: 0 }, 'nothing due on day 2');
    // b2 replies on day 2
    await s.call('POST', '/activities', { business_id: b2, type: 'email_reply', channel: 'email', body: 'interested', at: '2026-12-03T10:00:00+05:30' }, A);
    assert.deepEqual(await run('2026-12-04T09:05:00+05:30'), { drafted: 1, stopped: 0, closed: 0, skipped: 0 }, 'day 3 only for b1 (b2 stopped by the reply)');
    const enr = (await s.call('GET', '/enrollments', undefined, A)).d;
    assert.equal(enr.find((e) => e.business_id === b2).status, 'stopped'); assert.equal(enr.find((e) => e.business_id === b2).stopped_reason, 'replied');
    assert.deepEqual(await run('2026-12-08T09:05:00+05:30'), { drafted: 1, stopped: 0, closed: 0, skipped: 0 }, 'day 7');
    assert.deepEqual(await run('2026-12-11T09:05:00+05:30'), { drafted: 0, stopped: 0, closed: 1, skipped: 0 }, 'closed after day 7 + 3');
    assert.equal((await s.call('GET', `/businesses/${b1}`, undefined, A)).d.opportunity.stage, 'Closed no reply');
    const drafts = (await s.call('GET', '/drafts?channel=email', undefined, A)).d.filter((d) => d.business_id === b1).sort((a, b) => a.step_index - b.step_index);
    assert.deepEqual(drafts.map((d) => d.kind), ['first', 'followup', 'followup']);
    assert.equal(drafts[0].body, 'Hi Seq 1 team, how do you handle late enquiries?'); assert.match(drafts[1].subject, /^Re: /);
    assert.ok(drafts.every((d) => d.lint.length === 0), 'seeded templates pass the lint');
    assert.equal((await s.call('POST', '/enrollments', { sequence_id: seq.id, business_id: b2 }, A)).status, 409, 'cannot enrol after a reply');
    // a bad sequence definition is refused
    assert.equal((await s.call('POST', '/sequences', { name: 'x', channel: 'email', steps: [{ day: 3, body: 'a', subject: 's' }, { day: 1, body: 'b', subject: 's' }] }, A)).status, 400);
  } finally { await s.stop(); }
});

test('Gmail fixture provider (connector-shaped messages from a file)', { skip, timeout: 60000 }, async () => {
  const fx = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'crmfx-')), 'gmail.json');
  fs.writeFileSync(fx, JSON.stringify({ messages: [
    { id: 'f1', threadId: 'x1', from: 'Owner <owner@fixclinic.example>', subject: 'Re: quick question', body: 'Sure, tell me more' },
    { id: 'f2', from: 'MAILER-DAEMON@googlemail.com', subject: 'Undeliverable', body: 'gone@fixclinic2.example' },
  ] }));
  const s = await startCrm({ CRM_GMAIL_FIXTURE: fx });
  try {
    const A = await s.signup('p3d@example.com');
    const b1 = (await s.call('POST', '/businesses', { name: 'Fix Clinic', handles: [{ kind: 'email', value: 'owner@fixclinic.example' }] }, A)).d.id;
    const b2 = (await s.call('POST', '/businesses', { name: 'Fix Clinic 2', handles: [{ kind: 'email', value: 'gone@fixclinic2.example' }] }, A)).d.id;
    await s.call('POST', '/activities', { business_id: b1, type: 'email_sent', channel: 'email', body: 'quick question' }, A);
    const r = (await s.call('POST', '/email/sync', { provider: 'fixture' }, A)).d;
    assert.equal(r.replies, 1); assert.equal(r.bounces, 1);
    assert.equal((await s.call('GET', `/businesses/${b1}`, undefined, A)).d.opportunity.stage, 'Replied');
    assert.equal((await s.call('GET', `/businesses/${b2}`, undefined, A)).d.handles[0].validity, 'bounced');
    assert.equal((await s.call('POST', '/email/sync', { provider: 'fixture' }, A)).d.duplicates, 2, 'second sync is a no-op');
  } finally { await s.stop(); }
});
