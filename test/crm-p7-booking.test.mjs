// CRM P7: demo booking calendar, public lead forms, signed outbound webhooks, SSRF guard.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { startCrm, crmDbUp } from './crm-helpers.mjs';
import { assertPublicUrl, sign } from '../lib/crm/webhooks.js';
const skip = (await crmDbUp()) ? false : 'no CRM test database';

test('SSRF guard refuses private, local and plain-http targets', async () => {
  delete process.env.CRM_WEBHOOK_ALLOW_PRIVATE;
  for (const u of ['http://example.com/hook', 'https://127.0.0.1/x', 'https://10.0.0.5/x', 'https://192.168.1.1/x', 'https://169.254.169.254/latest', 'https://[::1]/x', 'https://localhost/x', 'ftp://example.com', 'not a url'])
    await assert.rejects(assertPublicUrl(u), (e) => e.status === 400, u);
  assert.equal((await assertPublicUrl('https://93.184.215.14/hook')).hostname, '93.184.215.14');
});

test('booking, forms and webhooks end to end', { skip, timeout: 90000 }, async () => {
  const got = [];
  const recv = http.createServer((req, res) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => { got.push({ headers: req.headers, body: b }); res.writeHead(req.url === '/fail' ? 500 : 200).end('ok'); }); });
  await new Promise((r) => recv.listen(0, '127.0.0.1', r));
  const hookUrl = `http://127.0.0.1:${recv.address().port}/hook`;
  const calOut = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'crmcal-')), 'events.jsonl');
  const s = await startCrm({ CRM_CALENDAR_SYNC: 'fixture', CRM_CALENDAR_FIXTURE_OUT: calOut });
  try {
    const A = await s.signup('p7@example.com');
    // webhook first, so it sees the booking and form events
    const wh = await s.call('POST', '/webhooks', { url: hookUrl, events: ['booking.created', 'form.submitted', 'stage.changed', 'test'] }, A);
    assert.equal(wh.status, 200); assert.match(wh.d.secret, /^whsec_/);
    assert.equal((await s.call('POST', '/webhooks', { url: hookUrl, events: ['nope'] }, A)).status, 400);
    assert.ok(!JSON.stringify((await s.call('GET', '/webhooks', undefined, A)).d).includes('whsec_'), 'secret not listed again');
    // calendar
    assert.equal((await s.call('POST', '/calendars', { slug: 'x', name: 'bad' }, A)).status, 400);
    const cal = await s.call('POST', '/calendars', { slug: 'demo-call', name: 'AIdentify demo', duration_min: 30, buffer_min: 0, start_min: 600, end_min: 720, days: [0, 1, 2, 3, 4, 5, 6], min_notice_h: 0, horizon_days: 30, tz_offset_min: 330 }, A);
    assert.equal(cal.status, 200);
    assert.equal((await s.call('POST', '/calendars', { slug: 'demo-call', name: 'again' }, A)).status, 409);
    const date = new Date(Date.now() + 3 * 864e5 + 330 * 6e4).toISOString().slice(0, 10);
    const pub = (await s.call('GET', `/public/book/demo-call?date=${date}`)).d;
    assert.equal(pub.slots.length, 4); assert.deepEqual(pub.slots.map((x) => x.label), ['10:00', '10:30', '11:00', '11:30']);
    assert.equal(pub.slots[0].start, new Date(`${date}T10:00:00+05:30`).toISOString());
    const slot = pub.slots[1].start;
    assert.equal((await s.call('POST', '/public/book/demo-call', { start: slot, name: 'Bot', email: 'b@x.example', website_url: 'spam' })).status, 400, 'honeypot');
    assert.equal((await s.call('POST', '/public/book/demo-call', { start: slot, name: 'No contact' })).status, 400);
    // two people race for the same slot: exactly one wins
    const race = await Promise.all([
      s.call('POST', '/public/book/demo-call', { start: slot, name: 'Dr Rao', business: 'Rao Dental', email: 'rao@raodental.example', phone: '98480 33333' }),
      s.call('POST', '/public/book/demo-call', { start: slot, name: 'Other', business: 'Other Clinic', email: 'o@other.example' }),
    ]);
    assert.deepEqual(race.map((r) => r.status).sort(), [200, 409]);
    const win = race.find((r) => r.status === 200);
    assert.equal((await s.call('POST', '/public/book/demo-call', { start: slot, name: 'Late', email: 'l@x.example' })).d.error, 'slot_taken');
    assert.equal((await s.call('GET', `/public/book/demo-call?date=${date}`)).d.slots.length, 3, 'booked slot disappears');
    const bks = (await s.call('GET', '/bookings', undefined, A)).d; assert.equal(bks.length, 1);
    assert.equal(bks[0].sync_status, 'synced'); assert.match(bks[0].external_event_id, /^evt_/);
    assert.equal(fs.readFileSync(calOut, 'utf8').trim().split('\n').length, 1, 'calendar provider received the event');
    const bizId = bks[0].business_id;
    const biz = (await s.call('GET', '/businesses/' + bizId, undefined, A)).d;
    assert.equal(biz.opportunity.stage, 'Demo booked'); assert.ok(biz.tags.includes('demo-booked'));
    assert.ok((await s.call('GET', '/tasks', undefined, A)).d.some((t) => t.business_id === bizId && /Prepare AIdentify demo/.test(t.title)));
    // an existing lead that books is matched, not duplicated
    const pre = (await s.call('POST', '/businesses', { name: 'Known Clinic', handles: [{ kind: 'email', value: 'known@clinic.example' }] }, A)).d.id;
    const b2 = await s.call('POST', '/public/book/demo-call', { start: pub.slots[2].start, name: 'Known', business: 'Known Clinic', email: 'KNOWN@clinic.example' });
    assert.equal(b2.status, 200); assert.equal((await s.call('GET', '/bookings', undefined, A)).d.find((x) => x.id === b2.d.booking_id).business_id, pre);
    // cancel frees the slot
    assert.equal((await s.call('POST', `/bookings/${win.d.booking_id}/cancel`, {}, A)).status, 200);
    assert.equal((await s.call('GET', `/public/book/demo-call?date=${date}`)).d.slots.length, 3);
    // public page HTML
    const page = await fetch(s.base + '/crm/book/demo-call'); assert.equal(page.status, 200); const html = await page.text();
    assert.match(html, /AIdentify demo/); assert.match(html, /website_url|id="hp"/);
    assert.equal((await fetch(s.base + '/crm/book/no-such-page')).status, 404);
    // forms
    assert.equal((await s.call('POST', '/forms', { slug: 'clinic-enquiry', name: 'Clinic enquiry', fields: [{ key: 'email' }] }, A)).status, 400, 'needs a name field');
    const form = await s.call('POST', '/forms', { slug: 'clinic-enquiry', name: 'Clinic enquiry', tag: 'website-lead', fields: [{ key: 'name', required: true }, { key: 'business' }, { key: 'email', required: true }, { key: 'city' }, { key: 'message' }] }, A);
    assert.equal(form.status, 200);
    assert.deepEqual((await s.call('GET', '/public/forms/clinic-enquiry')).d.fields.map((f) => f.key), ['name', 'business', 'email', 'city', 'message']);
    assert.equal((await s.call('POST', '/public/forms/clinic-enquiry', { name: 'X' })).status, 400, 'required email');
    assert.equal((await s.call('POST', '/public/forms/clinic-enquiry', { name: 'X', email: 'not-an-email' })).status, 400);
    const sub = await s.call('POST', '/public/forms/clinic-enquiry', { name: 'Dr Sen', business: 'Sen Skin', email: 'sen@senskin.example', city: 'Kolkata', message: 'Need help with missed calls' });
    assert.equal(sub.status, 200); assert.equal(sub.d.created, true);
    const fb = (await s.call('GET', '/businesses/' + sub.d.business_id, undefined, A)).d;
    assert.equal(fb.source, 'Form: Clinic enquiry'); assert.ok(fb.tags.includes('website-lead') && fb.tags.includes('form-lead')); assert.equal(fb.city, 'Kolkata');
    assert.equal((await s.call('GET', `/forms/${form.d.id}/submissions`, undefined, A)).d.length, 1);
    assert.equal((await s.call('GET', '/forms', undefined, A)).d[0].submissions, 1);
    assert.equal((await fetch(s.base + '/crm/f/clinic-enquiry')).status, 200);
    // CORS for embedding the form on another site
    const pre2 = await fetch(s.base + '/api/crm/v1/public/forms/clinic-enquiry', { method: 'OPTIONS', headers: { origin: 'https://someclinic.example', 'access-control-request-method': 'POST' } });
    assert.ok(pre2.status < 300);
    // webhooks: delivered, signed with the secret, and a failure is recorded
    const dl = (await s.call('GET', `/webhooks/${wh.d.id}/deliveries`, undefined, A)).d;
    const events = dl.map((x) => x.event);
    assert.ok(events.includes('booking.created') && events.includes('form.submitted') && events.includes('stage.changed'), events.join(','));
    assert.ok(dl.every((x) => x.ok));
    assert.ok(got.length >= dl.length && got.every((g) => g.headers['x-aidentify-signature'] === sign(wh.d.secret, g.body)), 'HMAC verifies');
    const t = await s.call('POST', `/webhooks/${wh.d.id}/test`, {}, A); assert.deepEqual([t.d.ok, t.d.status], [true, 200]);
    const bad = await s.call('POST', '/webhooks', { url: hookUrl.replace('/hook', '/fail'), events: ['test'] }, A);
    const bt = await s.call('POST', `/webhooks/${bad.d.id}/test`, {}, A); assert.deepEqual([bt.d.ok, bt.d.status, bt.d.error], [false, 500, 'HTTP 500']);
    assert.equal((await s.call('DELETE', `/webhooks/${bad.d.id}`, undefined, A)).status, 200);
  } finally { await s.stop(); recv.close(); }
});
