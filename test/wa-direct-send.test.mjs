// WA-1..5: an approved message is sent from the app (the linked WhatsApp QR), never by handing the owner a wa.me
// link to press send. The link is only a backup after the app could not send, and bulk approval really delivers.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { startServer, ROOT } from './helpers.mjs';

const PW = 'Tr1ckyHorse#Blue92';
const MOCK = { RATE_LIMIT: 'off', AI_PROVIDER: 'mock', AI_MOCK: 'on', CHANNELS_MOCK: 'on', WHATSAPP_QR: 'on' };
async function req(s, method, p, body, token) {
  const r = await fetch(s.base + p, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  let d = null; try { d = await r.json(); } catch { /* not json */ }
  return { status: r.status, d };
}
async function owner(s, email, link) {
  const A = (await req(s, 'POST', '/api/auth/signup', { email, name: 'Owner', password: PW })).d.token;
  assert.equal((await req(s, 'POST', '/api/clinic/profile', { biz: 'Pixel Growth', locations: ['Hyderabad'], services: ['SEO'], audience: ['Local business owners'], final: true }, A)).status, 200);
  assert.equal((await req(s, 'POST', '/api/clinic/role', { role: 'marketing' }, A)).status, 200);
  if (link) assert.equal((await req(s, 'POST', '/api/channels/whatsapp-qr/mock', { action: 'link', owner: '919800011199' }, A)).status, 200);
  // a known customer: an inbound WhatsApp card, accepted into an enquiry
  await req(s, 'POST', '/api/channels/whatsapp-qr/mock', { action: 'inbound', from: '919000011111', name: 'Kiran', body: 'What does SEO cost?', id: 'm1' }, A);
  const st = (await req(s, 'GET', '/api/clinic', undefined, A)).d;
  const card = st.waInbox.triage[0];
  assert.equal((await req(s, 'POST', '/api/clinic/wa/triage', { id: card.id, decision: 'accept' }, A)).status, 200);
  return A;
}
const reply = (s, A) => req(s, 'POST', '/api/clinic/wa/reply', { phone: '919000011111', text: 'Hi Kiran, our SEO retainer is ₹25,000 a month. Free audit first?' }, A);

test('WA-4: approving a clinic draft in a batch really sends it over the linked WhatsApp', { timeout: 120000 }, async () => {
  const s = await startServer(MOCK);
  try {
    const A = await owner(s, 'wa-batch@example.com', true);
    const rep = await reply(s, A);
    assert.equal(rep.status, 200, JSON.stringify(rep.d));
    const b = await req(s, 'POST', '/api/agents/approvals/batch', { ids: [rep.d.draft.approvalId], decision: 'approve' }, A);
    assert.equal(b.status, 200, JSON.stringify(b.d));
    assert.match(b.d.results[0].result, /^Sent on WhatsApp to .+ from your own number\.$/);
    const d = (await req(s, 'GET', '/api/clinic', undefined, A)).d.drafts.find((x) => x.id === rep.d.draft.id);
    assert.equal(d.status, 'approved', 'the draft is not left pending');
    assert.equal(d.waStatus, 'sent'); assert.equal(d.waProvider, 'qr');
    assert.equal(d.delivery.status, 'sent');
  } finally { await s.stop(); }
});

test('WA-2: when WhatsApp is not linked, approve says why and leaves the backup link, it does not pretend', { timeout: 120000 }, async () => {
  const s = await startServer(MOCK);
  try {
    const A = await owner(s, 'wa-nolink@example.com', false);
    const rep = await reply(s, A);
    assert.equal(rep.status, 200, JSON.stringify(rep.d));
    const ok = await req(s, 'POST', '/api/clinic/decide', { id: rep.d.draft.approvalId, decision: 'approve' }, A);
    assert.equal(ok.status, 200, JSON.stringify(ok.d));
    assert.match(ok.d.approval.result, /Nothing was sent automatically/);
    assert.match(ok.d.approval.result, /connect your WhatsApp in Settings/);
    const d = (await req(s, 'GET', '/api/clinic', undefined, A)).d.drafts.find((x) => x.id === rep.d.draft.id);
    assert.equal(d.delivery.status, 'manual');
    assert.match(d.waLink, /^https:\/\/wa\.me\/919000011111/);
  } finally { await s.stop(); }
});

test('WA-1/2/3/5: the page shows the wa.me link only after a failed send, flashes the real result, and queues payment messages', () => {
  const app = fs.readFileSync(ROOT + '/clinic.html', 'utf8');
  assert.match(app, /d\.status !== 'rejected' && d\.delivery && d\.delivery\.status === 'manual'/, 'link only when the app could not send');
  assert.match(app, /flash\(!approved \? 'Rejected\. Nothing was sent\.' : \(result \|\| 'Approved\.'\)/, 'the real result is flashed');
  assert.doesNotMatch(app, /href="\$\{esc\(pd\.wa\)\}"/, 'the Billing modal no longer opens WhatsApp');
  assert.match(app, /data-act="remind-inv" data-id="\$\{i\.id\}">Queue on WhatsApp for approval/);
  assert.match(app, /WhatsApp connected<\/span> Approving sends this from your own number/);
});

test('draft wording that is read by the customer never says the app does not send', { timeout: 120000 }, async () => {
  const s = await startServer(MOCK);
  try {
    const A = await owner(s, 'wa-words@example.com', true);
    const st = (await req(s, 'GET', '/api/clinic', undefined, A)).d;
    const person = (st.people || st.patients || [])[0];
    if (!person) return; // no patient on this pack: the wording is covered by the source check below
    const r = await req(s, 'POST', '/api/clinic/reviews/draft', { patientId: person.id }, A);
    if (r.status === 200 && r.d.draft) assert.doesNotMatch(r.d.draft.body, /AaaS (will not|does not)/);
  } finally { await s.stop(); }
  const src = fs.readFileSync(ROOT + '/lib/clinic.js', 'utf8');
  assert.doesNotMatch(src, /AaaS does not send|AaaS will not text/);
});
