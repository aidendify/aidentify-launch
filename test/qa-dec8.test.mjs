// QA pass of 8 Dec 2026: Chief leads/bookings/invoices, honest replies, one approvals queue, no placeholders,
// opt-in auto-approve, industry wording, enquiry parsing and phone format. Mock AI only; nothing is sent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { startServer, ROOT } from './helpers.mjs';
import '../lib/chief-guard.js';
import '../lib/onboarding-rules.js';
import { buildSeed, chiefBrief, answerQuestion } from '../lib/clinic.js';
import { PACK_IDS } from '../lib/clinic-packs.js';

const G = globalThis.ChiefGuard;
const PW = 'Tr1ckyHorse#Blue92';
const ENV = { RATE_LIMIT: 'off', AI_PROVIDER: 'mock', AI_MOCK: 'on' };
const SUCCESS = /\b(saved|booked|done|notified|sent|added)\b/i;
const RAVI = 'New enquiry: Ravi Kumar, +91 90000 00002, Head of IT at a pharma company in Hyderabad. Wants a demo of AI agents for IT security. Free on Thursday at 3 pm. Add him as a lead and book the demo.';
const raviLead = { name: 'Ravi Kumar', phone: '+91 90000 00002', role: 'Head of IT', company: 'a pharma company in Hyderabad', interest: 'Demo of AI agents for IT security', requested_time: 'Thursday 3 pm', source: 'came by referral' };
const mock = (tool, input) => `[[mock:${tool} ${JSON.stringify(input)}]]`;
const inDays = (d) => new Date(Date.now() + d * 864e5).toISOString().slice(0, 10) + 'T15:00:00+05:30';

async function owner(s, email, role = 'marketing') {
  const tok = (await s.api('/api/auth/signup', { email, name: 'Phani Malladi', password: PW })).d.token;
  const r = await s.api('/api/clinic/role', { role }, tok); assert.equal(r.status, 200, JSON.stringify(r.d));
  const p = await s.api('/api/clinic/profile', { biz: 'IntelligenzIT' }, tok); assert.equal(p.status, 200, JSON.stringify(p.d));
  return tok;
}

test('guard: phones, sources, enquiry text, placeholders and hashtags (items 1, 4, 21, 22)', () => {
  assert.equal(G.normPhoneIN('+91 90000 00002'), '+919000000002');
  assert.equal(G.normPhoneIN('09000000002'), '+919000000002');
  assert.equal(G.normPhoneIN('9000000002'), '+919000000002');
  assert.equal(G.normPhoneIN('12345'), '');
  assert.equal(G.fmtPhoneIN('919000000001'), '+91 90000 00001');
  for (const [txt, want] of [['came by referral', 'Referral'], ['REFERRAL', 'Referral'], ['WhatsApp', 'Other'], ['', 'Other'], [undefined, 'Other'], ['saw your instagram', 'Instagram']]) assert.equal(G.mapLeadSource(txt), want, String(txt));
  const p = G.parseEnquiry('3BHK in Kokapet, budget 1.2 Cr, site visit Saturday 11 am');
  assert.equal(p.bhk, 3); assert.equal(p.budget, 12000000); assert.deepEqual(p.locations, ['Kokapet']); assert.match(p.when, /Saturday 11 am/i);
  assert.ok(G.hasPlaceholder('Hi Ravi, this is [Your name] from IntelligenzIT'));
  assert.ok(G.hasPlaceholder('thanks to [referrer name]'));
  assert.ok(!G.hasPlaceholder('[Instagram] Diwali offer'), 'a network label is not a placeholder');
  assert.ok(!G.hasPlaceholder('Book here: [link text](https://example.com)'), 'a markdown link is not a placeholder');
  const issues = G.draftIssues('New homes in Kokapet! Call 919000000000. #KokaketHomes', { phones: ['919000000001'], emails: [], places: ['Kokapet'] });
  assert.ok(issues.some((i) => /919000000000/.test(i)), 'an invented phone is flagged');
  assert.ok(issues.some((i) => /Kokapet/.test(i)), 'a misspelt place hashtag is flagged');
  assert.equal(G.cleanErr(new TypeError("Cannot read properties of undefined (reading 'toLowerCase')")).includes('toLowerCase'), false, 'raw JS errors never reach the owner');
});

