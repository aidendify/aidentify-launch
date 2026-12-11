import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { startServer, ROOT } from './helpers.mjs';
import { mockLLM } from './mocks.mjs';
import {
  clinicAddCatalogue,
  clinicAddEnquiry,
  clinicBookVisit,
  clinicKnowledge,
  clinicUsage,
  noteClinicAi,
  recoveredOf,
  clinicAfterDecision,
} from '../lib/clinic.js';

const PW = 'Tr1ckyHorse#Blue92';
const ENV = { RATE_LIMIT: 'off', AI_PROVIDER: 'mock', AI_MOCK: 'on', AI_CREDITS: 'on', SAMPLE_DATA: 'off' };

async function req(s, method, p, body, token) {
  const r = await fetch(s.base + p, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: 'Bearer ' + token } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, d: await r.json().catch(() => null) };
}

function makeMemStore() {
  const m = new Map();
  return {
    m,
    get: async (k) => (m.has(k) ? { v: m.get(k) } : null),
    put: async (k, v) => { m.set(k, v); },
  };
}

async function setupDentalOwner(s, email = 'doc@example.com') {
  const sign = await req(s, 'POST', '/api/auth/signup', { email, name: 'Dr. Meera', password: PW });
  assert.equal(sign.status, 200, JSON.stringify(sign.d));
  assert.ok(sign.d.token, 'email signup returns a session token immediately');
  const tok = sign.d.token;
  const prof = await req(s, 'POST', '/api/clinic/profile', {
    biz: 'Pearl Dental Studio',
    locations: ['Hyderabad'],
    services: ['Scaling & Polishing', 'Root Canal'],
    audience: ['Families'],
    offer: 'Free scan',
    final: true,
    role: 'dental',
  }, tok);
  assert.equal(prof.status, 200, JSON.stringify(prof.d));
  const roleRes = await req(s, 'POST', '/api/clinic/role', { role: 'dental' }, tok);
  assert.equal(roleRes.status, 200, JSON.stringify(roleRes.d));
  return tok;
}

