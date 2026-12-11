// INBOX-3: a price / booking / details ask becomes a qualified lead, once, with the reason written on the lead.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.mjs';
import * as F from '../lib/flow.js';

const PW = 'Tr1ckyHorse#Blue92';
const req = async (s, method, p, body, token) => { const r = await fetch(s.base + p, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) }); let d = null; try { d = await r.json(); } catch { /* not json */ } return { status: r.status, d }; };
const AT = '2026-12-08T10:00:00.000Z';
const enq = (o = {}) => ({ id: 1, name: 'Ravi', phone: '', email: '', channel: 'Instagram', message: 'Price?', status: 'new', at: AT, demo: false, source: 'Comments', social: { network: 'Instagram', author: '@ravi' }, ...o });
const base = (o = {}) => ({ role: 'dental', catalogue: [], leads: [], enquiries: [], patients: [], appointments: [], ...o });

test('an enquiry that carries an ask hands it to its lead once: intent, a history note, and "warm" for a price question', () => {
  const c = base({ enquiries: [enq({ ask: { intent: 'price', text: 'Price? how much for whitening', network: 'Instagram', at: AT } })] });
  F.syncLeads(c);
  assert.equal(c.leads.length, 1);
  const l = c.leads[0];
  assert.equal(l.intent, 'price'); assert.equal(l.intentAt, AT);
  assert.equal(l.category, 'warm'); assert.ok(l.score >= 20);
  assert.match(l.history[0].text, /^Asked about price on Instagram: “Price\? how much for whitening”/);
  assert.ok(l.scoreWhy.some((w) => /asked about price or booking/.test(w))); assert.ok(l.scoreWhy.some((w) => /at least warm/.test(w)));
  assert.equal(c.enquiries[0].ask, undefined, 'the ask is passed on once, the enquiry row stays small');
  F.syncLeads(c);
  assert.equal(c.leads[0].history.filter((h) => /Asked about price/.test(h.text)).length, 1, 'syncing again adds nothing');
});

test('scoring: nothing changes for a lead without an intent; details +10 stays cold; price/booking +20 and never cold while they answer', () => {
  const none = F.scoreLead({ req: {} }, [], F.cfgOf(base()));
  assert.deepEqual([none.score, none.category], [0, 'cold']);
  const K = F.cfgOf(base());
  assert.deepEqual([F.scoreLead({ req: {}, intent: 'info' }, [], K).score, F.scoreLead({ req: {}, intent: 'info' }, [], K).category], [10, 'cold']);
  assert.deepEqual([F.scoreLead({ req: {}, intent: 'booking' }, [], K).score, F.scoreLead({ req: {}, intent: 'booking' }, [], K).category], [20, 'warm']);
  assert.equal(F.scoreLead({ req: {}, intent: 'price', unanswered: 1 }, [], K).category, 'cold', 'follow-ups they ignore take the floor away');
  assert.equal(F.scoreLead({ req: {}, intent: 'price', stage: 'nurture' }, [], K).category, 'cold');
});

test('the same person asking again updates the same lead (latest ask wins), and a lost lead that asks is live again', () => {
  const c = base({ enquiries: [enq({ ask: { intent: 'info', text: 'details please', network: 'Instagram', at: AT } })] });
  F.syncLeads(c);
  c.enquiries[0].ask = { intent: 'booking', text: 'can I book a slot Friday?', network: 'Instagram', at: '2026-12-08T11:00:00.000Z' };
  F.syncLeads(c);
  assert.equal(c.leads.length, 1);
  assert.equal(c.leads[0].intent, 'booking'); assert.match(c.leads[0].history[0].text, /^Asked to book on Instagram/); assert.match(c.leads[0].history[1].text, /^Asked for details/);
  F.markLost(c, c.leads[0].id, { reason: 'No response' });
  assert.equal(c.leads[0].stage, 'lost');
  c.enquiries[0].ask = { intent: 'price', text: 'how much now?', network: 'Instagram', at: '2026-12-09T09:00:00.000Z' };
  F.syncLeads(c);
  assert.notEqual(c.leads[0].stage, 'lost'); assert.equal(c.leads[0].lostReason, ''); assert.equal(c.leads[0].intent, 'price');
});