test('guard: a reply never claims what failed (item 2)', () => {
  const fail = [{ ok: false, verb: 'add the lead', what: 'Ravi Kumar', err: 'Enter a valid Indian mobile number' }];
  const out = G.guardReply('Done! Ravi Kumar is saved as a lead, the demo is booked and the sales desk is notified.', fail);
  assert.doesNotMatch(out, SUCCESS, out);
  assert.match(out, /Couldn’t add the lead Ravi Kumar/);
  assert.match(out, /Nothing else was changed/);
  const ok = G.guardReply('Ravi Kumar is saved as lead #12.', [{ ok: true, kind: 'record', what: 'Lead Ravi Kumar', id: 12 }]);
  assert.match(ok, /saved as lead #12/, 'a success backed by a record id stays');
  assert.match(G.guardReply('The Front Desk agent also added Ravi as a Hot lead.', []), /I didn’t change anything yet/, 'another agent’s work is not reported without its own result');
});

test('Chief adds the Ravi Kumar lead once, books the demo and fails honestly (items 1, 2, 7)', { timeout: 120000 }, async () => {
  const s = await startServer(ENV);
  try {
    const tok = await owner(s, 'qa1@example.com');
    const chat = (m) => s.api('/api/workplace/chat', { message: m }, tok);
    const r = await chat(RAVI + ' ' + mock('add_lead', raviLead));
    assert.equal(r.status, 200, JSON.stringify(r.d));
    assert.ok(r.d.outcomes.some((o) => o.ok && o.kind === 'record'), JSON.stringify(r.d.outcomes));
    let c = (await s.api('/api/clinic', undefined, tok)).d;
    const leads = c.flow.leads.filter((l) => /Ravi Kumar/.test(l.name));
    assert.equal(leads.length, 1, 'exactly one lead in Front Desk › Pipeline');
    const L = leads[0];
    assert.match(L.phone, /9000000002$/); assert.equal(L.role, 'Head of IT'); assert.match(L.interest, /IT security/i); assert.match(L.requestedTime, /Thursday 3 pm/i); assert.equal(L.source, 'Referral');
    assert.ok(c.enquiries.some((e) => /Ravi Kumar/.test(e.name)), 'and in CRM (enquiries)');
    // retry: no duplicate
    await chat(RAVI + ' ' + mock('add_lead', { ...raviLead, phone: '9000000002', source: 'WhatsApp' }));
    c = (await s.api('/api/clinic', undefined, tok)).d;
    assert.equal(c.flow.leads.filter((l) => /Ravi Kumar/.test(l.name)).length, 1, 'retrying does not create a duplicate');
    assert.equal(c.enquiries.filter((e) => /Ravi Kumar/.test(e.name)).length, 1);
    // book the demo
    const b = await chat('Book the demo. ' + mock('book_appointment', { name: 'Ravi Kumar', phone: '+91 90000 00002', when: inDays(2), service: 'Demo: AI agents for IT security' }));
    assert.ok(b.d.outcomes.some((o) => o.ok && o.kind === 'booking'), JSON.stringify(b.d.outcomes));
    c = (await s.api('/api/clinic', undefined, tok)).d;
    assert.equal(c.appointments.filter((a) => a.status === 'booked' && /IT security/.test(a.service || '')).length, 1);
    // invoice without a UPI ID: asks for it, no invoice, no success words (item 7 / re-test D)
    assert.equal((await s.api('/api/clinic/profile', { upi: '', payLink: '' }, tok)).status, 200);
    const n0 = c.invoices.length;
    const noUpi = await chat('Ravi is invoiced and the invoice is sent. ' + mock('create_invoice', { name: 'Ravi Kumar', amount: 25000, description: 'AI agents demo' }));
    assert.match(noUpi.d.answer, /UPI ID/); assert.doesNotMatch(noUpi.d.answer, SUCCESS, noUpi.d.answer);
    assert.equal((await s.api('/api/clinic', undefined, tok)).d.invoices.length, n0);
    assert.equal((await s.api('/api/clinic/profile', { upi: 'intelligenzit@okaxis' }, tok)).status, 200);
    const inv = await chat('Create an invoice for Ravi for ₹25,000. ' + mock('create_invoice', { name: 'Ravi Kumar', amount: 25000, description: 'AI agents demo' }));
    assert.ok(inv.d.outcomes.some((o) => o.ok && o.kind === 'invoice'), JSON.stringify(inv.d.outcomes));
    const invs = (await s.api('/api/clinic', undefined, tok)).d.invoices;
    assert.equal(invs.length, n0 + 1); const mine = invs.find((i) => (i.items || []).some((it) => Number(it.rate) === 25000) && i.by === 'Chief'); assert.ok(mine, JSON.stringify(invs.slice(0, 2)));
    const pats = (await s.api('/api/clinic', undefined, tok)).d.patients; assert.match((pats.find((p) => p.id === mine.patientId) || {}).name || '', /Ravi Kumar/, 'the invoice is for Ravi, never a sample row');
    // forced failure: a bad phone (re-test E)
    const bad = await chat('Ravi Two is saved as a lead and the visit is booked. ' + mock('add_lead', { name: 'Ravi Two', phone: '12345' }));
    assert.equal(bad.status, 200);
    assert.match(bad.d.answer, /Couldn’t/); assert.doesNotMatch(bad.d.answer, SUCCESS, bad.d.answer);
    assert.doesNotMatch(bad.d.answer, /toLowerCase|undefined|TypeError/);
  } finally { await s.stop(); }
});

test('one approvals queue; placeholders block approval; no Always allow (items 3, 4, 6)', { timeout: 120000 }, async () => {
  const s = await startServer(ENV);
  try {
    const tok = await owner(s, 'qa2@example.com');
    const chat = (m) => s.api('/api/workplace/chat', { message: m }, tok);
    const d1 = await chat('Draft a WhatsApp confirmation to Ravi. ' + mock('propose_action', { app: 'draft', summary: 'WhatsApp confirmation to Ravi Kumar', request: 'Hi Ravi, this is Phani from IntelligenzIT. Your demo is on Thursday at 3 pm.' }));
    const card = d1.d.approvals.find((a) => a.status === 'pending'); assert.ok(card, JSON.stringify(d1.d).slice(0, 400));
    let c = (await s.api('/api/clinic', undefined, tok)).d;
    const row = c.pending.find((p) => p.approvalId === card.id);
    assert.ok(row, 'the Chief draft is on the Approvals page'); assert.equal(row.ext, true);
    // approve on the Approvals page → the chat card reads it as done
    const dec = await s.api('/api/clinic/decide', { id: card.id, decision: 'approve' }, tok);
    assert.equal(dec.status, 200, JSON.stringify(dec.d));
    const q = (await s.api('/api/agents/approvals?limit=50', undefined, tok)).d.items.find((x) => x.id === card.id);
    assert.notEqual(q.status, 'pending');
    assert.ok(!(await s.api('/api/clinic', undefined, tok)).d.pending.some((p) => p.approvalId === card.id));
    // a draft with a [placeholder] cannot be approved anywhere
    const d2 = await chat(mock('propose_action', { app: 'draft', summary: 'Thank-you note to Ravi', request: 'Hi Ravi, this is [Your name] from IntelligenzIT, thanks to [referrer name].' }));
    assert.ok(!(d2.d.approvals || []).some((a) => a.status === 'pending'), 'a draft with [placeholders] is sent back to Chief, not queued');
    // an edit that leaves a [placeholder] blocks approval in both places
    const d3 = await chat(mock('propose_action', { app: 'draft', summary: 'Thank-you note to Ravi', request: 'Hi Ravi, this is Phani from IntelligenzIT. Thank you.' }));
    const ph = d3.d.approvals.find((a) => a.status === 'pending'); assert.ok(ph, JSON.stringify(d3.d).slice(0, 300));
    assert.equal((await s.api('/api/agents/approval/edit', { id: ph.id, request: 'Hi Ravi, this is [Your name] from IntelligenzIT, thanks to [referrer name].' }, tok)).status, 200);
    for (const [p, b] of [['/api/agents/approval', { id: ph.id, decision: 'approve' }], ['/api/clinic/decide', { id: ph.id, decision: 'approve' }]]) {
      const r = await s.api(p, b, tok); assert.equal(r.status, 409, p + ' ' + JSON.stringify(r.d)); assert.match(r.d.message, /placeholder/);
    }
    assert.equal((await s.api('/api/agents/approval/edit', { id: ph.id, request: 'Hi Ravi, this is Phani from IntelligenzIT. Thank you for the referral.' }, tok)).status, 200);
    assert.equal((await s.api('/api/clinic/decide', { id: ph.id, decision: 'approve' }, tok)).status, 200, 'approvable once edited');
    // "Always allow" is gone: a stale client flag saves no rule; auto-approve needs the Settings opt-in
    assert.equal((await s.api('/api/agents/rules', { action: 'send a whatsapp to a customer', decision: 'allow' }, tok)).status, 400);
    assert.equal((await s.api('/api/agents/rules', { action: 'send a whatsapp to a customer', decision: 'allow', optIn: true }, tok)).status, 200);
  } finally { await s.stop(); }
});

test('every industry uses its own words, never repeated ones (item 18)', () => {
  const FOREIGN = { recall: /\brecalls?\b/i, noshow: /no-shows?/i, patient: /\bpatients?\b/i };
  const REPEAT = /\b(\w{3,})s? \1\b|\bbookings? booked\b|\blead and lead\b/i;
  for (const role of PACK_IDS) {
    const c = buildSeed(role);
    const texts = [chiefBrief(c).opener, answerQuestion('any no-shows this week?', c), answerQuestion('who is due for a recall?', c), answerQuestion('how many bookings this week?', c)].filter(Boolean);
    for (const t of texts) {
      assert.doesNotMatch(t, REPEAT, role + ': ' + t);
      if (role !== 'dental') for (const [k, re] of Object.entries(FOREIGN)) if (!(k === 'noshow' && role === 'studio')) assert.doesNotMatch(t, re, role + ' leaks dental wording: ' + t);
    }
  }
  const html = fs.readFileSync(ROOT + '/clinic.html', 'utf8');
  assert.doesNotMatch(html, /visits \+ ' booked today'/, 'no “Bookings booked today”');
  assert.doesNotMatch(html, /tile\('Bookings this week'/, 'the weekly tile uses the industry label');
  assert.match(html, /\/\^leads\?\$\/i\.test\(Lb\(\)\.whoSingular/, 'CRM header never says “every lead and lead”');
});

test('owner app: frame without token in URL, phone format, approvals UI and Settings words (items 9, 17, 19, 20, 22, 24, 25)', () => {
  const clinic = fs.readFileSync(ROOT + '/clinic.html', 'utf8'), wp = fs.readFileSync(ROOT + '/index.html', 'utf8');
  assert.doesNotMatch(clinic, /#as_auth=' \+/); assert.match(wp, /type:'aid-auth-req'/);
  assert.doesNotMatch(clinic, /LINKEDIN_ORG_ID|CLINIC_WA_PROVIDER/); assert.doesNotMatch(wp, /Chief of Staff/);
  assert.doesNotMatch(clinic, /Approving only puts them on this calendar/);
  assert.match(clinic, /function ph\(v\)/); assert.match(clinic, /textarea\.grow \{ display:block; width:100%/);
  assert.doesNotMatch(wp, /data-d="always"|Always allow<\/button>/);
  assert.match(wp, /<option value="7">Every week<\/option>/);
});

test('manual enquiry: “What they asked” fills the requirements, budget and requested time (item 21)', { timeout: 60000 }, async () => {
  const s = await startServer(ENV);
  try {
    const tok = await owner(s, 'qa3@example.com', 'realestate');
    const r = await s.api('/api/clinic/enquiries', { name: 'Sunita Rao', phone: '9000033333', channel: 'Phone', message: '3BHK in Kokapet, budget 1.2 Cr, site visit Saturday 11 am' }, tok);
    assert.equal(r.status, 200, JSON.stringify(r.d));
    const L = (await s.api('/api/clinic', undefined, tok)).d.flow.leads.find((l) => l.name === 'Sunita Rao');
    assert.ok(L, 'lead created');
    assert.equal(L.req.bhk, 3); assert.deepEqual(L.req.locations, ['Kokapet']); assert.equal(L.req.budget, 12000000);
    assert.match(L.requestedTime, /Saturday 11 am/i);
    assert.ok(L.score > 0 && L.category !== 'cold', `scored from the text: ${L.category} ${L.score}`);
  } finally { await s.stop(); }
});

test('qa-dec8: quick start keeps the industry from the sign-up link', () => {
  const h = fs.readFileSync(new URL('../clinic.html', import.meta.url), 'utf8');
  assert.match(h, /\(ep && ep\.id\)/);
  assert.match(h, /\(p \? inferRole\(p\) : \(\(ep0 && ep0\.id\)/);
});

test('qa-dec8 #5: workflow sends wait for approval unless the owner chose auto', async () => {
  const { decideOutbound } = await import('../lib/workflows.js');
  for (const type of ['send_email', 'send_whatsapp', 'send_sms']) assert.equal(decideOutbound({ type }, { recipient: 'a@b.co', leadPhone: '919876543210' }).action, 'queue');
  const orch = fs.readFileSync(new URL('../lib/orchestrator.js', import.meta.url), 'utf8');
  assert.match(orch, /Adding a lead never sends anything/);
});

test('qa-dec8 #10 #11 #14 #15: advanced model list, small-business apps first, no guessed city, Google returns to the industry page', async () => {
  const h = fs.readFileSync(new URL('../clinic.html', import.meta.url), 'utf8');
  assert.match(h, /Optional, advanced/); assert.match(h, /data-all-models/); assert.match(h, /let allModels = false/);
  assert.match(h, /Add your city/); assert.match(h, /name="city"/);
  assert.match(h, /google\/start\?next=clinic' \+ \(entryPack\(\)/);
  const ix = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(ix, /Apps for your business/); assert.match(ix, /wpApBrowse/); assert.doesNotMatch(ix, /COMPOSIO_API_KEY<\/b>/);
  const { composioApps, SMB_APPS } = await import('../lib/composio.js');
  const cat = ['gmail', 'vercel', 'serpapi', 'whatsapp', 'razorpay', 'firecrawl'].map((slug, i) => ({ slug, name: slug, description: '', categories: [], rank: i, tools: 1 }));
  const r = await composioApps({ load: async () => cat });
  assert.deepEqual(r.smb.map((a) => a.slug), ['gmail', 'whatsapp', 'razorpay']);
  assert.ok(!SMB_APPS.includes('vercel'));
  const ax = fs.readFileSync(new URL('../lib/authx.js', import.meta.url), 'utf8');
  assert.match(ax, /st8\.path/); assert.doesNotMatch(ax, /GOOGLE_CLIENT_SECRET to \.env/);
});

test('qa-dec8 A: quick start keeps typed values after an error; names with digits are guessed', () => {
  const h = fs.readFileSync(new URL('../clinic.html', import.meta.url), 'utf8');
  assert.match(h, /if \(form\) qsVals = \{ \.\.\.f \}/);
  assert.match(h, /v0\.biz != null \? v0\.biz/); assert.match(h, /value="\$\{esc\(v0\.phone/);
  const src = h.slice(h.indexOf('function guessName(p)'), h.indexOf('function guessServices'));
  const R = { clean: (x) => String(x).trim(), bizName: () => ({ ok: true }) };
  const guessName = new Function('R', src + '; return guessName;')(R);
  assert.equal(guessName('S&S Realty 99 is a real estate brokerage in Pune'), 'S&S Realty 99');
});

test('re-test C/E: draft_message puts one draft in Approvals (chat card + page in sync); placeholders refused; "add a lead" never hits the records fast path', { timeout: 120000 }, async () => {
  const s = await startServer(ENV);
  try {
    const tok = await owner(s, 'qa-c@example.com');
    const chat = (m) => s.api('/api/workplace/chat', { message: m }, tok);
    await chat('Add Ravi. ' + mock('add_lead', { name: 'Ravi Kumar', phone: '+91 90000 00002' }));
    const bad = await chat('Draft a WhatsApp confirmation to Ravi. ' + mock('draft_message', { name: 'Ravi Kumar', channel: 'whatsapp', text: 'Hi Ravi, your visit is on [visit date].' }));
    assert.ok(!(bad.d.approvals || []).length, 'placeholder draft is not queued');
    let c = (await s.api('/api/clinic', undefined, tok)).d;
    assert.ok(!c.pending.some((p) => /Ravi/.test(p.title || '')));
    const ok = await chat('Draft a WhatsApp confirmation to Ravi. ' + mock('draft_message', { name: 'Ravi Kumar', channel: 'whatsapp', text: 'Hi Ravi, this confirms your demo on Thursday at 3 pm. Owner' }));
    const card = (ok.d.approvals || []).find((a) => a.status === 'pending'); assert.ok(card, JSON.stringify(ok.d).slice(0, 400));
    c = (await s.api('/api/clinic', undefined, tok)).d;
    const row = c.pending.find((p) => p.approvalId === card.id); assert.ok(row, 'draft is on the Approvals page');
    assert.equal(c.pending.filter((p) => p.approvalId === card.id).length, 1, 'exactly one row');
    // deny in the chat card → gone from the page
    assert.equal((await s.api('/api/agents/approval', { id: card.id, decision: 'reject' }, tok)).status, 200);
    c = (await s.api('/api/clinic', undefined, tok)).d;
    assert.ok(!c.pending.some((p) => p.approvalId === card.id));
    // E: a bad phone is a failure, never answered from the records fast path
    const e = await chat('New enquiry: Sita Rao, phone 12345. Add her as a lead.');
    assert.notEqual(e.d.mode, 'records');
  } finally { await s.stop(); }
});

test('re-test F: Settings › Integrations has no hosting or env-variable notes for customers', () => {
  const h = fs.readFileSync(new URL('../clinic.html', import.meta.url), 'utf8');
  assert.doesNotMatch(h, /This server is serverless/); assert.doesNotMatch(h, /WHATSAPP_QR=off/); assert.doesNotMatch(h, /Gmail without Composio/);
  assert.match(h, /WhatsApp connection is coming soon/);
});

test('item 23: the live run shows who is working before the records are read', { timeout: 60000 }, async () => {
  const be = fs.readFileSync(new URL('../lib/backend.js', import.meta.url), 'utf8');
  const i = be.indexOf("is reading your message"), j = be.indexOf('const lctx = await liveContext(st, who.email, secret);');
  assert.ok(i > 0 && i < j, 'the first step is written before liveContext');
  const s = await startServer(ENV);
  try {
    const tok = await owner(s, 'qa-ttft@example.com');
    await s.api('/api/workplace/chat', { message: 'hello', run_id: 'rttft1abcdef' }, tok);
    const r = (await s.api('/api/agents/run?id=rttft1abcdef', undefined, tok)).d.run;
    assert.ok(r && r.status !== 'running', JSON.stringify(r).slice(0, 200));
  } finally { await s.stop(); }
});

test('re-test B: a real-estate account keeps a non-property ask as "Looking for"', async () => {
  await import('../lib/chief-guard.js');
  const { readAsked } = await import('../lib/flow.js');
  const lead = readAsked({ role: 'realestate', profile: {} }, { name: 'Ravi Kumar', message: 'Wants: Demo of AI agents for IT security. Head of IT, Pharma company, Hyderabad. Free: Thursday 3 pm', req: {} });
  assert.match(String(lead.req.need || ''), /demo of AI agents/i);
  const h = fs.readFileSync(new URL('../clinic.html', import.meta.url), 'utf8');
  assert.match(h, /bits\.unshift\(r\.need \|\| l\.interest\)/);
});

test('re-test F: included-AI Usage rows add up to the total and name the job', () => {
  const h = fs.readFileSync(new URL('../clinic.html', import.meta.url), 'utf8');
  assert.match(h, /Other jobs<\/b>/); assert.match(h, /kb: 'Knowledge search'/); assert.match(h, /chief: 'Chief reply'/);
});