test('prelaunch: signup stays signed in & Bot Mode Chief writes sync directly to Dashboard and IST times', async () => {
  const s = await startServer(ENV);
  try {
    const tok = await setupDentalOwner(s, 'chief-sync@example.com');
    const me = await req(s, 'GET', '/api/auth/me', undefined, tok);
    assert.equal(me.status, 200);
    assert.equal(me.d.user.email, 'chief-sync@example.com');

    // Empty new real account should report 0 catalogue items rather than fake/demo items in clinicKnowledge
    const chatBefore = await req(s, 'POST', '/api/workplace/chat', {
      run_id: 'r-check-empty',
      message: 'What treatments are in our catalogue?',
      history: [],
      tz: 'Asia/Kolkata',
    }, tok);
    assert.equal(chatBefore.status, 200, JSON.stringify(chatBefore.d));

    // Exercise Chief tools through clinic helpers + direct workplace check
    const st = makeMemStore();
    const lock = async (_e, fn) => fn();
    const seedClinic = {
      role: 'dental',
      biz: 'Pearl Dental Studio',
      location: 'Hyderabad',
      patients: [],
      enquiries: [],
      appointments: [],
      invoices: [],
      catalogue: [],
      leads: [],
      pending: [],
      posts: [],
      reviews: [],
      summary: { text: 'Initial', at: Date.now() },
    };
    await st.put('as_clinic:sync@example.com', JSON.stringify(seedClinic));

    const catMsg = await clinicAddCatalogue(st, 'sync@example.com', lock, {
      title: 'Zirconia Crown',
      location: 'Crowns',
      price: 12000,
    });
    assert.match(catMsg, /Zirconia Crown/);
    assert.match(catMsg, /12,000/);

    // Lead/enquiry with phone only (no email required)
    const enqMsg = await clinicAddEnquiry(st, 'sync@example.com', lock, {
      name: 'Rohan Kulkarni',
      phone: '9876543210',
      channel: 'WhatsApp',
      message: 'Need Zirconia Crown pricing',
    });
    assert.match(enqMsg, /Rohan Kulkarni/);

    // Book visit with bare IST datetime string -> converted & reported in IST
    const tomorrow = new Date(Date.now() + 86400000);
    const yyyy = tomorrow.getUTCFullYear();
    const mm = String(tomorrow.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(tomorrow.getUTCDate()).padStart(2, '0');
    const bookMsg = await clinicBookVisit(st, 'sync@example.com', lock, {
      name: 'Rohan Kulkarni',
      phone: '9876543210',
      at: `${yyyy}-${mm}-${dd} 17:00`,
      service: 'Zirconia Crown',
    });
    assert.match(bookMsg, /Zirconia Crown/);
    assert.match(bookMsg, /5:00 pm/i);
    assert.match(bookMsg, /12,000/);

    const knowledge = await clinicKnowledge(st, 'sync@example.com');
    assert.match(knowledge, /Catalogue with prices \(live owner-app records\): Zirconia Crown/);
    assert.match(knowledge, /5:00 pm/i);
    assert.match(knowledge, /Asia\/Kolkata/);

    // Orchestrator /api/workplace/chat end-to-end with mockLLM executing clinic_add_catalogue
    let chiefTurn = 0;
    const llm = await mockLLM((info) => {
      if (!info.tools.length) return { text: 'Weekly clinic summary ready.' };
      chiefTurn++;
      assert.ok(info.tools.includes('clinic_add_catalogue'), 'clinic_add_catalogue exposed to Chief');
      assert.ok(info.tools.includes('add_lead'), 'add_lead exposed to Chief');
      assert.ok(info.tools.includes('book_appointment'), 'book_appointment exposed to Chief');
      assert.ok(!info.tools.includes('formfirst_add'), 'FormFirst local tools suppressed for clinic workspaces');
      if (chiefTurn === 1) {
        return { tool: { name: 'clinic_add_catalogue', args: { title: 'Tooth Whitening', price: 6500 } } };
      }
      return { text: 'Added Tooth Whitening at ₹6,500 to Front Desk › Catalogue.' };
    });
    const sAi = await startServer({
      RATE_LIMIT: 'off',
      AI_PROVIDER: 'ollama',
      OLLAMA_BASE_URL: llm.url,
      OLLAMA_MODEL: 'mock-model',
      CLINIC_DEMO_PLATFORM_KEY: '1',
      SAMPLE_DATA: 'off',
    });
    try {
      const tokAi = await setupDentalOwner(sAi, 'ai-sync@example.com');
      const chatRes = await req(sAi, 'POST', '/api/workplace/chat', {
        run_id: 'r-ai-cat',
        message: 'Add Tooth Whitening at 6500 to catalogue',
        history: [],
        tz: 'Asia/Kolkata',
      }, tokAi);
      assert.equal(chatRes.status, 200, JSON.stringify(chatRes.d));
      assert.match(chatRes.d.answer || '', /Tooth Whitening/);
      // Verify the write landed directly in the clinic owner app state (Dashboard sync)
      const dash = await req(sAi, 'GET', '/api/clinic', undefined, tokAi);
      assert.equal(dash.status, 200);
      assert.ok(dash.d.flow.catalogue.some((x) => x.title === 'Tooth Whitening' && x.price === 6500));
    } finally {
      llm.close();
      await sAi.stop();
    }
  } finally {
    await s.stop();
  }
});

test('prelaunch: revenue non-double-counting, stage progression, reminderGate, social draft, and outreach CRM mode', async () => {
  const s = await startServer(ENV);
  try {
    const tok = await setupDentalOwner(s, 'rev@example.com');

    // Add an enquiry via API (name + phone, no email)
    const e1 = await req(s, 'POST', '/api/clinic/enquiries', {
      name: 'Neha Verma',
      phone: '9876501234',
      channel: 'WhatsApp',
      message: 'Whitening',
    }, tok);
    assert.equal(e1.status, 200, JSON.stringify(e1.d));

    const futureIso = new Date(Date.now() + 2 * 86400000).toISOString();
    // Book visit -> lead stage becomes 'visit', fee 3000
    const b1 = await req(s, 'POST', '/api/clinic/appointments', {
      enquiryId: e1.d.enquiry.id,
      at: futureIso,
      service: 'Scaling & Polishing',
      fee: 3000,
    }, tok);
    assert.equal(b1.status, 200, JSON.stringify(b1.d));

    let state = await req(s, 'GET', '/api/clinic', undefined, tok);
    assert.equal(state.d.flow.leads.find((l) => l.name === 'Neha Verma').stage, 'visit');
    const apptId = b1.d.appointment.id;
    const patientId = b1.d.appointment.patientId;

    // Complete visit -> stage becomes 'negotiation'
    const u1 = await req(s, 'POST', '/api/clinic/appointments/update', { id: apptId, status: 'completed' }, tok);
    assert.equal(u1.status, 200, JSON.stringify(u1.d));
    state = await req(s, 'GET', '/api/clinic', undefined, tok);
    assert.equal(state.d.flow.leads.find((l) => l.name === 'Neha Verma').stage, 'negotiation');
    assert.equal(state.d.stats.recovered.bookings, 3000);
    assert.equal(state.d.stats.recovered.total, 3000);

    // Create invoice linked to appointmentId & mark paid -> stage becomes 'won', revenue NOT double-counted (still 3000!)
    const inv = await req(s, 'POST', '/api/clinic/invoices', {
      patientId,
      appointmentId: apptId,
      items: [{ desc: 'Scaling & Polishing', qty: 1, rate: 3000 }],
    }, tok);
    assert.equal(inv.status, 200, JSON.stringify(inv.d));
    const paid = await req(s, 'POST', '/api/clinic/invoices/update', { id: inv.d.invoice.id, status: 'paid' }, tok);
    assert.equal(paid.status, 200, JSON.stringify(paid.d));

    state = await req(s, 'GET', '/api/clinic', undefined, tok);
    assert.equal(state.d.flow.leads.find((l) => l.name === 'Neha Verma').stage, 'won');
    assert.equal(state.d.stats.recovered.invoices, 3000);
    assert.equal(state.d.stats.recovered.bookings, 0);
    assert.equal(state.d.stats.recovered.total, 3000);

    // Also unit check recoveredOf directly for another invoice + appointmentId pair
    const now = Date.now();
    const rec = recoveredOf({
      patients: [{ id: 1, name: 'Test', createdAt: new Date(now).toISOString() }],
      appointments: [{ id: 10, patientId: 1, at: new Date(now).toISOString(), status: 'completed', fee: 5000 }],
      invoices: [{ id: 20, patientId: 1, appointmentId: 10, items: [{ desc: 'Check-up', qty: 1, rate: 5000 }], status: 'paid', paidAt: new Date(now).toISOString() }],
    }, now);
    assert.equal(rec.total, 5000);

    // Queue a followup/review draft for another patient, then ensure payment reminder is NOT blocked by it (category-scoped reminderGate)
    const imp = await req(s, 'POST', '/api/clinic/import', { csv: 'name,phone\nArjun,9876599999' }, tok);
    assert.equal(imp.status, 200, JSON.stringify(imp.d));
    state = await req(s, 'GET', '/api/clinic', undefined, tok);
    const arjun = state.d.patients.find((p) => p.name === 'Arjun');
    assert.ok(arjun);
    const inv2 = await req(s, 'POST', '/api/clinic/invoices', {
      patientId: arjun.id,
      items: [{ desc: 'Root Canal', qty: 1, rate: 8000 }],
    }, tok);
    assert.equal(inv2.status, 200, JSON.stringify(inv2.d));
    const rev = await req(s, 'POST', '/api/clinic/reviews/draft', { patientId: arjun.id }, tok);
    assert.equal(rev.status, 200, JSON.stringify(rev.d));
    const payRem = await req(s, 'POST', '/api/clinic/invoices/remind', { id: inv2.d.invoice.id }, tok);
    assert.equal(payRem.status, 200, JSON.stringify(payRem.d));

    // Social draft uses real catalogue prices (add catalogue item first) and omits DRAFT marker
    const catAdd = await req(s, 'POST', '/api/clinic/catalogue', { title: 'Ceramic Veneer', price: 15500 }, tok);
    assert.equal(catAdd.status, 200, JSON.stringify(catAdd.d));
    const sd = await req(s, 'POST', '/api/clinic/social/draft', { topic: 'Smile makeover offer', platforms: ['Instagram'] }, tok);
    assert.equal(sd.status, 200, JSON.stringify(sd.d));
    assert.doesNotMatch(sd.d.post.text, /\bDRAFT\.?$/i);
    assert.ok(sd.d.post.approvalId);

    // Approving a social post draft (kind: 'post') should succeed without failing "no phone or email on file"
    const appPost = await req(s, 'POST', '/api/agents/approval', {
      id: sd.d.post.approvalId,
      decision: 'approve',
    }, tok);
    assert.equal(appPost.status, 200, JSON.stringify(appPost.d));
    assert.doesNotMatch(JSON.stringify(appPost.d), /no phone or email/i);
    const stMem = makeMemStore();
    await clinicAfterDecision(
      stMem,
      'rev@example.com',
      { id: sd.d.post.approvalId, kind: 'post', status: 'approved', extra: { kind: 'post', postId: sd.d.post.id } },
      async (_e, fn) => fn(),
    );

    // clinicUsage merges 'social' and 'Social Media' entries cleanly
    const usageSt = makeMemStore();
    await noteClinicAi(usageSt, 'u@example.com', { agent: 'social', in: 60, out: 40, cost: 0.001 });
    await noteClinicAi(usageSt, 'u@example.com', { agent: 'Social Media', in: 120, out: 80, cost: 0.002 });
    const uSum = await clinicUsage(usageSt, 'u@example.com', { role: 'dental' });
    const socialRows = uSum.byAgent.filter((r) => r.name === 'Social Media');
    assert.equal(socialRows.length, 1);
    assert.equal(socialRows[0].calls, 2);
    assert.equal(socialRows[0].tokensIn, 180);
    assert.equal(socialRows[0].tokensOut, 120);

    const dash = await req(s, 'GET', '/api/branding', undefined);
    assert.equal(dash.status, 200, 'GET /api/branding on localhost returns 200, never 500');

    // Invoice created via Billing without explicit appointmentId auto-links unbilled matching visit (no double count!)
    const autoAppt = await req(s, 'POST', '/api/clinic/appointments', {
      patientId,
      at: futureIso,
      service: 'Tooth Whitening',
      fee: 2500,
    }, tok);
    assert.equal(autoAppt.status, 200, JSON.stringify(autoAppt.d));
    const autoInv = await req(s, 'POST', '/api/clinic/invoices', {
      patientId,
      items: [{ desc: 'Tooth Whitening', qty: 1, rate: 2500 }],
    }, tok);
    assert.equal(autoInv.status, 200, JSON.stringify(autoInv.d));
    assert.equal(autoInv.d.invoice.appointmentId, autoAppt.d.appointment.id);

    // Outreach draft with audience: 'crm' writes to customers, not businesses
    const crmDraft = await req(s, 'POST', '/api/outreach/draft', {
      audience: 'crm',
      channel: 'whatsapp',
      goal: 'Remind existing patients about 6-month scaling checkup',
      tone: 'warm',
    }, tok);
    assert.equal(crmDraft.status, 200, JSON.stringify(crmDraft.d));
    assert.ok(crmDraft.d.body || crmDraft.d.message);
  } finally {
    await s.stop();
  }
});

test('prelaunch: UI hygiene & Bot Mode sync markers in index.html & clinic.html', () => {
  const clinicHtml = fs.readFileSync(ROOT + '/clinic.html', 'utf8');
  const indexHtml = fs.readFileSync(ROOT + '/index.html', 'utf8');

  // Toast doesn't block clicks on modals
  assert.match(clinicHtml, /\.toast\s*\{[^}]*pointer-events:\s*none/);
  // No raw internal keys / developer copy in customer UI
  assert.doesNotMatch(clinicHtml, /X_CLIENT_ID|LINKEDIN_CLIENT_ID|LINKEDIN_ORG_ID|EKA_CLIENT_ID|GOOGLE_CALENDAR_API_KEY|exact, from OpenRouter/);
  assert.doesNotMatch(clinicHtml, /\/#who/);
  // Direct email signup keeps user signed in instead of signing back out
  assert.match(clinicHtml, /\/api\/auth\/signup[\s\S]{0,240}localStorage\.setItem\('aaas_clinic_token', token\)/);
  // Pluralisation & WhatsApp wording fixes
  assert.match(clinicHtml, /What is the message for\?/);
  assert.match(clinicHtml, /cnt\([^)]*,\s*'unpaid invoice'\)/);
  // Auto-reload hooks on aaas-sync / Bot Mode exit
  assert.match(clinicHtml, /aaas-sync/);

  const themeCss = fs.readFileSync(ROOT + '/dashboard-theme.css', 'utf8');
  assert.match(themeCss, /:root body\.bot-mode \.wp-hd\s*\{[^}]*padding-right:\s*196px/);
  assert.match(indexHtml, /String\(c\.id\)!==String\(id\)/);
  assert.match(indexHtml, /parent\.postMessage\(\{type:'aaas-sync'\},location\.origin\)/);
  assert.match(indexHtml, /type:'as-theme'/);
});