test('an opted-out lead still records what they asked, but nothing is drafted for them', () => {
  const c = base({ enquiries: [enq({ phone: '919876500001', ask: { intent: 'price', text: 'price?', network: 'WhatsApp', at: AT } })] });
  F.syncLeads(c);
  F.setOptOut(c, c.leads[0].id, { optOut: true });
  assert.equal(F.recordAsk(c, c.leads[0], { intent: 'price', text: 'price again?', network: 'WhatsApp' }), true);
  assert.equal(c.leads[0].optOut, true);
  assert.deepEqual(F.followUp(c, c.leads[0].id, { answered: false }, 'Bright Smile').drafts, []);
});

test('recordAsk ignores intents that are not asks, and the old "enquired again" reopening still works', () => {
  const c = base({ enquiries: [enq({ phone: '919876500002' })] });
  F.syncLeads(c);
  const l = c.leads[0];
  for (const intent of ['thanks', 'spam', 'complaint', 'other', 'optout', '', undefined]) assert.equal(F.recordAsk(c, l, { intent, text: 'x' }), false, String(intent));
  assert.equal(F.recordAsk(c, null, { intent: 'price' }), false);
  assert.equal(l.intent, undefined);
  F.markLost(c, l.id, { reason: 'Other' });
  const again = F.captureLead(c, { name: 'Ravi', phone: '919876500002', channel: 'Phone', message: 'back again' });
  assert.equal(again.existing, true); assert.notEqual(again.lead.stage, 'lost'); assert.match(again.lead.history[0].text, /Enquired again/);
});

test('WhatsApp (QR): a known contact asking the price is written on their lead; an unknown number starts warm once accepted', { timeout: 120000 }, async () => {
  const s = await startServer({ RATE_LIMIT: 'off', CHANNELS_MOCK: 'on', WHATSAPP_QR: 'on', SAMPLE_DATA: 'off', AI_PROVIDER: 'mock', AI_MOCK: 'on' });
  try {
    const A = (await req(s, 'POST', '/api/auth/signup', { email: 'wa-leads@example.com', name: 'Owner', password: PW })).d.token;
    await req(s, 'POST', '/api/clinic/profile', { biz: 'Pixel Growth', locations: ['Hyderabad'], services: ['SEO'], audience: ['Local business owners'], final: true }, A);
    assert.equal((await req(s, 'POST', '/api/clinic/role', { role: 'marketing' }, A)).status, 200);
    await req(s, 'POST', '/api/channels/whatsapp-qr/mock', { action: 'link', owner: '919800011199' }, A);
    const inbound = (from, body, id) => req(s, 'POST', '/api/channels/whatsapp-qr/mock', { action: 'inbound', from, name: 'Someone', body, id }, A);
    const state = async () => (await req(s, 'GET', '/api/clinic', undefined, A)).d;
    // a known contact: an enquiry with a lead already exists
    assert.equal((await req(s, 'POST', '/api/clinic/enquiries', { name: 'Asha Rao', phone: '+91 98765 11111', channel: 'Instagram', message: 'hello' }, A)).status, 200);
    let r = await inbound('919876511111', 'What does SEO cost?', 'k1');
    assert.equal(r.d.filed, 'known');
    let st = await state(), lead = st.flow.leads.find((l) => l.name === 'Asha Rao');
    assert.equal(lead.intent, 'price'); assert.equal(lead.category, 'warm');
    assert.match(lead.history[0].text, /^Asked about price on WhatsApp: “What does SEO cost\?”/);
    assert.equal(st.flow.leads.length, 1, 'no second lead for the same person');
    await inbound('919876511111', 'ok thanks', 'k2');
    st = await state(); assert.equal(st.flow.leads[0].history.filter((h) => /^Asked/.test(h.text)).length, 1, 'a thank-you is not an ask');
    // an unknown number: a card first, no lead, then Accept
    r = await inbound('919000033333', 'How much for a logo?', 'u1');
    assert.equal(r.d.filed, 'triage');
    st = await state(); assert.equal(st.flow.leads.length, 1, 'nothing becomes a lead before the owner accepts');
    const card = st.waInbox.triage[0];
    assert.equal((await req(s, 'POST', '/api/clinic/wa/triage', { id: card.id, decision: 'accept' }, A)).status, 200);
    st = await state(); lead = st.flow.leads.find((l) => /3333$/.test(l.phone));
    assert.ok(lead, 'accepted number is now a lead');
    assert.equal(lead.intent, 'price'); assert.equal(lead.category, 'warm'); assert.match(lead.history.map((h) => h.text).join('|'), /Asked about price on WhatsApp: “How much for a logo\?”/);
  } finally { await s.stop(); }
});
