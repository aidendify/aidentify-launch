// AIdentify v2 small-business team: one workspace per account (as_clinic:<email>).
// Six agents, drafts only. Nothing here sends email, SMS, a paid WhatsApp message, or a payment.
// Review requests and reminders are wa.me links the owner opens. Approving a draft still does not contact anyone.
// Storage stays in the existing agentsphere_kv table. Keys: as_clinic:<email>, as_cform:<token>, as_cusage:<email>, as_cpay:<link id>, as_cpayev:<event id>.
import crypto from 'node:crypto';
import { runAgent, decideApproval } from './orchestrator.js';
import { llmReady, mockOn } from './llm.js';
import { startRun } from './activity.js';
import { HERO, INR_PER_USD, PACKS, AGENT_KEYS, packOf, publicPacks, packPath, hasVisitKit } from './clinic-packs.js';
import { festivalsFor } from './festivals.js';
import { PLANS, pricingPublic, isByokPlan, planLimits } from './pricing.js';
import { ekaConnection, otherConnection, pullEka, rowsFromWebhook, softwareStats, isConnectorSource, EKA_SOURCE, OTHER_SOURCE } from './clinic-connectors.js';
import { visitView, normalizeVisit } from './clinic-visit.js';
import { otherWords } from './clinic-packs.js';
import './onboarding-rules.js';
import { triageInbound, acceptCard, declineCard, noteOutbound, inboxView, knownContact } from './wa-triage.js';
import { waqrLinked, sendToCustomer, waqrRuntime } from './waqr.js'; // shared field rules -> globalThis.OBRules (the page loads the same file)
import * as RE from './flow.js';
import * as EG from './engage.js';
import { socialConnections } from './social.js';
import { readRazorpayWebhook } from './billing.js';
import { upiDeepLink, attachPayment, paymentLinkId } from './clinic-payments.js';
import { waPublic, waEnv, sendDecision, sendTemplate, parseWaWebhook, nextWaStatus, optWord, safeEqual, metaSignature } from './clinic-whatsapp.js';
import { byokSummary, clinicAiBlock, demoPlatformKey, providerList } from './aikeys.js';
import { isEmail, cutFrom } from './text.js';
import './chief-guard.js'; // globalThis.ChiefGuard (phones, lead sources, enquiry reading)

const parse = (s, d) => { try { const v = JSON.parse(s); return v ?? d; } catch { return d; } };
const clip = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const uid = () => crypto.randomBytes(4).toString('hex');
const DAY = 864e5;
const TZ = 'Asia/Kolkata';
export const DEMO_EMAIL = 'demo-clinic@aidentify.local';
export const HIGH_VALUE = 20000;
export const LAPSED_DAYS = 180;
export { HERO, PLANS, INR_PER_USD, publicPacks };
const MAX_ROWS = 2000;
const USE = (email) => 'as_cusage:' + email;

const copyFor = (role) => packOf(role) || PACKS.dental;
// the account's own words: the industry pack, plus the owner's own type for "Other" businesses (a bakery has orders)
const wordsFor = (c) => { const b = copyFor(c && c.role); const ow = c && c.role === 'other' && c.profile && c.profile.businessType ? otherWords(c.profile.businessType) : null; return ow ? { ...b, ...ow } : b; };

export const demoLoginAllowed = () => {
  // Never on the live site: Vercel production hides the sample business even when CLINIC_DEMO=1 (previews and local keep it).
  if (process.env.VERCEL_ENV === 'production') return false;
  if (process.env.CLINIC_DEMO === '0') return false;
  if (process.env.CLINIC_DEMO === '1') return true;
  const hosted = !!process.env.VERCEL || /^(1|true|yes)$/i.test(process.env.HOSTED || '') || process.env.NODE_ENV === 'production';
  return !hosted;
};

const istDate = (ts) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ts));
const addDays = (key, n) => {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};
export function weekRange(now = Date.now()) {
  const key = istDate(now);
  const wd = new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'short' }).format(new Date(now));
  const idx = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }[wd];
  const start = addDays(key, idx === 0 ? -6 : 1 - idx);
  return { start, end: addDays(start, 6) };
}
function pastThisMonth(now) {
  const month = istDate(now).slice(0, 7);
  for (const t of [now - 3 * 3600e3, now - 60e3, now]) {
    if (t <= now && istDate(t).slice(0, 7) === month) return new Date(t).toISOString();
  }
  return new Date(now).toISOString();
}
const istStamp = (key, hour = 11) => {
  const [y, m, d] = key.split('-').map(Number);
  let H = hour - 5, M = 0 - 30, day = d;
  if (M < 0) { M += 60; H -= 1; }
  if (H < 0) { H += 24; day -= 1; }
  return new Date(Date.UTC(y, m - 1, day, H, M, 0)).toISOString();
};
const inDates = (ts, start, end) => { const t = Date.parse(ts); if (!t) return false; const k = istDate(t); return k >= start && k <= end; };
const within = (ts, now, days) => { const t = Date.parse(ts); return Number.isFinite(t) && t <= now + 3600e3 && now - t <= days * DAY; };
const digits = (p) => String(p || '').replace(/\D/g, '');
const money = (n) => '₹' + Number(n || 0).toLocaleString('en-IN');

export function waMe(phone, text) {
  let d = digits(phone);
  if (d.length === 10 && /^[6-9]/.test(d)) d = '91' + d;
  if (d.length < 11 || d.length > 15) return '';
  return 'https://wa.me/' + d + '?text=' + encodeURIComponent(String(text || '').slice(0, 900));
}
export function refCode(p) {
  return crypto.createHash('sha256').update('aaas-ref-v1:' + String((p && p.id) || '') + ':' + digits(p && p.phone)).digest('hex').slice(0, 10);
}
function ensureRef(p) {
  if (!p.ref || !/^[a-f0-9]{10}$/.test(String(p.ref))) p.ref = refCode(p);
  return p.ref;
}
function bookLink(c, code) {
  const path = '/book/' + (c.formToken || '') + (code ? '?ref=' + code : '');
  const base = String(process.env.APP_URL || '').replace(/\/$/, '');
  return base + path;
}
export const TRIAL_DAYS = 14;
export function trialDays() {
  const raw = process.env.CLINIC_TRIAL_DAYS;
  if (raw == null || String(raw).trim() === '') return TRIAL_DAYS;
  const n = Math.floor(Number(raw));
  if (Number.isFinite(n) && n >= 0 && n <= 90) return n;
  return TRIAL_DAYS;
}
export function trialOf(c, now = Date.now(), days = trialDays()) {
  const span = Number.isFinite(days) ? days : TRIAL_DAYS;
  const started = Number(c && c.trialStarted) || 0;
  const plan = (c && c.plan) || '';
  const base = { days: span, plan, noCard: true, sample: false };
  if (!started) return { ...base, daysLeft: span, active: span > 0, expired: span === 0, startedAt: '', endsAt: '' };
  const ends = started + span * DAY;
  const expired = now >= ends;
  const daysLeft = expired ? 0 : Math.max(1, Math.ceil((ends - now) / DAY));
  return { ...base, daysLeft, active: !expired, expired, startedAt: new Date(started).toISOString(), endsAt: new Date(ends).toISOString() };
}
export function assertWritable() {
  return; // a stored expiry stamp does not lock the workspace
}
function sampleOnly(c) {
  const people = (c && c.patients) || [];
  if (!people.length) return false;
  const real = (row) => row && row.demo === false;
  return !people.some(real) && !(c.appointments || []).some(real) && !(c.enquiries || []).some(real) && !(c.invoices || []).some(real);
}

const blank = () => ({
  role: '', demo: false, biz: '', city: '', phone: '', formToken: '', seededAt: 0, plan: '', trialStarted: 0,
  profile: { services: '', prices: '', audience: '', offer: '', upi: '', payLink: '' },
  checklist: { form: false },
  rules: { from: '09:00', to: '20:00', everyDays: 7, cap: 2, ask: true, tone: 'Warm and short, the way you speak to the people you serve' },
  toneExamples: [], payIds: [], payEvents: [], waOpt: {}, waPhones: [], waIds: [],
  paused: {}, patients: [], appointments: [], enquiries: [], drafts: [], posts: [], invoices: [], summary: null,
});

const nid = (list) => list.reduce((m, x) => Math.max(m, Number(x && x.id) || 0), 0) + 1;

function person(role, i) {
  const pack = copyFor(role);
  return pack.people[i];
}

export function buildSeed(role, now = Date.now()) {
  const cpy = copyFor(role);
  const week = weekRange(now);
  const patients = [];
  for (let i = 0; i < 18; i++) {
    const p = person(role, i);
    const when = new Date(now - p.days * DAY).toISOString();
    patients.push({
      id: i + 1, name: p.name, phone: '919000000' + String(i + 1).padStart(3, '0'),
      email: p.name.toLowerCase().replace(/[^a-z]+/g, '.').replace(/^\.|\.$/g, '') + '@example.com',
      lastVisit: when, value: p.value, createdAt: when, demo: true, source: 'Sample import',
    });
  }
  const fromEka = new Set(['Suresh Patil', 'Kavita Joshi', 'Mohammed Ali', 'Vikram Shah']);
  for (const p of patients) {
    if (!fromEka.has(p.name)) continue;
    p.source = 'Eka.care';
    p.connector = 'eka';
    p.externalId = 'eka-demo-' + p.id;
    if (p.name === 'Suresh Patil') p.broughtBack = true;
  }
  for (const p of patients) ensureRef(p);
  const byName = (n) => patients.find((p) => p.name === n);
  const appt = (id, name, dayOffset, hour, service, status, fee) => ({
    id, patientId: byName(name).id, at: istStamp(addDays(week.start, dayOffset), hour), service, status, fee, demo: true, reminder: null,
  });
  const visit = cpy.visitName, clean = cpy.cleanName, rct = cpy.followName;
  const fees = cpy.fees;
  const appointments = [
    appt(1, 'Ananya Reddy', 0, 11, clean, 'booked', fees[0]),
    appt(2, 'Rohan Mehta', 1, 11, rct, 'booked', fees[1]),
    appt(3, 'Fatima Sheikh', 2, 15, visit, 'booked', fees[2]),
    appt(4, 'Karthik Iyer', 3, 10, clean, 'noshow', fees[3]),
    appt(5, 'Sneha Kapoor', 4, 12, visit, 'booked', fees[4]),
    { id: 6, patientId: byName('Divya Nair').id, at: istStamp(istDate(now), 16), service: visit, status: 'completed', fee: fees[5], demo: true, reminder: null },
  ];
  appointments[0].referral = true;
  appointments[0].referredBy = byName('Rohan Mehta').name;
  const enquiries = [0, 1, 2].map((i) => ({
    id: i + 1, name: ['Priya Menon', 'Omar Farooq', 'Shalini Das'][i], phone: '91900000100' + i,
    email: '', channel: ['Website', 'Instagram', 'Phone'][i],
    message: cpy.enquiry,
    status: 'new', at: istStamp(addDays(week.start, i), 9), demo: true, source: 'Sample',
  }));
  enquiries.push({ id: 4, name: 'Old enquiry', phone: '919000001009', email: '', channel: 'Website', message: 'Already closed.', status: 'closed', at: new Date(now - 40 * DAY).toISOString(), demo: true, source: 'Sample' });
  const reviewBody = (name) => `Hi ${name}, thank you for coming to ${cpy.biz}. If you have a minute, a Google review helps other ${cpy.who} find us. DEMO message, nothing is sent from AIdentify.`;
  const recallBody = (name, when) => `Hi ${name}, it has been a while since your last ${cpy.visit} on ${istDate(Date.parse(when))}. Reply here and the desk will book you. DEMO message, nothing is sent from AIdentify.`;
  const suresh = byName('Suresh Patil'), ananya = byName('Ananya Reddy'), vikram = byName('Vikram Shah');
  const drafts = [
    { id: 1, agent: 'recall', kind: 'followup', patientId: suresh.id, title: `Follow-up for ${suresh.name}`, body: recallBody(suresh.name, suresh.lastVisit), waLink: waMe(suresh.phone, recallBody(suresh.name, suresh.lastVisit)), status: 'pending', approvalId: '', at: now - 8 * DAY, demo: true },
    { id: 2, agent: 'reviews', kind: 'review', patientId: ananya.id, title: `Review request for ${ananya.name}`, body: reviewBody(ananya.name), waLink: waMe(ananya.phone, reviewBody(ananya.name)), status: 'pending', approvalId: '', at: now - 1800e3, demo: true },
    { id: 3, agent: 'reviews', kind: 'review', patientId: vikram.id, title: `Review request for ${vikram.name}`, body: reviewBody(vikram.name), waLink: waMe(vikram.phone, reviewBody(vikram.name)), status: 'pending', approvalId: '', at: now - 900e3, demo: true },
  ];
  const posts = [
    { id: 1, at: istStamp(addDays(week.start, 2), 9), text: `DEMO post for ${cpy.biz}: ${cpy.post1}. Not published anywhere.`, status: 'scheduled', approvalId: '', demo: true },
    { id: 2, at: istStamp(addDays(week.start, 5), 9), text: `DEMO post for ${cpy.biz}: ${cpy.post2}. Not published anywhere.`, status: 'scheduled', approvalId: '', demo: true },
  ];
  const paidAt = pastThisMonth(now);
  const invoices = [
    { id: 1, number: 'INV-1001', patientId: ananya.id, items: [{ desc: clean, qty: 1, rate: 12000 }], gst: null, status: 'paid', issuedAt: paidAt, dueAt: paidAt, paidAt, upi: cpy.upi, payLink: cpy.payLink, demo: true },
    { id: 2, number: 'INV-1002', patientId: byName('Rohan Mehta').id, items: [{ desc: rct, qty: 1, rate: 3200 }], gst: null, status: 'paid', issuedAt: paidAt, dueAt: paidAt, paidAt, upi: cpy.upi, payLink: cpy.payLink, demo: true },
    { id: 3, number: 'INV-1003', patientId: byName('Fatima Sheikh').id, items: [{ desc: visit, qty: 1, rate: 1500 }], gst: null, status: 'unpaid', issuedAt: paidAt, dueAt: new Date(now + 7 * DAY).toISOString(), paidAt: '', upi: cpy.upi, payLink: cpy.payLink, demo: true },
    { id: 4, number: 'INV-1004', patientId: byName('Suresh Patil').id, items: [{ desc: 'Earlier ' + visit, qty: 1, rate: 2000 }], gst: null, status: 'unpaid', issuedAt: new Date(now - 40 * DAY).toISOString(), dueAt: new Date(now - 10 * DAY).toISOString(), paidAt: '', upi: cpy.upi, payLink: cpy.payLink, demo: true },
    { id: 5, number: 'INV-1005', patientId: byName('Suresh Patil').id, items: [{ desc: 'Return ' + visit, qty: 1, rate: 4500 }], gst: null, status: 'paid', issuedAt: paidAt, dueAt: paidAt, paidAt, upi: cpy.upi, payLink: cpy.payLink, demo: true },
  ];
  for (const inv of invoices) {
    const link = upiDeepLink({ vpa: inv.upi, name: cpy.biz, amount: invoiceTotal(inv), note: inv.number });
    if (link) inv.payLink = link;
    inv.payMode = 'demo';
    inv.payId = 'demo_' + inv.number.replace(/[^A-Za-z0-9]/g, '');
  }
  const weeklyBody = weeklySummaryText({ biz: cpy.biz, appointments, invoices, patients }, now);
  drafts.push({ id: 4, agent: 'insights', kind: 'weekly', patientId: null, title: 'Weekly WhatsApp summary', body: weeklyBody, waLink: waMe(cpy.phone, weeklyBody), status: 'pending', approvalId: '', at: now - 600e3, demo: true });
  return {
    ...blank(), role: cpy.id, demo: true, biz: cpy.biz, city: cpy.city, phone: cpy.phone,
    profile: { services: cpy.services, prices: cpy.prices, audience: cpy.audience, offer: cpy.offer, upi: cpy.upi, payLink: cpy.payLink },
    formToken: crypto.randomBytes(16).toString('hex'), seededAt: now, patients, appointments, enquiries, drafts, posts, invoices,
    rules: { ...blank().rules, tone: cpy.tone }, paused: {},
  };
}

// High-value bar depends on the role: dental bills are thousands of rupees, property values are lakhs.
export function isHighValue(p, role) {
  const bar = (copyFor(role).highValue) || HIGH_VALUE;
  return Number(p.value) >= bar;
}
export function isLapsed(p, now = Date.now()) {
  const t = Date.parse(p.lastVisit || '');
  if (!t) return false;
  return !within(p.lastVisit, now, LAPSED_DAYS);
}

export function invoiceTotal(inv) {
  const sub = (inv.items || []).reduce((s, it) => s + (Number(it.qty) || 0) * (Number(it.rate) || 0), 0);
  const gst = inv.gst == null || inv.gst === '' ? null : Number(inv.gst);
  const net = Math.max(0, sub - (Number(inv.discount) || 0)); // an offer / coupon comes off before GST
  const tax = gst == null || !Number.isFinite(gst) ? 0 : Math.round(net * gst) / 100;
  return Math.round((net + tax) * 100) / 100;
}
export function invoiceState(inv, now = Date.now()) {
  if (inv.status === 'paid') return 'paid';
  const due = Date.parse(inv.dueAt || '');
  if (due && due < now) return 'overdue';
  return 'unpaid';
}
function invoiceLines(c, inv) {
  const p = (c.patients || []).find((x) => x.id === inv.patientId);
  const sub = (inv.items || []).reduce((s, it) => s + (Number(it.qty) || 0) * (Number(it.rate) || 0), 0);
  const total = invoiceTotal(inv);
  const gst = inv.gst == null || inv.gst === '' ? null : Number(inv.gst);
  const lines = [
    c.biz || 'AIdentify',
    c.city || '',
    'Invoice ' + (inv.number || ''),
    'To: ' + (p ? p.name : 'Customer'),
    'Status: ' + invoiceState(inv),
    c.profile && c.profile.gstin ? 'GSTIN: ' + c.profile.gstin : '',
    'GST: ' + (gst == null ? 'not applied' + (c.profile && c.profile.gstin ? '' : ' (no GSTIN on file)') : gst + '%'),
  ];
  for (const it of inv.items || []) lines.push(`${it.desc}  x${it.qty}  ₹${Number(it.rate) || 0}`);
  lines.push('Subtotal ₹' + sub);
  const disc = Number(inv.discount) || 0;
  if (disc) lines.push('Discount' + (inv.offer ? ' (' + inv.offer + ')' : '') + ' -₹' + disc);
  if (gst != null) lines.push('GST ₹' + Math.round((total - (sub - disc)) * 100) / 100);
  lines.push('Total ₹' + total);
  if (inv.upi) lines.push('UPI: ' + inv.upi);
  if (inv.payLink) lines.push('Payment link: ' + inv.payLink);
  lines.push('Manual invoice. AIdentify does not collect this payment.');
  if (inv.demo) lines.push('DEMO invoice. Not a real bill.');
  return lines.filter(Boolean);
}
export function invoicePdf(lines) {
  const esc = (s) => String(s).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
  const body = lines.slice(0, 40).map((line, i) => `BT /F1 12 Tf 48 ${780 - i * 18} Td (${esc(line).slice(0, 110)}) Tj ET`).join('\n');
  const objects = [];
  const add = (s) => { objects.push(s); return objects.length; };
  add('<< /Type /Catalog /Pages 2 0 R >>');
  add('<< /Type /Pages /Count 1 /Kids [3 0 R] >>');
  add('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>');
  add(`<< /Length ${body.length} >>\nstream\n${body}\nendstream`);
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  let pdf = '%PDF-1.4\n', offsets = [0];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) pdf += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
  pdf += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(pdf, 'latin1');
}

export function statsOf(c, now = Date.now()) {
  const week = weekRange(now), month = istDate(now).slice(0, 7);
  const ap = c.appointments || [], en = c.enquiries || [], pts = c.patients || [];
  const inWeek = (a) => inDates(a.at, week.start, week.end);
  const inMonth = (a) => { const t = Date.parse(a.at); return t && istDate(t).slice(0, 7) === month; };
  const bookingsWeek = ap.filter((a) => inWeek(a) && (a.status === 'booked' || a.status === 'completed')).length;
  const noshows = ap.filter((a) => inWeek(a) && a.status === 'noshow').length;
  const revenue = (c.invoices || []).filter((inv) => inv.status === 'paid' && inMonth({ at: inv.paidAt || inv.issuedAt })).reduce((s, inv) => s + invoiceTotal(inv), 0);
  const invoiceOpen = (c.invoices || []).filter((inv) => invoiceState(inv, now) !== 'paid').length;
  const last2 = pts.filter((p) => within(p.createdAt, now, 62) || within(p.lastVisit, now, 62));
  const recalls = pts.filter((p) => isLapsed(p, now));
  const reviews = (c.drafts || []).filter((d) => d.kind === 'review' && d.status !== 'rejected').length;
  const posts = (c.posts || []).filter((p) => p.status === 'scheduled').length;
  const referralBookings = ap.filter((a) => a.referral && (a.status === 'booked' || a.status === 'completed')).length;
  const recovered = recoveredOf(c, now);
  return {
    enquiriesWeek: en.filter((e) => inDates(e.at, week.start, week.end)).length,
    enquiriesOpen: en.filter((e) => e.status === 'new').length,
    bookingsWeek, noshows, recallsDue: recalls.length, reviews, posts, revenue, referralBookings,
    patientsLast2Months: last2.length, patientsTotal: pts.length,
    invoicesOpen: invoiceOpen,
    highValue: pts.filter((p) => isHighValue(p, c.role)).length,
    recovered,
    weekStart: week.start, weekEnd: week.end, month,
    last2Names: last2.map((p) => p.name),
    ...softwareStats(pts, c.invoices || [], (inv) => inMonth({ at: inv.paidAt || inv.issuedAt }), invoiceTotal),
  };
}

export function answerQuestion(q, c, now = Date.now()) {
  const s = statsOf(c, now), cpy = wordsFor(c), who = cpy.who, ql = String(q || '').toLowerCase();
  const countish = /how many|number of|count|total/.test(ql);
  const aboutWho = ql.includes(who) || ql.includes(cpy.whoSingular) || /patient|lead|client|member|student|customer/.test(ql);
  if (countish && aboutWho && /2 month|two month|60 day|last 2/.test(ql)) return `There are ${s.patientsLast2Months} ${who} in the last 2 months, counted from this account’s records.`;
  if (countish && aboutWho && /week/.test(ql)) return `There are ${cnt(s.enquiriesWeek, 'enquiry')} this week, and ${s.patientsLast2Months} ${who} in the last 2 months, counted from this account’s records.`;
  if (countish && aboutWho) return `There are ${s.patientsTotal} ${who} on file, and ${s.patientsLast2Months} in the last 2 months, counted from this account’s records.`;
  if (/no-show|noshow|missed|absen|cancel/.test(ql)) return `${cpy.noshow} this week: ${s.noshows}, counted from this account’s records.`;
  if (/revenue|profit|pipeline|making|paid|invoice/.test(ql)) return `Paid invoices this month come to ${money(s.revenue)}, counted from invoices marked paid in this account.`;
  if (/recall|lapsed|gone cold|gone quiet|follow-up/.test(ql)) return `${cpy.recall}: ${s.recallsDue}, counted from this account’s records.`;
  if (/enquir/.test(ql)) return `${cnt(s.enquiriesWeek, 'enquiry')} this week, ${s.enquiriesOpen} still open, counted from this account’s records.`;
  if (/book|appointment|site visit|session|visit|order|class/.test(ql)) return `${cpy.booking}: ${s.bookingsWeek}, counted from this account’s records.`;
  return '';
}

// "3 site visits booked today", "1 booking today" (never "bookings booked")
const plWord = (w, n) => globalThis.ChiefGuard.pluralWord(w, n);
const cnt = (n, w, many) => globalThis.ChiefGuard.countOf(n, w, many); // COS-19 b
const bookedToday = (visit, n) => { const v = String(visit || 'appointment'); return /book/i.test(v) ? `${n} ${plWord(v, n)} today` : `${n} ${plWord(v, n)} booked today`; };
export function chiefBrief(c, now = Date.now()) {
  const s = statsOf(c, now);
  const pending = (c.drafts || []).filter((d) => d.status === 'pending').length;
  const today = istDate(now);
  const appointmentsToday = (c.appointments || []).filter((a) => a.status === 'booked' && istDate(Date.parse(a.at)) === today).length;
  const openInv = (c.invoices || []).filter((inv) => invoiceState(inv, now) !== 'paid');
  const dueInr = openInv.reduce((n, inv) => n + invoiceTotal(inv), 0);
  const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', hourCycle: 'h23' }).format(now));
  const hello = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const opener = `${hello}. I’m Chief. At ${c.biz || 'this business'} today: ${cnt(s.enquiriesOpen, 'open enquiry')}, ${cnt(pending, 'draft')} waiting for approval, and ${money(dueInr)} unpaid on ${cnt(openInv.length, 'invoice')}. ${bookedToday(wordsFor(c).visit, appointmentsToday)}. Ask me about the records. Nothing is sent until you approve a draft.`;
  return { name: 'Chief', opener, pending, paymentsDue: openInv.length, paymentsDueInr: dueInr, appointmentsToday, enquiriesOpen: s.enquiriesOpen };
}

function digest(c, now) {
  const s = statsOf(c, now), cpy = wordsFor(c), who = cpy.who;
  const lines = [
    `Snapshot for ${c.biz}. Sample rows are marked demo.`,
    ...((c.skills || []).length ? ['Owner\'s saved skills (follow them): ' + c.skills.map((k) => `${k.name}: ${k.text}`).join(' | ')] : []),
    `${who} in the last 2 months: ${s.patientsLast2Months}. Names: ${s.last2Names.join(', ') || 'none'}.`,
    `${who} on file: ${s.patientsTotal}. ${cpy.recall}: ${s.recallsDue}. High-value: ${s.highValue}.`,
    `Enquiries this week: ${s.enquiriesWeek} (${s.enquiriesOpen} open). ${cpy.booking}: ${s.bookingsWeek}. ${cpy.noshow} this week: ${s.noshows}.`,
    `Review requests on file: ${s.reviews}. Posts scheduled: ${s.posts}. Estimated revenue this month: ${money(s.revenue)}.`,
  ];
  for (const p of (c.patients || []).slice(0, 40)) lines.push(`${copyFor(c.role).whoSingular}: ${p.name}, phone ${p.phone}, last ${copyFor(c.role).visit} ${p.lastVisit ? istDate(Date.parse(p.lastVisit)) : 'unknown'}, value ${p.value}${p.demo ? ', DEMO' : ''}.`);
  return lines.join('\n');
}

// Chief's knowledge base: what this business is and sells, in plain lines, so every AI answer and draft uses the
// owner's real services, prices, offers, contact details, catalogue, saved skills and current numbers.
export async function clinicKnowledge(st, email, now = Date.now()) {
  const c = await load(st, email); if (!c || !c.role) return '';
  const P = c.profile || {}, cpy = copyFor(c.role), R = globalThis.OBRules;
  const type = c.role === 'other' && P.businessType ? P.businessType : cpy.title;
  const cat = (c.catalogue || []).filter((x) => x.status !== 'sold').slice(0, 40);
  const lines = [
    '## Business knowledge (from the owner app, use it in every answer and draft; never invent prices or services)',
    `Business: ${c.biz}, ${type}${c.city ? ', ' + c.city : ''}.${P.address ? ' Address: ' + P.address + '.' : ''}${c.phone ? ' Phone: ' + c.phone + '.' : ''}${P.contactEmail ? ' Email: ' + P.contactEmail + '.' : ''}${P.website ? ' Website: ' + P.website + '.' : ''}`,
    P.services ? 'Services: ' + R.split(P.services).join(', ') + '.' : '',
    cat.length ? 'Catalogue with prices: ' + cat.map((x) => `${x.title}${x.location ? ' (' + x.location + ')' : ''} ${money(x.price)}${x.status === 'hold' ? ' [paused]' : ''}`).join('; ') + '.' : '',
    P.offer ? 'Offers: ' + R.split(P.offer).join(', ') + '.' : '',
    P.audience ? 'Customers we serve: ' + R.split(P.audience).join(', ') + '.' : '',
    P.upi ? 'Payments: UPI ' + P.upi + '.' : '',
    (c.skills || []).length ? 'Owner’s standing instructions (always follow): ' + c.skills.map((k) => `${k.name}: ${k.text}`).join(' | ') : '',
  ].filter(Boolean);
  const s = statsOf(c, now), open = (c.drafts || []).filter((d) => d.status === 'pending').length, unpaid = (c.invoices || []).filter((i) => invoiceState(i, now) !== 'paid');
  lines.push(`Right now: ${(c.patients || []).length} ${cpy.who} on file; ${cnt(s.enquiriesOpen, 'open enquiry')}; ${cnt(s.bookingsWeek, cpy.visit)} this week; ${cnt(open, 'draft')} waiting for approval; ${cnt(unpaid.length, 'unpaid invoice')} worth ${money(unpaid.reduce((t, i) => t + invoiceTotal(i), 0))}; paid this month ${money(s.revenue)}.`);
  if (c.leads && c.leads.length) { const f = RE.flowView(c, now).report; lines.push(`Lead pipeline: ${f.open} open (${f.hot} hot, ${f.warm} warm, ${f.cold} cold), ${f.dueToday} due for follow-up, ${f.won} won.`); }
  return lines.join('\n');
}
const baseSummary = (c, s) => { const cpy = wordsFor(c); return `Week of ${s.weekStart} for ${c.biz}${c.demo ? ' (sample data)' : ''}. ${s.bookingsWeek} ${plWord(cpy.visit || 'booking', s.bookingsWeek)} this week, ${s.noshows} ${String(cpy.noshow || 'missed').toLowerCase()}, ${cnt(s.enquiriesWeek, 'enquiry')} (${s.enquiriesOpen} still open). ${cpy.recall}: ${s.recallsDue}. ${cnt(s.reviews, 'review request')}. ${cnt(s.posts, 'post')} on the calendar. Paid invoices this month: ${money(s.revenue)}.`; };

const REMINDER_KINDS = new Set(['reminder', 'followup', 'payment']);
export function rulesOf(c) {
  const base = blank().rules;
  const r = { ...base, ...((c && c.rules) || {}) };
  const every = Math.round(Number(r.everyDays));
  const cap = Math.round(Number(r.cap));
  const time = (v, fb) => (/^\d{2}:\d{2}$/.test(String(v || '')) ? String(v) : fb);
  return {
    from: time(r.from, base.from), to: time(r.to, base.to),
    everyDays: every >= 1 && every <= 30 ? every : base.everyDays,
    cap: cap >= 1 && cap <= 10 ? cap : base.cap,
    ask: r.ask !== false, tone: clip(r.tone || base.tone, 240),
  };
}
function reminderGate(c, patientId, now) {
  const rules = rulesOf(c);
  const mine = (c.drafts || []).filter((d) => d.patientId === patientId && REMINDER_KINDS.has(d.kind) && d.status !== 'rejected');
  const recent = mine.filter((d) => now - (d.at || 0) < 7 * DAY);
  if (recent.length >= rules.cap) throw new Error('Cap is ' + rules.cap + ' reminders per person in 7 days. Change it in Settings. Nothing was sent.');
  const last = mine.reduce((m, d) => Math.max(m, d.at || 0), 0);
  if (last && now - last < rules.everyDays * DAY) throw new Error('This business reminds at most every ' + rules.everyDays + ' days. The last note is still inside that gap. Nothing was sent.');
  return rules;
}
export function shapeWithTone(c, agent, name, fallback, kind) {
  const ex = (c.toneExamples || []).find((e) => e && e.agent === agent && e.after && (!kind || !e.kind || e.kind === kind));
  if (!ex) return fallback;
  let text = ex.after;
  if (ex.name && name && ex.name !== name) text = text.split(ex.name).join(name);
  return clip(text, 4000);
}
function rememberTone(c, d, before, after, name) {
  if (!before || !after || before === after) return;
  c.toneExamples = Array.isArray(c.toneExamples) ? c.toneExamples : [];
  c.toneExamples.unshift({ at: Date.now(), agent: d.agent || '', kind: d.kind || '', name: name || '', before: clip(before, 500), after: clip(after, 500) });
  c.toneExamples = c.toneExamples.slice(0, 12);
}
function toneHint(c) {
  const rows = (c.toneExamples || []).slice(0, 4);
  // Skills: standing instructions the owner saved for the team ("Always mention free parking").
  const skills = (c.skills || []).slice(0, 12).map((k) => `- ${k.name}: ${k.text}`).join('\n');
  const skillText = skills ? '\nFollow the owner\'s saved skills:\n' + skills : '';
  if (!rows.length) return skillText;
  return ' Match the owner\'s edits. Examples:\n' + rows.map((e) => `They changed "${e.before}" to "${e.after}".`).join('\n') + skillText;
}

const SAMPLE_RUNS = [
  { agent: 'front', in: 18400, out: 2100 },
  { agent: 'recall', in: 16220, out: 1860 },
  { agent: 'reviews', in: 14110, out: 1640 },
  { agent: 'social', in: 20150, out: 2480 },
  { agent: 'insights', in: 22340, out: 2710 },
  { agent: 'billing', in: 12080, out: 1390 },
];
const sampleCost = (r) => ((Number(r.in) || 0) * 3 + (Number(r.out) || 0) * 15) / 1e6;
export function sampleRuns(now = Date.now()) {
  return SAMPLE_RUNS.map((r, i) => ({ ...r, at: now - (i + 1) * 3600e3, source: 'sample', costUsd: sampleCost(r) }));
}
export function recoveredOf(c, now = Date.now()) {
  const month = istDate(now).slice(0, 7);
  const inMonth = (ts) => { const t = Date.parse(ts || ''); return !!(t && istDate(t).slice(0, 7) === month); };
  const visits = (c.appointments || []).filter((a) => a && inMonth(a.at) && (a.status === 'booked' || a.status === 'completed'));
  const fee = (a) => Math.max(0, Number(a.fee) || 0);
  const referrals = visits.filter((a) => a.referral).reduce((s, a) => s + fee(a), 0);
  const bookings = visits.filter((a) => !a.referral).reduce((s, a) => s + fee(a), 0);
  const paid = (c.invoices || []).filter((inv) => inv && inv.status === 'paid' && inMonth(inv.paidAt || inv.issuedAt));
  const backIds = new Set((c.patients || []).filter((p) => p && p.broughtBack).map((p) => p.id));
  const reactivated = paid.filter((inv) => backIds.has(inv.patientId)).reduce((s, inv) => s + invoiceTotal(inv), 0);
  const invoices = paid.filter((inv) => !backIds.has(inv.patientId)).reduce((s, inv) => s + invoiceTotal(inv), 0);
  const total = Math.round((bookings + referrals + reactivated + invoices) * 100) / 100;
  return {
    total, bookings, referrals, reactivated, invoices, month,
    method: 'Bookings are visit fees this month, apart from referral visits. Referrals are fees on visits booked from a forwarded link. Reactivated is paid invoices this month for people a follow-up brought back. Paid invoices are the rest of this month’s paid invoices, so a rupee is counted once.',
  };
}
export function weeklySummaryText(c, now = Date.now()) {
  const rec = recoveredOf(c, now);
  const week = weekRange(now);
  return `Week of ${week.start} for ${c.biz}. ₹ recovered this month: ${money(rec.total)}. Bookings ${money(rec.bookings)}. Reactivated ${money(rec.reactivated)}. Referrals ${money(rec.referrals)}. Paid invoices ${money(rec.invoices)}. Forward this on WhatsApp. Nothing is sent until you approve it.`;
}
export function forecastOf(c, now = Date.now()) {
  const days = 28, span = 30, since = now - days * DAY;
  const inWindow = (ts) => { const t = Date.parse(ts || ''); return Number.isFinite(t) && t >= since && t <= now + 36e5; };
  const bookingsBase = (c.appointments || []).filter((a) => inWindow(a.at) && (a.status === 'booked' || a.status === 'completed')).length;
  const billed = (c.invoices || []).filter((inv) => inWindow(inv.issuedAt));
  const paid = (c.invoices || []).filter((inv) => inv.status === 'paid' && inWindow(inv.paidAt || inv.issuedAt));
  const revenueBase = billed.reduce((s, inv) => s + invoiceTotal(inv), 0);
  const collectionsBase = paid.reduce((s, inv) => s + invoiceTotal(inv), 0);
  const scale = span / days;
  return {
    days, span,
    bookings: Math.round(bookingsBase * scale),
    revenue: Math.round(revenueBase * scale),
    collections: Math.round(collectionsBase * scale),
    bookingsBase, revenueBase, collectionsBase,
    method: 'Next month is the last 28 days on file, scaled to 30 days (30/28). Bookings count visits marked booked or completed. Revenue is invoices issued in that window. Collections are invoices marked paid. It is a straight scale, not a seasonal model, and it is not a promise.',
  };
}

const MAX_INVOICE = 1e8, MAX_QTY = 1000; // ₹10 crore per invoice; stops typos like ₹12,00,00,00,00,000
function cleanItems(items) {
  const list = Array.isArray(items) ? items : [];
  const out = [];
  for (const it of list.slice(0, 12)) {
    const desc = clip(it && (it.desc || it.description), 120);
    const qty = Math.max(0, Number(it && it.qty) || 0);
    const rate = Math.max(0, Number(it && it.rate) || 0);
    if (!desc || !qty) continue;
    if (qty > MAX_QTY || !Number.isInteger(qty)) throw new Error('Quantity must be a whole number up to ' + MAX_QTY + '.');
    if (rate > MAX_INVOICE) throw new Error('The rate is too large. One invoice can be up to ₹10,00,00,000 (10 crore).');
    out.push({ desc, qty, rate });
  }
  if (!out.length) throw new Error('Add at least one line with a description, a quantity and a rate.');
  return out;
}
const monthKey = (ts = Date.now()) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit' }).format(new Date(ts));
function agentTitle(role, key) {
  if (!key) return 'Agent';
  if (key === 'Chief of Staff' || key === 'chief') return 'Chief';
  const hit = copyFor(role).agents.find((a) => a.key === key || a.name === key);
  return hit ? hit.name : String(key);
}
function presentRun(role, r) {
  const costUsd = typeof r.costUsd === 'number' ? r.costUsd : sampleCost(r);
  return {
    at: r.at, agent: r.agent, name: agentTitle(role, r.agent), source: r.source || 'model',
    tokensIn: r.in || 0, tokensOut: r.out || 0, tokens: (r.in || 0) + (r.out || 0),
    costUsd: Math.round(costUsd * 1e6) / 1e6, costInr: Math.round(costUsd * INR_PER_USD * 100) / 100, model: r.model || '', exact: !!r.exact,
  };
}
// What the provider itself says this key has spent. OpenRouter reports it for the key; other providers do not.
async function providerSpend(st, email, secret) {
  try {
    const { getByok } = await import('./aikeys.js');
    const k = await getByok(st, email, secret);
    if (!k) return { available: false, reason: 'no_key' };
    if (k.provider !== 'openrouter') return { available: false, reason: 'not_reported', provider: k.provider };
    if (/mock/.test(k.key)) return { available: false, reason: 'test_key', provider: 'openrouter' };
    const r = await fetch('https://openrouter.ai/api/v1/key', { headers: { authorization: 'Bearer ' + k.key }, signal: AbortSignal.timeout(8000) });
    if (!r.ok) return { available: false, reason: 'provider_' + r.status, provider: 'openrouter' };
    const d = ((await r.json()) || {}).data || {};
    const n = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 1e6) / 1e6 : null);
    return { available: true, provider: 'openrouter', usedUsd: n(d.usage), usedInr: n(d.usage) == null ? null : Math.round(d.usage * INR_PER_USD * 100) / 100,
      todayUsd: n(d.usage_daily), weekUsd: n(d.usage_weekly), monthUsd: n(d.usage_monthly), limitUsd: n(d.limit), remainingUsd: n(d.limit_remaining), freeTier: !!d.is_free_tier, at: new Date().toISOString() };
  } catch (e) { return { available: false, reason: 'unreachable', provider: 'openrouter' }; }
}
export async function ensureSampleRuns(st, email) {
  const key = USE(email);
  const all = parse((await st.get(key))?.v, null) || { months: {}, runs: [] };
  if ((all.runs || []).some((r) => r && r.source === 'sample')) return all;
  const samples = sampleRuns();
  all.runs = [...samples, ...(all.runs || [])].slice(0, 40);
  await st.put(key, JSON.stringify(all), Date.now());
  return all;
}
export async function noteClinicAi(st, email, u) {
  if (!st || !email || !u) return;
  const month = monthKey();
  const key = USE(email);
  const cost = typeof u.cost === 'number' ? u.cost : ((Number(u.in) || 0) * 3 + (Number(u.out) || 0) * 15) / 1e6;
  const apply = (cur) => {
    const all = parse(cur, null) || { months: {}, runs: [] };
    const m = { calls: 0, in: 0, out: 0, costUsd: 0, ...(all.months[month] || {}) };
    m.calls += 1; m.in += Number(u.in) || 0; m.out += Number(u.out) || 0; m.costUsd += cost;
    all.months[month] = m;
    const keys = Object.keys(all.months).sort((a, b) => a.localeCompare(b));
    for (const k of keys.slice(0, -18)) delete all.months[k];
    { // every call is listed; a call with no agent label is Chief answering the owner
      all.runs = Array.isArray(all.runs) ? all.runs : [];
      all.runs.unshift({ at: Date.now(), agent: clip(u.agent || 'chief', 80), model: clip(u.model || '', 80), in: Number(u.in) || 0, out: Number(u.out) || 0, costUsd: cost, exact: typeof u.cost === 'number', source: 'model' });
      const samples = all.runs.filter((r) => r && r.source === 'sample');
      const logged = all.runs.filter((r) => r && r.source !== 'sample').slice(0, 40);
      all.runs = [...samples, ...logged].slice(0, 48);
    }
    return JSON.stringify(all);
  };
  try {
    if (st.update) await st.update(key, apply);
    else await st.put(key, apply((await st.get(key))?.v), Date.now());
  } catch { /* a usage row must not fail the owner's request */ }
}
export async function clinicUsage(st, email, clinic, aiKey) {
  const month = monthKey();
  const keyCard = aiKey || { source: 'platform', billedTo: 'platform key' };
  const all = parse((await st.get(USE(email)))?.v, null) || { months: {}, runs: [] };
  const m = all.months[month] || { calls: 0, in: 0, out: 0, costUsd: 0 };
  const role = clinic && clinic.role;
  const demo = !!(clinic && clinic.demo);
  let runs = Array.isArray(all.runs) ? all.runs.slice() : [];
  if (demo && !runs.some((r) => r && r.source === 'sample')) runs = [...sampleRuns(), ...runs];
  if (!demo) runs = runs.filter((r) => r && r.source !== 'sample');
  const shown = runs.slice(0, 48).map((r) => presentRun(role, r));
  const byAgent = [];
  for (const r of shown) {
    let row = byAgent.find((x) => x.agent === r.agent);
    if (!row) { row = { agent: r.agent, name: r.name, calls: 0, tokensIn: 0, tokensOut: 0, costInr: 0 }; byAgent.push(row); }
    row.calls += 1; row.tokensIn += r.tokensIn; row.tokensOut += r.tokensOut; row.costInr = Math.round((row.costInr + r.costInr) * 100) / 100;
  }
  // totals come from the month's counters (every call), not only the rows listed below
  const real = !demo || (m.calls || 0) > 0;
  const tokensIn = real ? (m.in || 0) : shown.reduce((s, r) => s + r.tokensIn, 0);
  const tokensOut = real ? (m.out || 0) : shown.reduce((s, r) => s + r.tokensOut, 0);
  const costUsd = real ? (Number(m.costUsd) || 0) : shown.reduce((s, r) => s + r.costUsd, 0);
  const loggedUsd = Math.round((Number(m.costUsd) || 0) * 1e6) / 1e6;
  return {
    month, calls: m.calls || 0, loggedTokensIn: m.in || 0, loggedTokensOut: m.out || 0,
    tokensIn, tokensOut, tokens: tokensIn + tokensOut,
    costUsd: Math.round(costUsd * 1e6) / 1e6, costInr: Math.round(costUsd * INR_PER_USD * 100) / 100,
    loggedCostUsd: loggedUsd, loggedCostInr: Math.round(loggedUsd * INR_PER_USD * 100) / 100,
    inrPerUsd: INR_PER_USD, runs: shown, byAgent, sample: demo && shown.some((r) => r.source === 'sample'),
    billedTo: keyCard.label || keyCard.billedTo || '',
    aiKey: { source: keyCard.source || 'none', provider: keyCard.provider || '', name: keyCard.name || '', hint: keyCard.hint || '', model: keyCard.model || '', label: keyCard.label || '' },
    note: (demo ? 'Sample runs are recorded numbers for this demo, not a live bill. ' : '') + 'Token counts are informational. Rupees use ₹' + INR_PER_USD + ' per US dollar, a fixed estimate, not a live rate.' + (keyCard.label ? ' ' + keyCard.label + '.' : ''),
  };
}

async function presentClinic(st, email, c, now, extras = {}, secret) {
  const aiKey = await byokSummary(st, email, secret);
  const v = view(c, now, extras), wa = waqrLinked(email);
  let gmail = false; try { const conns = parse((await st.get('as_conn:' + email))?.v, {}) || {}; gmail = !!conns.gmail; } catch { gmail = false; }
  // each pending draft says where approving it will send it, so the owner is never surprised
  v.drafts = (v.drafts || []).map((d) => {
    if (d.internal) return { ...d, dest: { channel: gmail ? 'email' : wa && c.phone ? 'whatsapp' : 'manual', to: gmail ? ((c.profile && (c.profile.frontDeskEmail || c.profile.contactEmail)) || email) : c.phone || '' } };
    const r = recipientOf(c, d), waOk = !!(r.phone && wa && !c.demo && !d.demo), mailOk = !!(r.mail && gmail && !c.demo && !d.demo);
    return { ...d, dest: { channel: waOk ? 'whatsapp' : mailOk ? 'email' : 'manual', phone: r.phone, email: r.mail, name: r.name } };
  });
  try { // QA 8 Dec 2026 (item 3): ONE approvals list. Anything waiting in the queue that is not an owner-app draft (Chief, Bot Mode,
    // any agent, dashboard buttons) is shown on the Approvals page too, and deciding it here decides it everywhere.
    const linked = new Set([...(c.drafts || []).map((d) => d.approvalId), ...(c.posts || []).map((p) => p.approvalId), ...(c.appointments || []).map((a) => a.reminder && a.reminder.approvalId), ...(c.invoices || []).map((i) => i.reminder && i.reminder.approvalId)].filter(Boolean));
    const queue = parse((await st.get('as_appr:' + email))?.v, []) || [];
    const ext = queue.filter((a) => a && a.status === 'pending' && !linked.has(a.id)).map((a) => ({ id: 'ap:' + a.id, approvalId: a.id, ext: true, kind: a.kind || 'action', title: a.summary || 'Waiting for your approval', body: String(a.kind === 'email' ? a.body : a.kind === 'social' ? a.text : a.request || '').slice(0, 6000), to: a.to || '', subject: a.subject || '', status: 'pending', at: a.at || 0, agent: 'chief', editable: ['email', 'social', 'draft'].includes(a.kind || 'draft') }));
    v.pending = [...(v.pending || []), ...ext].sort((x, y) => (Number(y.at) || Date.parse(y.at) || 0) - (Number(x.at) || Date.parse(x.at) || 0));
  } catch (e) { console.error('approvals merge', e.message); }
  const sc = await socialConnections(st, email).catch(() => ({}));
  if (Object.keys(sc).length && !c.demo) EG.registerEngage(st, email).catch(() => {});
  const xb = await import('./xbrowser.js').then((m) => m.xBrowserState(st, email)).catch(() => null);
  // Business hours: Settings, Front Desk, the website, or hours parsed from the Address. The booking form always
  // shows these as editable; 09:00–19:00 is only a visible starting point when nothing was set or parsed.
  let hours = { start: '09:00', end: '19:00', days: [1, 2, 3, 4, 5, 6], set: false, week: { 1: { start: '09:00', end: '19:00' }, 2: { start: '09:00', end: '19:00' }, 3: { start: '09:00', end: '19:00' }, 4: { start: '09:00', end: '19:00' }, 5: { start: '09:00', end: '19:00' }, 6: { start: '09:00', end: '19:00' }, 0: null } };
  try { const H = await import('./hours.js'); const h = await H.resolveHours(st, email); if (h) hours = { start: h.start, end: h.end, days: h.days, week: h.week || H.weekOf(h), set: h.source !== 'default', source: h.source, inferred: h.source === 'address' }; } catch { /* starting point */ }
  return { ...v, hours, account: email, aiKey, waqrLinked: wa, waqrAvailable: !!waqrRuntime().available, gmailConnected: gmail, engage: EG.engageView(c, sc), xBrowser: xb ? { signedIn: !!xb.signedIn, handle: xb.handle || '', at: xb.at || 0, today: xb.day === new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10) ? xb.n : 0 } : null, usage: await clinicUsage(st, email, c, aiKey) };
}
// Engagement: edit the clinic record under the account lock (leads synced, saved)
const engageEdit = (st, email, withDataLock) => (fn) => withDataLock(email, async () => {
  const c = await load(st, email); if (!c || !c.role) throw Object.assign(new Error('Set up your business first.'), { status: 400 });
  await fn(c); RE.syncLeads(c); await save(st, email, c);
});
export async function engageTick(st, now, withDataLock, secret, helpersFor) {
  return EG.engageDue(st, now, async (email) => {
    const c = await load(st, email); if (!c || !c.role || c.demo) return;
    const h = helpersFor(email);
    await EG.checkEngagement({ st, email, secret, edit: engageEdit(st, email, withDataLock), complete: h.complete, socialAgent: h.socialAgent, now, force: true });
  });
}

async function polish(ai, ip, base) {
  if (!ai || !llmReady()) return '';
  try {
    const r = await ai('Rewrite the weekly summary below in two short, complete sentences for the owner. Keep every number exactly as written. Do not add, change or omit numbers. Finish every sentence.\n\n' + base, ip, { max: 400, agent: 'insights' });
    const extra = String(r.text || '').trim().slice(0, 1200);
    if (!extra || /\.\.\.|…/.test(extra) || !/[.?!]["']?$/.test(extra)) return '';
    return extra;
  } catch { return ''; }
}

function snapshotRec(c, now) {
  const s = statsOf(c, now);
  return {
    name: 'Snapshot', title: 'Snapshot', at: now,
    patients_last_2_months: s.patientsLast2Months, patients_total: s.patientsTotal,
    bookings_this_week: s.bookingsWeek, no_shows_this_week: s.noshows, recalls_due: s.recallsDue,
    enquiries_this_week: s.enquiriesWeek, reviews_requested: s.reviews, posts_scheduled: s.posts,
    estimated_revenue_this_month_inr: s.revenue, note: s.last2Names.join(', '),
  };
}

function syncWorkspace(data, c, now) {
  data.agents = Array.isArray(data.agents) ? data.agents : [];
  data.wp = data.wp && typeof data.wp === 'object' ? data.wp : {};
  const spec = copyFor(c.role).agents;
  const cpy = copyFor(c.role);
  data.wp.profile = { vertical: cpy.vertical, verticalLabel: cpy.verticalLabel, business: c.biz, city: c.city || cpy.city, phone: c.phone || '', website: '', help: cpy.pitch + ' ' + HERO };
  const ids = {};
  for (const a of spec) {
    let ag = data.agents.find((x) => x && x.clinicKey === a.key);
    if (!ag) {
      const id = data.agents.reduce((m, x) => Math.max(m, Number(x && x.id) || 0), 0) + 1;
      ag = { id, clinicKey: a.key, kind: a.kind, name: a.name, label: a.label, d: a.d, status: 'active', recs: [], kb: [], n: 0, at: now };
      data.agents.push(ag);
    }
    ag.name = a.name; ag.label = a.label; ag.d = a.d; ag.kind = a.kind;
    ag.hidden = a.key === 'insights'; // the weekly numbers live on the Dashboard; Chief still reads this agent
    ag.status = c.paused && c.paused[a.key] ? 'paused' : 'active';
    ids[a.key] = ag.id;
  }
  let crm = data.agents.find((x) => x && x.kind === 'crm');
  if (!crm) {
    const id = data.agents.reduce((m, x) => Math.max(m, Number(x && x.id) || 0), 0) + 1;
    crm = { id, kind: 'crm', name: 'CRM Agent', label: 'CRM', d: cpy.who + ' imported from ' + (c.biz || 'this account') + '.', status: 'active', recs: [], kb: [], n: 0, at: now, db: { lead: [] } };
    data.agents.push(crm);
  }
  crm.hidden = true; // the CRM is the record store behind Front Desk; it is not a separate screen for the owner
  crm.db = crm.db && typeof crm.db === 'object' ? crm.db : {};
  crm.db.lead = Array.isArray(crm.db.lead) ? crm.db.lead : [];
    const snap = { ...snapshotRec(c, now), name: cpy.place + ' snapshot', title: cpy.place + ' snapshot' };
  const text = digest(c, now);
  const front = data.agents.find((x) => x.clinicKey === 'front');
  const recall = data.agents.find((x) => x.clinicKey === 'recall');
  const reviews = data.agents.find((x) => x.clinicKey === 'reviews');
  const social = data.agents.find((x) => x.clinicKey === 'social');
  const insights = data.agents.find((x) => x.clinicKey === 'insights');
  if (front) front.recs = [snap, ...(c.enquiries || []).slice(0, 30).map((e) => ({ name: e.name, title: 'Enquiry ' + e.name, phone: e.phone, channel: e.channel, message: e.message, status: e.status, at: Date.parse(e.at) || now })), ...(c.appointments || []).slice(0, 30).map((a) => ({ name: (c.patients.find((p) => p.id === a.patientId) || {}).name || 'Appointment', title: a.service, when: a.at, status: a.status, fee: a.fee, at: Date.parse(a.at) || now }))].slice(0, 70);
  if (recall) recall.recs = [snap, ...(c.patients || []).filter((p) => isLapsed(p, now) || isHighValue(p, c.role)).slice(0, 40).map((p) => ({ name: p.name, title: p.name, phone: p.phone, last_visit: p.lastVisit, value: p.value, lapsed: isLapsed(p, now) ? 'yes' : 'no', high_value: isHighValue(p, c.role) ? 'yes' : 'no', at: Date.parse(p.lastVisit) || now }))];
  if (reviews) reviews.recs = [snap, ...(c.drafts || []).filter((d) => d.kind === 'review').map((d) => ({ name: d.title, title: d.title, body: d.body, link: d.waLink, status: d.status, at: d.at }))];
  if (social) social.recs = [snap, ...(c.posts || []).map((p) => ({ name: 'Post', title: 'Social post', text: p.text, when: p.at, status: p.status, at: Date.parse(p.at) || now }))];
  if (insights) { insights.recs = [snap]; insights.kb = [{ title: 'Clinic numbers', at: now, text }]; }
  for (const p of c.patients || []) {
    const phone = digits(p.phone);
    let lead = crm.db.lead.find((l) => l && (l.clinic_patient_id === p.id || (phone && digits(l.phone) === phone)));
    const bits = String(p.name || '').trim().split(/\s+/);
    const row = { first_name: bits.shift() || 'Unknown', last_name: bits.join(' '), phone: p.phone || '', email: p.email || '', source: p.source || 'Clinic', status: 'New', notes: p.demo ? 'DEMO sample record. Not a real ' + copyFor(c.role).whoSingular + '.' : (p.notes || ''), tags: p.demo ? ['demo', 'clinic'] : ['clinic'], clinic_patient_id: p.id, interest: isLapsed(p, now) ? 'Recall' : '', upd: now };
    if (!lead) { lead = { id: crm.db.lead.reduce((m, x) => Math.max(m, Number(x && x.id) || 0), 0) + 1, at: Date.parse(p.createdAt) || now, hist: [{ at: now, t: 'Added from the business team' }] }; crm.db.lead.unshift(lead); }
    Object.assign(lead, row);
  }
  data.rev = (Number(data.rev) || 0) + 1;
  return { ids, text };
}

const KEY = (email) => 'as_clinic:' + email;
const FKEY = (token) => 'as_cform:' + token;

// The weekly summary is written once a week; the business name in it follows the profile (it said "My Business" after a rename).
function freshBiz(sum, c, now = Date.now()) {
  const s = statsOf(c, now);
  const base = baseSummary(c, s);
  // keep a polished second paragraph only when it is complete and uses the same live counts
  let extra = '';
  if (sum && sum.text) {
    extra = String(sum.text).split(/\n\n+/).slice(1).join('\n\n').trim();
    // COS-19 a: one consistent summary. The AI rewrite is kept only when it was written from these exact live counts.
    const nums = (t) => (String(t).match(/\d[\d,]*/g) || []).map((x) => x.replace(/,/g, '')).sort().join('|');
    const same = sum.base ? sum.base === base : nums(extra) === nums(base.replace(/^Week of \S+ for [^.]*\.\s*/, ''));
    const cut = !extra || /\.\.\.|…/.test(extra) || !/[.?!]["']?$/.test(extra) || !same;
    if (cut) extra = '';
  }
  return { ...(sum || {}), text: extra ? base + '\n\n' + extra : base, biz: c.biz || (sum && sum.biz) || c.biz, weekOf: s.weekStart, bookingsWeek: s.bookingsWeek };
}
// Services saved in Settings (with or without a price in the text) and the profile's price line feed the Catalogue,
// so the chat, booking and the "catalogue is empty" banner all read the same list. Safe to run on every load.
function syncServices(c) {
  const R = globalThis.OBRules; if (!R || !c.profile) return;
  const p = c.profile; let touched = false;
  c.catalogue = Array.isArray(c.catalogue) ? c.catalogue : [];
  const priced = [];
  if (p.services) {
    const ps = R.pricedServices(p.services);
    if (ps.priced.length) { priced.push(...ps.priced); const shown = R.fmtServices(ps.names, [...ps.priced, ...((c.catalogue || []).filter((x) => x.price).map((x) => ({ name: x.title, price: x.price })))]); if (shown && shown !== p.services) { p.services = shown; touched = true; } }
  }
  for (const sp of priced) {
    const low = sp.name.toLowerCase();
    const have = c.catalogue.find((x) => String(x.title).toLowerCase() === low);
    if (have) { if (!have.price && !have.removed) have.price = sp.price; continue; }
    if (c.catalogueSeen && c.catalogueSeen.includes(low)) continue; // the owner deleted it on purpose
    try { RE.addProperty(c, { title: sp.name, price: sp.price }); } catch { /* realty catalogue needs a location: skip */ }
  }
  if (touched || priced.length) { c.catalogueSeen = [...new Set([...(c.catalogueSeen || []), ...c.catalogue.map((x) => String(x.title).toLowerCase())])].slice(-200); }
}
export async function load(st, email) {
  const c = parse((await st.get(KEY(email)))?.v, null);
  if (c && typeof c === 'object' && !c.demo && /^(91)?9?0{9}$/.test(String(c.phone || ''))) c.phone = ''; // accounts made before v2.19.2 got the sample phone
  if (c && typeof c === 'object' && c.role && !c.demo) syncServices(c);
  return c && typeof c === 'object' ? { ...blank(), ...c } : null;
}
async function save(st, email, c) {
  await st.put(KEY(email), JSON.stringify(c), Date.now());
  if (c.formToken) await st.put(FKEY(c.formToken), JSON.stringify({ email }), Date.now());
}
// A lead from a published website (/s/<slug> or a custom domain) also lands in the dashboard:
// CRM › People (a contact) and Front Desk (a new enquiry). No-op when the owner has no business set up yet.
export async function addWebsiteEnquiry(st, email, lead, withDataLock, siteName = '', channel = 'Website') {
  const run = withDataLock || ((_e, fn) => fn());
  return run(email, async () => {
    const c = await load(st, email);
    if (!c || !c.role) return null;
    const name = clip(lead.name, 80) || 'Website visitor';
    let phone = '', mail = '';
    try { phone = cleanPhone(lead.phone || ''); } catch { phone = digits(lead.phone).slice(-15); }
    try { mail = cleanEmail(lead.email || ''); } catch { mail = ''; }
    const visitor = /^[A-Za-z0-9_-]{8,64}$/.test(String(lead.visitor || '')) ? String(lead.visitor) : '';
    const source = (channel === 'Website chat' ? 'Website chat' : 'Website form') + (siteName ? ': ' + clip(siteName, 60) : '');
    c.patients = c.patients || []; c.enquiries = c.enquiries || [];
    const k = digits(phone).slice(-10);
    // Every website visitor who writes becomes a real person on file (the same list the CRM, bookings and invoices
    // use), even an anonymous chat: keyed by the chat's visitor id until they share a phone or email.
    let p = c.patients.find((x) => (k && digits(x.phone).slice(-10) === k) || (mail && x.email === mail) || (visitor && x.visitor === visitor));
    if (!p) { p = { id: nid(c.patients), name, phone, email: mail, lastVisit: '', value: 0, createdAt: new Date().toISOString(), demo: false, source, ...(visitor ? { visitor } : {}) }; ensureRef(p); c.patients.unshift(p); }
    else { if (mail && !p.email) p.email = mail; if (phone && !p.phone) p.phone = phone; if (visitor && !p.visitor) p.visitor = visitor; if (name !== 'Website visitor' && /^Website visitor$/.test(p.name || '')) p.name = name; }
    const enq = { id: nid(c.enquiries), name: p.name || name, phone: p.phone || phone, email: p.email || mail, channel, message: clip(lead.message || '', 1000) || 'Website enquiry', status: 'new', at: new Date().toISOString(), demo: false, source, patientId: p.id, ...(visitor ? { visitor } : {}) };
    c.enquiries.unshift(enq);
    RE.syncLeads(c);
    const ld = (c.leads || []).find((l) => l.id === enq.leadId); if (ld && !ld.patientId) ld.patientId = p.id;
    if (ld) { ld.req = ld.req || {}; if (!ld.req.need) ld.req.need = needFrom(c, lead.message); }
    const data = await loadData(st, email);
    syncWorkspace(data, c, Date.now());
    await save(st, email, c); await saveData(st, email, data);
    return { enquiryId: enq.id, patientId: p.id, leadId: enq.leadId || null };
  });
}
// ---------- Chief's own actions on the owner app (QA 8 Dec 2026, items 1 and 7) ----------
// Chief adds a lead with the same fields as the manual "+ New enquiry" form: a name and a phone (email optional). The lead
// lands in Front Desk › Pipeline and in CRM at once. The same phone (or email) again updates that lead: never a duplicate.
// Each returns { ok, ... , id } or { err: 'one plain sentence' }; nothing here sends a message.
const CHIEF_ERR = (m) => ({ err: m });
export async function chiefAddLead(st, email, input, withDataLock) {
  const G = globalThis.ChiefGuard, b = input && typeof input === 'object' ? input : {};
  const s = (v, n) => clip(typeof v === 'string' || typeof v === 'number' ? String(v) : '', n).trim();
  const name = s(b.name, 80);
  if (name.length < 2) return CHIEF_ERR('A lead needs the person’s name.');
  const rawPhone = s(b.phone, 32), rawMail = s(b.email, 200).toLowerCase();
  const phone = rawPhone ? G.normPhoneIN(rawPhone) : '';
  if (rawPhone && !phone) return CHIEF_ERR('“' + rawPhone + '” isn’t a valid mobile number. Use 10 digits starting with 6, 7, 8 or 9, like +91 98765 43210.');
  if (rawMail && !isEmail(rawMail)) return CHIEF_ERR('“' + rawMail + '” isn’t a valid email address.');
  if (!phone && !rawMail) return CHIEF_ERR('A lead needs a phone number (an email is optional).');
  const source = G.mapLeadSource(b.source);
  const interest = s(b.interest, 200), role = s(b.role, 100), company = s(b.company, 120), when = s(b.requested_time || b.when, 80), notes = s(b.notes || b.message, 600);
  const message = [interest ? 'Wants: ' + interest : '', role || company ? [role, company].filter(Boolean).join(', ') : '', when ? 'Free: ' + when : '', notes].filter(Boolean).join('. ').slice(0, 1000);
  const run = withDataLock || ((_e, fn) => fn());
  return run(email, async () => {
    const c = await load(st, email);
    if (!c || !c.role) return CHIEF_ERR('This account has no Front Desk yet. Finish setting up the business first.');
    c.enquiries = c.enquiries || []; RE.syncLeads(c);
    const k = phone ? phone.slice(-10) : '';
    const same = (x) => x && !x.demo && ((k && digits(x.phone).slice(-10) === k) || (rawMail && String(x.email || '').toLowerCase() === rawMail));
    let lead = (c.leads || []).find(same) || null, enq = (c.enquiries || []).find(same) || null;
    const existing = !!(lead || enq);
    if (!existing) {
      enq = { id: nid(c.enquiries), name, phone: phone ? phone.slice(1) : '', email: rawMail, channel: source, message, status: 'new', at: new Date().toISOString(), demo: false, source: 'Chief' };
      c.enquiries.unshift(enq); RE.syncLeads(c);
      lead = (c.leads || []).find((l) => l.id === enq.leadId) || null;
    } else if (!lead && enq) { RE.syncLeads(c); lead = (c.leads || []).find((l) => l.id === enq.leadId) || null; }
    if (enq) { if (rawMail && !enq.email) enq.email = rawMail; if (message && !enq.message) enq.message = message; }
    if (lead) {
      if (rawMail && !lead.email) lead.email = rawMail;
      if (role) lead.role = role; if (company) lead.company = company; if (interest) lead.interest = interest; if (when) lead.requestedTime = when;
      if (!lead.source || existing === false) lead.source = source;
      lead.req = lead.req || {}; if (interest && !lead.req.need) lead.req.need = interest;
      if (existing) (lead.history = lead.history || []).push({ at: new Date().toISOString(), t: 'Chief: same person again, details updated (no duplicate made)' });
      RE.readAsked(c, lead);
    }
    const data = await loadData(st, email);
    syncWorkspace(data, c, Date.now());
    await save(st, email, c); await saveData(st, email, data);
    return { ok: true, existing, id: lead ? lead.id : 'E' + (enq && enq.id), leadId: lead ? lead.id : null, enquiryId: enq ? enq.id : null, name: (lead && lead.name) || name, phone, source, score: lead ? lead.category : '' };
  });
}
// the person on file for a lead (made from the lead when needed), for bookings and invoices
function personFor(c, q) {
  const G = globalThis.ChiefGuard, t = String(q || '').trim(), low = t.toLowerCase(), k = (G.normPhoneIN(t) || '').slice(-10);
  // sample rows (demo) never stand in for, or merge with, a real person
  const hit = (x) => x && !x.demo && ((k && digits(x.phone).slice(-10) === k) || (low.length >= 2 && (String(x.name || '').toLowerCase() === low || String(x.name || '').toLowerCase().startsWith(low + ' ') || String(x.email || '').toLowerCase() === low)));
  let p = (c.patients || []).find(hit);
  const enq = (c.enquiries || []).find(hit), lead = (c.leads || []).find(hit);
  if (!p && (enq || lead)) {
    const src = enq || lead, ph = src.phone ? '91' + digits(src.phone).slice(-10) : '';
    p = (ph && (c.patients || []).find((x) => !x.demo && digits(x.phone).slice(-10) === ph.slice(-10))) || null;
    if (!p) { c.patients = c.patients || []; p = { id: nid(c.patients), name: src.name, phone: ph, email: src.email || '', lastVisit: '', value: 0, createdAt: new Date().toISOString(), demo: false, source: (enq && enq.channel) || (lead && lead.source) || 'Enquiry' }; ensureRef(p); c.patients.unshift(p); }
    else if (p.source === 'Enquiry' && enq && enq.channel) p.source = enq.channel; // COS-19 c: one source in Front Desk and CRM
    if (enq && !enq.patientId) enq.patientId = p.id; if (lead && !lead.patientId) lead.patientId = p.id;
  }
  return { p, enq, lead };
}
export async function chiefBook(st, email, input, withDataLock) {
  const b = input && typeof input === 'object' ? input : {};
  const who = String(b.phone || b.lead || b.name || '').trim();
  if (!who) return CHIEF_ERR('Say who the booking is for (their name or phone).');
  const at = Date.parse(String(b.when || b.at || ''));
  if (!at) return CHIEF_ERR('Give the date and time of the booking (for example Thursday 11 Dec, 3 pm).');
  if (at < Date.now() - 10 * 60000) return CHIEF_ERR('That date and time has already passed.');
  const run = withDataLock || ((_e, fn) => fn());
  return run(email, async () => {
    const c = await load(st, email); if (!c || !c.role) return CHIEF_ERR('This account has no Front Desk yet.');
    RE.syncLeads(c);
    const { p, enq } = personFor(c, who);
    if (!p) return CHIEF_ERR('“' + who + '” is not on file yet. Add them as a lead first.');
    const svc = clip(b.service || copyFor(c.role).visitName, 80);
    const dup = (c.appointments || []).find((a) => a.patientId === p.id && Math.abs(Date.parse(a.at) - at) < 60000 && a.status === 'booked');
    let ap = dup;
    if (!ap) { ap = { id: nid(c.appointments || []), patientId: p.id, at: new Date(at).toISOString(), service: svc, status: 'booked', fee: 0, demo: false, reminder: null }; c.appointments = c.appointments || []; c.appointments.unshift(ap); if (enq) { enq.status = 'booked'; RE.linkBooking(c, enq.id, ap, p.id); } }
    const data = await loadData(st, email); syncWorkspace(data, c, Date.now()); await save(st, email, c); await saveData(st, email, data);
    return { ok: true, existing: !!dup, id: ap.id, name: p.name, at: ap.at, service: ap.service };
  });
}
// QA Dec 8 #3/#4 (re-test C): a message Chief writes for a person on file becomes ONE draft in Approvals (the same
// list as the Approvals page). Drafts with [placeholders] are refused so Chief fills them from records or leaves them out.
export async function chiefDraft(st, email, input, withDataLock) {
  const G = globalThis.ChiefGuard, b = input && typeof input === 'object' ? input : {};
  const who = String(b.phone || b.name || '').trim();
  const text = String(b.text || b.message || '').trim().slice(0, 2000);
  const channel = /mail/i.test(String(b.channel || '')) ? 'email' : /sms|text/i.test(String(b.channel || '')) ? 'sms' : 'whatsapp';
  if (!who) return CHIEF_ERR('Say who the message is for.');
  if (text.length < 5) return CHIEF_ERR('Write the message text.');
  const run = withDataLock || ((_e, fn) => fn());
  return run(email, async () => {
    const c = await load(st, email); if (!c || !c.role) return CHIEF_ERR('This account has no Front Desk yet.');
    RE.syncLeads(c);
    const { p } = personFor(c, who);
    if (!p) return CHIEF_ERR('“' + who + '” is not on file yet. Add them as a lead first.');
    const next = (c.appointments || []).filter((a) => a.patientId === p.id && a.status === 'booked' && Date.parse(a.at) > Date.now() - 3600e3).sort((x, y) => Date.parse(x.at) - Date.parse(y.at))[0];
    const when = next ? new Date(next.at).toLocaleString('en-IN', { weekday: 'long', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' }) + ' IST' : '';
    if (G.hasPlaceholder(text)) return { ...CHIEF_ERR('The draft still has a [placeholder]. Fill it from the records' + (next ? ' (booking: ' + next.service + ', ' + when + ')' : ' (no booking on file)') + ' or leave that phrase out, then try again.'), placeholder: true, booking: next ? { service: next.service, when } : null };
    const label = channel === 'email' ? 'Email' : channel === 'sms' ? 'SMS' : 'WhatsApp';
    const dup = (c.drafts || []).find((d) => d.patientId === p.id && d.status === 'pending' && d.body === text);
    if (dup) return { ok: true, existing: true, id: dup.id, approvalId: dup.approvalId, name: p.name, channel: label };
    const waLink = channel === 'whatsapp' && p.phone ? waMe(p.phone, text) : '';
    const data = await loadData(st, email);
    const aid = ((data.agents || []).find((x) => x && x.clinicKey === 'front') || {}).id || 'assistant';
    const title = label + ' to ' + p.name;
    const ap = await queueApproval(st, email, { aid, summary: title, request: text + (waLink ? '\n\nWhatsApp link (opens on your phone, nothing is sent by AIdentify): ' + waLink : '') });
    const draft = { id: nid(c.drafts || []), agent: 'front', kind: 'followup', patientId: p.id, title, body: text, waLink, status: 'pending', approvalId: ap.id, at: Date.now(), demo: false, source: 'Chief' };
    c.drafts = c.drafts || []; c.drafts.unshift(draft);
    syncWorkspace(data, c, Date.now()); await save(st, email, c); await saveData(st, email, data);
    return { ok: true, id: draft.id, approvalId: ap.id, approval: ap, name: p.name, channel: label };
  });
}
export async function chiefInvoice(st, email, input, withDataLock) {
  const b = input && typeof input === 'object' ? input : {};
  const who = String(b.phone || b.customer || b.name || '').trim();
  const amount = Math.round(Number(String(b.amount ?? '').replace(/[^\d.]/g, '')) * 100) / 100;
  if (!who) return CHIEF_ERR('Say who the invoice is for.');
  if (!(amount > 0)) return CHIEF_ERR('Give the invoice amount in rupees.');
  const run = withDataLock || ((_e, fn) => fn());
  return run(email, async () => {
    const c = await load(st, email); if (!c || !c.role) return CHIEF_ERR('This account has no Billing yet.');
    const upi = String((c.profile && c.profile.upi) || '').trim();
    if (!upi && !(c.profile && c.profile.payLink)) return { err: 'There is no UPI ID in Settings › Business profile yet, so no invoice was made. Ask the owner for their UPI ID (like name@okhdfcbank), or ask them to add it in Settings.', needUpi: true };
    RE.syncLeads(c);
    const { p } = personFor(c, who);
    if (!p) return CHIEF_ERR('“' + who + '” is not on file yet. Add them as a lead first.');
    const desc = clip(b.description || b.item || copyFor(c.role).visitName, 120);
    const n = (c.invoices || []).reduce((m, x) => Math.max(m, Number(String(x.number || '').replace(/\D/g, '')) || 0), 1000) + 1;
    const due = Date.parse(String(b.due || '')) || Date.now() + 7 * DAY;
    const inv = { id: nid(c.invoices || []), number: 'INV-' + n, patientId: p.id, items: [{ desc, qty: 1, rate: amount }], gst: null, status: 'unpaid', discount: 0, offer: '', appointmentId: null, issuedAt: new Date().toISOString(), dueAt: new Date(due).toISOString(), paidAt: '', upi, payLink: clip((c.profile && c.profile.payLink) || '', 300), demo: false, by: 'Chief' };
    if (invoiceTotal(inv) > MAX_INVOICE) return CHIEF_ERR('The total is too large for one invoice.');
    try { await attachPayment(c, inv, p, { amount: invoiceTotal(inv), st, email }); } catch (e) { console.error('chief invoice payment link', e.message); }
    c.invoices = c.invoices || []; c.invoices.unshift(inv);
    const data = await loadData(st, email); syncWorkspace(data, c, Date.now()); await save(st, email, c); await saveData(st, email, data);
    const upiLink = upi ? upiDeepLink({ vpa: upi, name: c.biz, amount: invoiceTotal(inv), note: inv.number }) : '';
    return { ok: true, id: inv.number, invoiceId: inv.id, number: inv.number, name: p.name, total: invoiceTotal(inv), upi, upiLink, payLink: inv.payLink || '' };
  });
}
// what a draft may mention: the account's and its people's real phones, emails and places (for the draft checks)
export async function draftKnown(st, email) {
  const c = await load(st, email); if (!c) return { phones: [], emails: [email], places: [] };
  const P = c.profile || {}, ppl = [...(c.patients || []), ...(c.enquiries || []), ...(c.leads || [])];
  return {
    phones: [c.phone, P.phone, P.whatsapp, P.tollFree, ...ppl.map((x) => x && x.phone)].filter(Boolean).map(String),
    emails: [email, P.contactEmail, P.frontDeskEmail, ...ppl.map((x) => x && x.email)].filter(Boolean).map(String),
    places: [c.city, ...(Array.isArray(P.locations) ? P.locations : String(P.locations || '').split(',')), ...((c.catalogue || []).map((x) => x && x.location))].map((x) => String(x || '').trim()).filter((x) => x.length >= 3),
    owner: '', biz: c.biz || '', upi: P.upi || '', phone: c.phone || P.phone || '',
  };
}
// "Looking for" on a website lead: the service they named (from the Catalogue or the profile), else their words.
function needFrom(c, text) {
  const t = String(text || '').toLowerCase();
  if (!t.trim()) return '';
  const names = [...((c.catalogue || []).map((x) => x && x.title)), ...(globalThis.OBRules && globalThis.OBRules.splitServices ? globalThis.OBRules.splitServices((c.profile && c.profile.services) || '') : String((c.profile && c.profile.services) || '').split(/,(?!\d)/))].map((x) => clip(x, 60)).filter(Boolean);
  const hit = names.find((n) => t.includes(n.toLowerCase())) || names.find((n) => n.split(/\s+/).some((w) => w.length >= 5 && t.includes(w.toLowerCase())));
  if (hit) return hit;
  return /\p{L}{3,}.*\s.*\p{L}{3,}/u.test(text) ? clip(String(text).replace(/\s+/g, ' '), 80) : '';
}
export async function hasWebsiteContact(st, email, visitor) {
  const c = await load(st, email);
  return !!(c && (c.patients || []).some((p) => p.visitor === visitor));
}
// The website chat learned the visitor's name or phone: update their person, enquiry and lead.
export async function updateWebsiteContact(st, email, { visitor, name, phone, text }, withDataLock) {
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(String(visitor || ''))) return null;
  const run = withDataLock || ((_e, fn) => fn());
  return run(email, async () => {
    const c = await load(st, email);
    if (!c || !c.role) return null;
    const p = (c.patients || []).find((x) => x.visitor === visitor);
    if (!p) return null;
    return applyContact(st, email, c, p, { name, phone, text });
  });
}
async function applyContact(st, email, c, p, { name, phone, text }) {
  let nm = ''; try { nm = name ? cleanName(clip(name, 60)) : ''; } catch { nm = ''; }
  let ph = ''; try { ph = phone ? cleanPhone(phone) : ''; } catch { ph = ''; }
  let changed = false;
  if (text) for (const l of c.leads || []) if (l.patientId === p.id && l.req && !l.req.need) { const n = needFrom(c, text); if (n) { l.req.need = n; changed = true; } }
  if (nm && nm.length >= 2 && (!p.name || /^website visitor$/i.test(p.name))) { p.name = nm; changed = true; }
  if (ph && p.phone !== ph) { p.phone = ph; changed = true; }
  if (!changed) return p;
  for (const e of c.enquiries || []) if (e.patientId === p.id) { e.name = p.name; if (p.phone) e.phone = p.phone; }
  for (const l of c.leads || []) if (l.patientId === p.id || (c.enquiries || []).some((e) => e.patientId === p.id && e.leadId === l.id)) { l.name = p.name; if (p.phone) l.phone = String(p.phone).replace(/\D/g, ''); if (!l.patientId) l.patientId = p.id; }
  const data = await loadData(st, email);
  syncWorkspace(data, c, Date.now());
  await save(st, email, c); await saveData(st, email, data);
  return p;
}
// Chats that came in before visitors became people (or whose name/phone was typed but never saved): fixed once per account.
async function repairChatContacts(st, email, withDataLock) {
  const run = withDataLock || ((_e, fn) => fn());
  return run(email, async () => {
    const c = await load(st, email);
    if (!c || !c.role || c.chatRepair === 2) return false;
    const conv = (parse((await st.get('as_conv:' + email))?.v, []) || []).filter((x) => x && x.channel === 'webchat' && Array.isArray(x.messages));
    const { contactFrom } = await import('./sitechat.js');
    c.patients = c.patients || []; c.enquiries = c.enquiries || [];
    let changed = false;
    for (const cv of conv) {
      const visitor = String(cv.peer || ''); if (!/^[A-Za-z0-9_-]{8,64}$/.test(visitor)) continue;
      const inbound = cv.messages.filter((m) => m.dir === 'in');
      if (!inbound.length) continue;
      const first = clip(inbound[0].body, 1000);
      let who = { name: '', phone: '' };
      for (const m of inbound) { const w = contactFrom(m.body); if (w.name) who.name = w.name; if (w.phone) who.phone = w.phone; }
      let p = c.patients.find((x) => x.visitor === visitor);
      let enq = c.enquiries.find((e) => e.visitor === visitor) || c.enquiries.find((e) => e.channel === 'Website chat' && !e.visitor && e.message === first);
      if (!p) {
        let ph = ''; try { ph = who.phone ? cleanPhone(who.phone) : ''; } catch { ph = ''; }
        p = c.patients.find((x) => ph && digits(x.phone).slice(-10) === digits(ph).slice(-10));
        if (p) p.visitor = p.visitor || visitor;
        else { p = { id: nid(c.patients), name: 'Website visitor', phone: '', email: '', lastVisit: '', value: 0, createdAt: new Date().toISOString(), demo: false, source: 'Website chat', visitor }; ensureRef(p); c.patients.unshift(p); }
        changed = true;
      }
      if (enq) { if (!enq.visitor) { enq.visitor = visitor; changed = true; } if (!enq.patientId) { enq.patientId = p.id; changed = true; } }
      else { enq = { id: nid(c.enquiries), name: p.name, phone: p.phone || '', email: '', channel: 'Website chat', message: first || 'Website enquiry', status: 'new', at: new Date(inbound[0].at || Date.now()).toISOString(), demo: false, source: 'Website chat', patientId: p.id, visitor }; c.enquiries.unshift(enq); changed = true; }
    }
    RE.syncLeads(c);
    for (const e of c.enquiries) if (e.patientId) { const l = (c.leads || []).find((x) => x.id === e.leadId); if (l && !l.patientId) { l.patientId = e.patientId; changed = true; } }
    // names and phones the visitors typed
    for (const cv of conv) {
      const visitor = String(cv.peer || ''); const p = c.patients.find((x) => x.visitor === visitor); if (!p) continue;
      let name = '', phone = '';
      for (const m of cv.messages.filter((x) => x.dir === 'in')) { const w = contactFrom(m.body); if (w.name) name = w.name; if (w.phone) phone = w.phone; }
      const before = JSON.stringify([p.name, p.phone]);
      await applyContact(st, email, c, p, { name, phone, text: '' });
      if (before !== JSON.stringify([p.name, p.phone])) changed = true;
    }
    c.chatRepair = 2;
    const data = await loadData(st, email);
    syncWorkspace(data, c, Date.now());
    await save(st, email, c); await saveData(st, email, data);
    return changed;
  });
}
async function loadData(st, email) { return parse((await st.get('as_data:' + email))?.v, null) || { agents: [], rev: 0 }; }
async function saveData(st, email, data) { await st.put('as_data:' + email, JSON.stringify(data), Date.now()); }

export async function forgetClinic(st, email) {
  const c = parse((await st.get(KEY(email)))?.v, null);
  const keys = [KEY(email), USE(email)];
  if (c && /^[a-f0-9]{32}$/.test(c.formToken || '')) keys.push(FKEY(c.formToken));
  const payIds = new Set(Array.isArray(c && c.payIds) ? c.payIds : []);
  for (const inv of (c && c.invoices) || []) if (inv && inv.payId) payIds.add(inv.payId);
  for (const id of payIds) if (/^plink_[A-Za-z0-9]{1,40}$/.test(id)) keys.push('as_cpay:' + id);
  for (const id of (c && c.payEvents) || []) if (/^[A-Za-z0-9_-]{1,80}$/.test(id)) keys.push('as_cpayev:' + id);
  for (const phone of (c && c.waPhones) || []) if (/^\d{8,15}$/.test(phone)) keys.push('as_cwaphone:' + phone);
  for (const id of (c && c.waIds) || []) if (/^[A-Za-z0-9._=-]{1,160}$/.test(id)) keys.push('as_cwamid:' + id);
  if (st.delMany) await st.delMany(keys);
  else for (const k of keys) { if (st.del) await st.del(k); else await st.put(k, null, Date.now()); }
  // Drafts are gone, so their approval requests go too: no orphan "Waiting for you" cards in Approvals or in Chief.
  const { withApprovals } = await import('./appr-store.js');
  await withApprovals(st, email, (all) => { for (let i = all.length - 1; i >= 0; i--) if (all[i] && all[i].app === 'clinic') all.splice(i, 1); });
}

export const firstName = (n) => { const t = String(n || '').trim(); return !t || /^(website visitor|unknown|visitor|customer)$/i.test(t) ? 'there' : t.split(/\s+/)[0]; };
function cleanName(v) { const s = clip(v, 80); if (s.length < 2) throw new Error('Give a name.'); return s; }
// Every mobile number typed in the app: exactly 10 digits (+91, 91 or 0 in front is fine). Stored as 91XXXXXXXXXX.
function cleanPhone(v) { const s = clip(v, 32).trim(); if (!s) return ''; const r = globalThis.OBRules.phone(s); if (!r.ok) throw Object.assign(new Error(r.message), { extra: { fields: { phone: r.message } } }); return r.value.slice(1); }
function cleanEmail(v) { const s = String(v || '').trim().toLowerCase().slice(0, 200); if (s && !isEmail(s)) throw new Error('Email is not valid.'); return s; }

function view(c, now, extras = {}) {
  const s = statsOf(c, now);
  const base = copyFor(c.role || 'dental');
  const ow = c.role === 'other' && c.profile && c.profile.businessType ? otherWords(c.profile.businessType) : null;
  const cpy = ow ? { ...base, ...ow } : base;
  const spec = (c.role ? base.agents : []).map((a) => (ow && a.key === 'front' ? { ...a, label: ow.frontLabel, d: 'Takes enquiries and keeps ' + ow.visit + 's in one place. You decide what goes out.' } : a));
  const week = { start: s.weekStart, end: s.weekEnd };
  const agents = spec.map((a) => {
    const mine = (c.drafts || []).filter((d) => d.agent === a.key);
    return {
      ...a, paused: !!(c.paused && c.paused[a.key]),
      done: mine.filter((d) => d.status === 'approved' && inDates(d.decidedAt || d.at, week.start, week.end)).length,
      waiting: mine.filter((d) => d.status === 'pending').length + (a.key === 'front' ? (c.appointments || []).filter((x) => x.reminder && x.reminder.status === 'queued').length : 0),
      scheduled: a.key === 'social' ? (c.posts || []).filter((p) => p.status === 'scheduled' || p.status === 'draft').length : mine.filter((d) => d.status === 'pending').length,
    };
  });
  const pending = (c.drafts || []).filter((d) => d.status === 'pending');
  return {
    siteChatAi: c.siteChatAi !== false, tourDone: !!c.tourDone,
    product: 'AIdentify', hero: HERO, role: c.role || '', roleTitle: c.role === 'other' && c.profile && c.profile.businessType ? c.profile.businessType : cpy.title, rolePath: packPath(c.role), industryLocked: !!c.role && !c.demo, visitKit: hasVisitKit(c.role), demo: !!c.demo, plan: c.plan || '',
    sample: (c.patients || []).some((p) => p.demo), biz: c.biz, city: c.city, phone: c.phone,
    pitch: cpy.pitch, profile: c.profile || blank().profile, checklist: checklistOf(c, now),
    labels: { bookAction: cpy.bookAction || 'Book ' + cpy.visit, who: cpy.who, whoSingular: cpy.whoSingular, visit: cpy.visit, booking: cpy.booking, noshow: cpy.noshow, recall: cpy.recall, revenue: cpy.revenue, service: cpy.visitName, place: cpy.place || 'business', highValue: cpy.highValue, example: cpy.post1, agents: spec.map((a) => a.name) },
    rules: rulesOf(c), agents, stats: s, summary: freshBiz(c.summary, c, now), forecast: forecastOf(c, now),
    toneExamples: (c.toneExamples || []).slice(0, 12), skills: c.skills || [],
    patients: c.patients, appointments: c.appointments, enquiries: c.enquiries, drafts: c.drafts, posts: c.posts,
    invoices: (c.invoices || []).map((inv) => ({ ...inv, total: invoiceTotal(inv), state: invoiceState(inv, now) })),
    pending: pending.sort((a, b) => (b.at || 0) - (a.at || 0)),
    connections: c.role ? connections(c) : [],
    plans: PLANS, pricing: pricingPublic(), packs: publicPacks(),
    whatsapp: waPublic(),
    waInbox: inboxView(c),
    flow: c.role ? RE.flowView(RE.syncLeads(c), now) : null,
    setupCall: c.setupCall || null,
    setup: c.setup || null,
    formPath: c.formToken ? '/book/' + c.formToken : '',
    visit: hasVisitKit(c.role) ? visitView(c) : null,
    chief: chiefBrief(c, now),
    ...extras,
  };
}

function checklistOf(c, now) {
  const imported = (c.patients || []).some((p) => p && p.demo === false);
  const approved = (c.drafts || []).some((d) => d.status === 'approved');
  return [
    { id: 'import', title: 'Import your records', detail: 'Upload a CSV of people and visits, or wait for the website form. Sample rows do not count.', done: imported },
    { id: 'form', title: 'Connect the booking form', detail: 'Copy the form link onto your website. It writes into this account only.', done: !!(c.checklist && c.checklist.form) },
    { id: 'approve', title: 'Approve the first drafts', detail: 'Outbound notes stay here until you approve them. Approving still sends nothing.', done: approved },
  ];
}

function waConnection(c) {
  const wa = waPublic();
  if (wa.configured) {
    const name = wa.provider === 'gupshup' ? 'Gupshup' : 'Meta';
    return { id: 'whatsapp', name: 'WhatsApp Business (' + name + ')', detail: 'Approved drafts send as the template ' + wa.template + '. Opt-out is honoured. Nothing is sent before you approve.', status: 'ready' };
  }
  return { id: 'whatsapp', name: 'WhatsApp click-to-chat', detail: 'A wa.me link you open yourself. Official WhatsApp sends only after you approve, and only when a Meta or Gupshup key is set on the server.', status: 'ready', url: waMe(c.phone, 'Hi, I would like to book.') };
}
function connections(c) {
  const who = copyFor(c.role).who;
  return [
    { id: 'csv', name: 'CSV of ' + who + ' and visits', detail: 'The way in today. Upload the file you already keep.', status: 'ready' },
    { id: 'form', name: 'Website booking form', detail: 'Writes into this account. Nothing is emailed.', status: 'ready', url: '/book/' + c.formToken },
    waConnection(c),
    ekaConnection(c),
    otherConnection(c),
    { id: 'gcal', name: 'Google Calendar', detail: 'Coming soon. Bookings stay in AIdentify until a calendar is connected.', status: 'placeholder', label: 'Coming soon' },
  ];
}

async function queueApproval(st, email, { aid, summary, request }) {
  const a = { id: 'a' + uid(), aid: aid || 'assistant', app: 'clinic', kind: 'draft', summary: clip(summary, 200), request: clip(request, 4000), status: 'pending', at: Date.now() };
  const { addApproval } = await import('./appr-store.js');
  return addApproval(st, email, a);
}

function splitCsv(text) {
  const rows = []; let row = [], cur = '', q = false;
  const s = String(text || '').replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) {
      if (ch === '"') { if (s[i + 1] === '"') { cur += '"'; i++; } else q = false; }
      else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cur); cur = ''; }
    else if (ch === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; }
    else if (ch !== '\r') cur += ch;
  }
  row.push(cur); if (row.some((c) => String(c).trim())) rows.push(row);
  return rows;
}
// Header names people really use (Excel, Google Sheets, other CRMs) -> the names the import understands.
const CSV_ALIASES = {
  name: ['name', 'full_name', 'fullname', 'customer', 'customer_name', 'client', 'client_name', 'patient', 'patient_name', 'student', 'student_name', 'member', 'member_name', 'contact_name', 'lead_name', 'buyer', 'buyer_name'],
  phone: ['phone', 'phone_number', 'phone_no', 'mobile', 'mobile_number', 'mobile_no', 'contact', 'contact_number', 'contact_no', 'whatsapp', 'whatsapp_number', 'cell', 'telephone', 'tel'],
  email: ['email', 'email_id', 'e-mail', 'e_mail', 'mail', 'email_address'],
  last_visit: ['last_visit', 'lastvisit', 'last_visit_date', 'last_seen', 'last_appointment'],
  value: ['value', 'lifetime_value', 'total_spent', 'amount', 'spend'],
  when: ['when', 'date_time', 'datetime', 'appointment', 'appointment_date', 'booking_date', 'visit_date'],
};
const aliasOf = (h) => { for (const [k, list] of Object.entries(CSV_ALIASES)) if (list.includes(h)) return k; return h; };
function normalizeCsvHeader(value) {
  let out = '', separator = false;
  for (const ch of String(value).trim().toLowerCase()) {
    if (ch === '.' || ch.trim() === '') {
      if (!separator) out += '_';
      separator = true;
    } else {
      out += ch;
      separator = false;
    }
  }
  out = out.replace(/[()#]/g, '');
  while (out.endsWith('_')) out = out.slice(0, -1);
  return out;
}
export function parseCsv(text) {
  let src = String(text || '').replace(/^\uFEFF/, '');
  const first = src.split(/\r?\n/, 1)[0] || '';
  const cnt = (ch) => first.split(ch).length - 1;
  if (cnt(',') === 0 && (cnt(';') > 0 || cnt('\t') > 0)) src = src.split(/\r?\n/).map((l) => l.split(cnt(';') >= cnt('\t') ? ';' : '\t').map((c) => /[",]/.test(c) ? '"' + c.replace(/"/g, '""') + '"' : c).join(',')).join('\n'); // ; or tab separated
  const lines = splitCsv(src).filter((r) => r.some((c) => String(c).trim()));
  if (lines.length < 2) throw new Error('Add a header row and at least one record.');
  const head = lines[0].map((h) => aliasOf(normalizeCsvHeader(h)));
  if (!head.includes('name')) throw new Error('The CSV needs a name column (for example “Name” or “Customer name”). Columns found: ' + lines[0].slice(0, 8).join(', ') + '.');
  if (!head.includes('phone') && !head.includes('email')) throw new Error('The CSV needs a phone or an email column (for example “Phone” or “Mobile number”).');
  const out = [];
  for (const line of lines.slice(1)) {
    const o = {}; head.forEach((h, i) => { o[h] = line[i] == null ? '' : String(line[i]).trim(); });
    if (Object.values(o).some(Boolean)) out.push(o);
  }
  if (!out.length) throw new Error('The CSV has no records.');
  if (out.length > MAX_ROWS) throw new Error('Up to ' + MAX_ROWS + ' rows.');
  return out;
}

export function parsePaste(text) {
  const rows = [];
  for (const line of String(text || '').split(/\n/)) {
    const parts = line.split(',').map((s) => s.trim());
    if (parts.length < 2 || /^name$/i.test(parts[0])) continue;
    if (!parts[0] || !parts[1]) continue;
    rows.push({ type: 'patient', name: parts[0], phone: parts[1], email: parts[2] || '' });
    if (rows.length >= MAX_ROWS) break;
  }
  return rows;
}

async function queueSetupDrafts(st, email, c, data) {
  const cpy = copyFor(c.role);
  const real = (c.patients || []).filter((p) => p && p.demo === false);
  const list = real.length ? real : (c.patients || []);
  const blocked = (p) => (c.drafts || []).some((d) => d.patientId === p.id && REMINDER_KINDS.has(d.kind) && d.status !== 'rejected');
  const person = list.find((p) => !blocked(p)) || null;
  const reviewFor = (real.length ? real : list).find((p) => p && (!person || p.id !== person.id)) || person || list[0] || null;
  const aid = (key) => ((data.agents || []).find((x) => x && x.clinicKey === key) || {}).id;
  const made = [];
  const push = async (agent, kind, title, body, phone, patientId) => {
    const waLink = phone ? waMe(phone, body) : '';
    const ap = await queueApproval(st, email, { aid: aid(agent), summary: title, request: body + (waLink ? '\n\nWhatsApp link (opens on your phone, nothing is sent by AIdentify): ' + waLink : '') });
    const draft = { id: nid(c.drafts), agent, kind, patientId: patientId || null, title, body, waLink, status: 'pending', approvalId: ap.id, at: Date.now(), demo: !(real.length), setup: true };
    c.drafts.unshift(draft);
    made.push(draft);
  };
  if (person) {
    const follow = `Hi ${person.name}, it has been a while since your last ${cpy.visit} at ${c.biz}. Reply here and the desk will book you. This note waits for your approval.`;
    await push('recall', 'followup', 'Setup follow-up for ' + person.name, follow, person.phone, person.id);
  } else {
    const text = weeklySummaryText(c, Date.now());
    await push('insights', 'weekly', 'Setup weekly summary', text, c.phone, null);
  }
  if (reviewFor) {
    const review = `Hi ${reviewFor.name}, thank you for coming to ${c.biz}. If you have a minute, a Google review helps other ${cpy.who} find us. This note waits for your approval.`;
    await push('reviews', 'review', 'Setup review for ' + reviewFor.name, review, reviewFor.phone, reviewFor.id);
  }
  const post = `DRAFT intro for ${c.biz}${c.city ? ' in ' + c.city : ''}. ${c.profile && c.profile.services ? c.profile.services + '. ' : ''}The owner still has to approve this. Nothing is published until then.`;
  await push('social', 'post', 'Setup intro post', post, '', null);
  return made.slice(0, 3);
}

function sourceBits(source, row) {
  const bits = { source };
  if (source === EKA_SOURCE) bits.connector = 'eka';
  else if (source === OTHER_SOURCE) bits.connector = 'other';
  else bits.connector = '';
  if (row && row.external_id) bits.externalId = clip(String(row.external_id), 80);
  return bits;
}
function applyImport(c, rows, now, source = 'CSV') {
  let patients = 0, appointments = 0, updated = 0;
  const errors = [];
  for (const [i, row] of rows.entries()) {
    const type = String(row.type || '').toLowerCase();
    const isAppt = type === 'appointment' || type === 'visit' || (!type && row.when);
    try {
      if (!isAppt) {
        const name = cleanName(row.name || row.patient);
        if (/^\d(\.\d+)?e\+?\d+$/i.test(String(row.phone || '').trim())) throw new Error('The phone ' + row.phone + ' was shortened by Excel. Format the phone column as Text in Excel, then save the CSV again.');
        const phone = cleanPhone(row.phone || '');
        if (!phone && !cleanEmail(row.email || '')) throw new Error('Give a phone or an email.');
        const email = cleanEmail(row.email || '');
        let p = c.patients.find((x) => (phone && digits(x.phone) === digits(phone)) || (email && x.email === email));
        const last = row.last_visit || row.lastvisit || '';
        const lastIso = last ? (Date.parse(last) ? new Date(Date.parse(last)).toISOString() : (() => { throw new Error('last_visit must be a date.'); })()) : '';
        const value = row.value || row.lifetime_value || row.fee || '';
        if (!p) { p = { id: nid(c.patients), createdAt: new Date(now).toISOString(), demo: false, source }; c.patients.unshift(p); patients++; } else updated++;
        Object.assign(p, { name, phone: phone || p.phone || '', email: email || p.email || '', ...(lastIso ? { lastVisit: lastIso } : {}), ...(value !== '' ? { value: Number(String(value).replace(/[, ]/g, '')) || 0 } : {}), demo: false, ...sourceBits(source, row) });
      } else {
        const name = cleanName(row.name || row.patient);
        const phone = cleanPhone(row.phone || '');
        let p = c.patients.find((x) => x.name.toLowerCase() === name.toLowerCase() || (phone && digits(x.phone) === digits(phone)));
        if (!p) { p = { id: nid(c.patients), name, phone, email: cleanEmail(row.email || ''), createdAt: new Date(now).toISOString(), lastVisit: '', value: 0, demo: false, ...sourceBits(source, row) }; c.patients.unshift(p); patients++; }
        else Object.assign(p, sourceBits(source, row), { demo: false });
        const at = Date.parse(row.when || ''); if (!at) throw new Error('when must be a date-time.');
        const status = ['booked', 'completed', 'noshow', 'cancelled'].includes(String(row.status || 'booked').toLowerCase()) ? String(row.status || 'booked').toLowerCase() : 'booked';
        c.appointments.unshift({ id: nid(c.appointments), patientId: p.id, at: new Date(at).toISOString(), service: clip(row.service || 'Visit', 80), status, fee: Number(row.fee || 0) || 0, demo: false, reminder: null });
        appointments++;
      }
    } catch (e) { errors.push({ row: i + 2, message: e.message }); }
  }
  return { patients, appointments, updated, errors };
}

function requireClinic(c, HttpError) { if (!c || !c.role) throw new HttpError(409, 'no_role', 'Pick a role first.'); return c; }

function bad(HttpError, e) {
  if (e instanceof HttpError) throw e;
  throw new HttpError(e.status || 400, e.code || 'bad_request', e.message || 'Check that and try again.', e.extra);
}

async function mutate(ctx, fn) {
  const { st, email, withDataLock, HttpError } = ctx;
  return withDataLock(email, async () => {
    const c = requireClinic(await load(st, email), HttpError);
    const data = await loadData(st, email);
    if (c.role) RE.syncLeads(c); // leads shown in the dashboard (synced from enquiries) are on file before fn acts on them
    try { await fn(c, data); if (c.role) RE.syncLeads(c); } catch (e) { bad(HttpError, e); }
    const now = Date.now();
    syncWorkspace(data, c, now);
    if (!c.summary || c.summary.weekOf !== statsOf(c, now).weekStart) c.summary = { weekOf: statsOf(c, now).weekStart, text: baseSummary(c, statsOf(c, now)), at: now, demo: !!c.demo, biz: c.biz };
    await save(st, email, c);
    await saveData(st, email, data);
    return c;
  });
}

const hookHits = new Map();
function noteHook(key, HttpError) {
  const now = Date.now(), list = (hookHits.get(key) || []).filter((t) => now - t < 15 * 60e3);
  list.push(now); hookHits.set(key, list);
  if (list.length > 60) throw new HttpError(429, 'rate_limited', 'Too many connector posts. Try again in a few minutes.');
}
function hookSecretOk(got, want) {
  const a = Buffer.from(String(got || ''));
  const b = Buffer.from(String(want || ''));
  if (!want || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}
async function ingestRows(st, email, rows, source, withDataLock, HttpError) {
  const result = { patients: 0, appointments: 0, errors: [] };
  await withDataLock(email, async () => {
    const c = await load(st, email);
    if (!c || !c.role) throw new HttpError(409, 'no_role', 'Pick an industry before syncing records.');
    const data = await loadData(st, email);
    const r = applyImport(c, rows, Date.now(), source);
    Object.assign(result, r);
    if (!r.patients && !r.appointments) throw new HttpError(400, 'bad_request', r.errors[0] ? r.errors[0].message : 'Nothing matched.');
    syncWorkspace(data, c, Date.now());
    await save(st, email, c);
    await saveData(st, email, data);
  });
  return result;
}

export async function clinicPublic({ method, pathname, body, headers = {}, query, ip, st, json, HttpError, getUsers, saveUsers, hashPassword, signToken, presentUser, withDataLock }) {
  if (pathname === '/api/clinic/payments/razorpay' && method === 'POST') return razorpayWebhook({ body, headers, st, HttpError, withDataLock });
  if (pathname === '/api/clinic/whatsapp/webhook') return whatsappWebhook({ method, body, headers, query, st, HttpError, withDataLock });
  if (pathname === '/api/clinic/meta' && method === 'GET') {
    const google = !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
    return { product: 'AIdentify', hero: HERO, demoLogin: demoLoginAllowed(), email: demoLoginAllowed() ? DEMO_EMAIL : '', google, packs: publicPacks(), plans: PLANS, pricing: pricingPublic(), aiProviders: providerList(), credits: (await import('./credits.js')).creditsOn() };
  }
  if (pathname === '/api/clinic/demo' && method === 'POST') {
    if (!demoLoginAllowed()) throw new HttpError(404, 'not_found', 'The sample clinic sign-in is only on a local server.');
    const users = await getUsers(st);
    const email = DEMO_EMAIL;
    const prev = users[email];
    if (prev && prev.role && prev.role !== 'customer') throw new HttpError(409, 'exists', 'That email belongs to a staff account.');
    const sv = (prev && prev.sv) || 1;
    users[email] = { ...(prev || {}), name: (prev && prev.name) || 'Sample Clinic Owner', role: 'customer', hash: hashPassword(crypto.randomBytes(18).toString('base64url')), joined: (prev && prev.joined) || Date.now(), last: Date.now(), sv };
    await saveUsers(st, users);
    const token = await signToken(email, 'customer', sv);
    return { token, user: await presentUser(st, email, users[email]) };
  }
  const hook = pathname.match(/^\/api\/clinic\/connectors\/webhook\/([a-f0-9]{32})$/);
  if (hook) {
    if (method !== 'POST') throw new HttpError(405, 'method_not_allowed');
    const want = String(process.env.CLINIC_CONNECTOR_WEBHOOK_SECRET || '');
    if (!want) throw new HttpError(404, 'not_found', 'This webhook is not turned on.');
    const got = headers['x-aaas-connector-secret'] || '';
    if (!hookSecretOk(got, want)) throw new HttpError(401, 'unauthorized', 'The connector secret does not match.');
    noteHook(hook[1], HttpError);
    const hit = parse((await st.get(FKEY(hook[1])))?.v, null);
    if (!hit || !hit.email) throw new HttpError(404, 'not_found', 'This connector link is not active.');
    const payload = typeof body === 'string' ? parse(body, {}) : (body || {});
    let rows;
    try { rows = payload && payload.csv ? parseCsv(String(payload.csv)) : rowsFromWebhook(payload); }
    catch (e) { bad(HttpError, e); }
    const result = await ingestRows(st, hit.email, rows, OTHER_SOURCE, withDataLock, HttpError);
    return { ok: true, source: OTHER_SOURCE, ...result };
  }
  const book = pathname.match(/^\/book\/([a-f0-9]{32})$/);
  const form = pathname.match(/^\/api\/clinic\/form\/([a-f0-9]{32})$/);
  const token = (book || form)?.[1];
  if (!token) return undefined;
  const hit = parse((await st.get(FKEY(token)))?.v, null);
  if (!hit || !hit.email) throw new HttpError(404, 'not_found', 'This booking form is not active.');
  if (method === 'GET') {
    const ref = query && typeof query.get === 'function' ? query.get('ref') : '';
    return { __html: formHtml(token, await load(st, hit.email), ref) };
  }
  if (method !== 'POST') throw new HttpError(405, 'method_not_allowed');
  noteForm(ip, HttpError);
  const b = readForm(body, json);
  const name = cleanName(b.name);
  const phone = cleanPhone(b.phone || '');
  if (!phone) throw new HttpError(400, 'bad_request', 'Add a phone number so the desk can call back.');
  const email = cleanEmail(b.email || '');
  const message = clip(b.message || '', 1000);
  const serviceRaw = clip(b.service || '', 80);
  const when = b.when ? Date.parse(b.when) : 0;
  if (b.when && !when) throw new HttpError(400, 'bad_request', 'The time is not a valid date.');
  const out = await withDataLock(hit.email, async () => {
    const c = requireClinic(await load(st, hit.email), HttpError);
    assertWritable();
    const data = await loadData(st, hit.email);
    const service = serviceRaw || copyFor(c.role).visitName || 'Visit';
    const referrer = referralOf(c, b.ref);
    const source = referrer ? 'Referral' : 'Website form';
    let p = c.patients.find((x) => digits(x.phone) === digits(phone));
    if (!p) { p = { id: nid(c.patients), name, phone, email, lastVisit: '', value: 0, createdAt: new Date().toISOString(), demo: false, source }; ensureRef(p); c.patients.unshift(p); }
    else { p.name = name; if (email) p.email = email; ensureRef(p); }
    const enq = { id: nid(c.enquiries), name, phone, email, channel: 'Website', message: message || service, status: when ? 'booked' : 'new', at: new Date().toISOString(), demo: false, source, referredBy: referrer ? referrer.name : '' };
    c.enquiries.unshift(enq);
    let appointmentId = null;
    if (when) {
      const a = { id: nid(c.appointments), patientId: p.id, at: new Date(when).toISOString(), service, status: 'booked', fee: 0, demo: false, reminder: null, referral: !!referrer, referredBy: referrer ? referrer.name : '' };
      c.appointments.unshift(a); appointmentId = a.id;
    }
    syncWorkspace(data, c, Date.now());
    await save(st, hit.email, c); await saveData(st, hit.email, data);
    return { enquiryId: enq.id, appointmentId };
  });
  if (book) return { __html: thanksHtml() };
  return { ok: true, ...out };
}

const formHits = new Map();
function noteForm(ip, HttpError) {
  const now = Date.now(), list = (formHits.get(ip) || []).filter((t) => now - t < 15 * 60e3);
  list.push(now); formHits.set(ip, list);
  if (list.length > 30) throw new HttpError(429, 'rate_limited', 'Too many form submissions. Try again in a few minutes.');
}
function readForm(body, json) {
  if (typeof body === 'string' && body.trim().startsWith('{')) return json();
  if (typeof body === 'string' && body.includes('=')) return Object.fromEntries(new URLSearchParams(body).entries());
  return json();
}

function esc(s) { return String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch])); }
function safeRef(ref) { const s = String(ref || '').trim().toLowerCase(); return /^[a-f0-9]{10}$/.test(s) ? s : ''; }
function referralOf(c, code) {
  const ref = safeRef(code);
  if (!ref) return null;
  return (c.patients || []).find((p) => ensureRef(p) === ref) || null;
}
function formHtml(token, c, ref) {
  const cpy = copyFor(c && c.role);
  const visit = cpy.visit || 'visit';
  const service = cpy.visitName || 'Visit';
  const code = safeRef(ref);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Book · AIdentify</title>
<style>body{margin:0;font:16px/1.45 "Segoe UI",system-ui,sans-serif;background:#f4f6f8;color:#1b2430}main{max-width:440px;margin:48px auto;background:#fff;border:1px solid #e7eaee;border-radius:12px;padding:24px}h1{font-size:22px;margin:0 0 8px}p{color:#5c6b7a;margin:0 0 16px}label{display:block;font-size:13px;margin:12px 0 4px}input,textarea{width:100%;box-sizing:border-box;padding:10px 12px;border:1px solid #d5dbe3;border-radius:8px;font:inherit;font-size:16px}button{margin-top:16px;background:#0b5fff;color:#fff;border:0;border-radius:8px;padding:12px 16px;font:inherit;cursor:pointer;min-height:44px}small{display:block;margin-top:12px;color:#5c6b7a}@media (max-width:800px){main{margin:12px auto;padding:16px}h1{font-size:22px}}</style></head>
<body><main><h1>Book ${/^[aeiou]/i.test(visit) ? 'an' : 'a'} ${esc(visit)}</h1><p>Tell the desk what you need. This form only saves the enquiry. It does not send a text or an email.</p>
<form method="post" action="/book/${esc(token)}"><label>Name</label><input name="name" required maxlength="80"><label>Mobile number (10 digits)</label><input name="phone" required inputmode="numeric" maxlength="16" pattern="(\\+?91|0)?[ -]?[6-9][0-9]{4}[ -]?[0-9]{5}" title="10-digit mobile number" oninput="var d=this.value.replace(/\\D/g,'');if(d.length===12&&d.indexOf('91')===0)d=d.slice(2);else if(d.length===11&&d[0]==='0')d=d.slice(1);this.value=d.slice(0,10)"><label>What do you need?</label><textarea name="message" rows="3" maxlength="1000"></textarea><label>Preferred time (optional)</label><input name="when" type="datetime-local"><input type="hidden" name="service" value="${esc(service)}"><input type="hidden" name="ref" value="${esc(code)}"><button>Send to the desk</button></form>
<small>Sample rows are marked demo inside AIdentify. Do not enter a private history.</small>
<script>try{var q=new URLSearchParams(location.search).get('ref')||'';var i=document.querySelector('input[name=ref]');if(i&&/^[a-f0-9]{10}$/i.test(q))i.value=q.toLowerCase()}catch(e){}</script>
</main></body></html>`;
}
async function razorpayWebhook({ body, headers, st, HttpError, withDataLock }) {
  const secret = String(process.env.RAZORPAY_WEBHOOK_SECRET || '');
  if (!secret) throw new HttpError(404, 'not_found', 'This webhook is not turned on.');
  const raw = typeof body === 'string' ? body : JSON.stringify(body || {});
  let parsed;
  try {
    parsed = await readRazorpayWebhook({
      rawBody: raw, headers, secret,
      seen: async (id) => !!(parse((await st.get('as_cpayev:' + id))?.v, null) || {}).seen,
    });
  } catch (e) {
    throw new HttpError(e.status || 400, e.message === 'bad json' ? 'bad_request' : 'bad_signature', e.message || 'bad signature');
  }
  if (parsed.duplicate) return { ok: true, duplicate: true };
  const event = parsed.event || {};
  if (event.event !== 'payment_link.paid') return { ok: true, ignored: true };
  const plink = paymentLinkId(event);
  if (!/^plink_[A-Za-z0-9]{1,40}$/.test(plink)) throw new HttpError(400, 'bad_request', 'That payment link id is not valid.');
  const hit = parse((await st.get('as_cpay:' + plink))?.v, null);
  if (!hit || !hit.email) throw new HttpError(404, 'not_found', 'That payment link is not on file.');
  let paid = false;
  await withDataLock(hit.email, async () => {
    const c = await load(st, hit.email);
    if (!c) return;
    const inv = (c.invoices || []).find((x) => x.payId === plink || x.id === Number(hit.invoiceId));
    if (inv && inv.status !== 'paid') {
      inv.status = 'paid';
      inv.paidAt = new Date().toISOString();
      inv.paidVia = 'razorpay';
      paid = true;
    }
    if (parsed.id) {
      c.payEvents = Array.isArray(c.payEvents) ? c.payEvents : [];
      if (!c.payEvents.includes(parsed.id)) c.payEvents.push(parsed.id);
    }
    await save(st, hit.email, c);
  });
  if (parsed.id) await st.put('as_cpayev:' + parsed.id, JSON.stringify({ seen: true, email: hit.email }), Date.now());
  return { ok: true, paid };
}
function rememberWaPhone(c, phone) {
  const key = digits(phone);
  if (!/^\d{8,15}$/.test(key)) return '';
  c.waPhones = Array.isArray(c.waPhones) ? c.waPhones : [];
  if (!c.waPhones.includes(key)) c.waPhones.push(key);
  return key;
}
function waOptOf(c, phone) {
  const key = digits(phone);
  const row = c && c.waOpt && c.waOpt[key];
  return row && (row.status === 'in' || row.status === 'out') ? row.status : '';
}
// Who a draft is for: the person on file, else the pipeline lead, else the enquiry. Lead drafts go to WhatsApp only
// with the lead's consent (the draft then carries `to`); email needs an address on file.
function recipientOf(c, d) {
  const person = d.patientId ? (c.patients || []).find((x) => x.id === d.patientId) : null;
  const lead = d.leadId ? (c.leads || []).find((x) => x.id === d.leadId) : null;
  const enq = d.enquiryId ? (c.enquiries || []).find((x) => x.id === d.enquiryId) : null;
  const leadWa = lead && (lead.waConsent || d.kind === 'message') && !lead.optOut ? lead.phone : '';
  const phone = (person && person.phone) || d.to || leadWa || (enq && enq.phone) || (d.kind === 'weekly' ? c.phone : '');
  const mail = (person && person.email) || d.email || (lead && lead.email) || (enq && enq.email) || '';
  return { person, lead, enq, phone: digits(phone), mail: String(mail || '').trim(), name: (person || lead || enq || {}).name || '' };
}
const subjectOf = (c, d) => {
  let title = cutFrom(String(d.title || 'A message'), /\sfor\s/i).trimEnd(); // "… for <someone>" at the end is dropped
  title = title.replace(/^Message to [^\r\n\u2028\u2029]*$/i, 'A message');
  return clip(title + ' from ' + (c.biz || 'us'), 120);
};
// One approved draft -> really sent, in this order: (1) WhatsApp from the business's own phone (free QR link);
// (2) the paid WhatsApp API when the server has one; (3) email from the owner's own Gmail (app password, Google
// sign-in or Composio). If none can send, the draft says so plainly and keeps its WhatsApp and email links.
async function deliverApprovedDraft(st, email, c, d, secret) {
  const R0 = recipientOf(c, d);
  const mark = (status, via, note) => { d.delivery = { status, via, at: Date.now(), note }; return note; };
  if (R0.lead && R0.lead.optOut && !d.internal) return mark('blocked', '', 'Approved. Not sent: this customer asked not to be contacted.');
  // internal notes (sales rep, doctor, counsellor): to the business's own email, else its own WhatsApp
  if (d.internal) {
    const own = (c.profile && (c.profile.frontDeskEmail || c.profile.contactEmail)) || email;
    try { const r = await sendEmailOwn(st, email, secret, own, subjectOf(c, d), d.body); return mark('sent', r.via, 'Sent to ' + own + ' by email (' + r.via + ').'); }
    catch (e) { /* fall through to WhatsApp to the business's own number */ }
    if (digits(c.phone) && !c.demo && waqrLinked(email)) {
      try { await sendToCustomer(email, digits(c.phone), d.body); return mark('sent', 'whatsapp', 'Sent to your own WhatsApp.'); } catch { /* below */ }
    }
    return mark('manual', '', 'Approved. Nothing was sent: this is a note for your team. Copy it, or connect Gmail (Settings › Integrations) to have it emailed to ' + own + '.');
  }
  const to = R0.phone;
  const errs = [];
  // 1. The free channel: the business's own WhatsApp, linked by QR. One approved message, one person.
  if (to && !c.demo && !d.demo && waqrLinked(email)) {
    const opt = R0.person ? (R0.person.waOpt || waOptOf(c, to)) : waOptOf(c, to);
    if (opt === 'out') errs.push('opted out of WhatsApp');
    else {
      try {
        const r = await sendToCustomer(email, to, d.body);
        d.waMessageId = r.id; d.waStatus = 'sent'; d.waProvider = 'qr';
        noteOutbound(c, to, d.body, new Date().toISOString(), r.id);
        return mark('sent', 'whatsapp', 'Sent on WhatsApp to ' + (R0.name || '+' + to) + ' from your own number.');
      } catch (e) { d.waStatus = 'failed'; errs.push('WhatsApp: ' + (e.message || 'did not take the message')); }
    }
  }
  // 2. The paid official API (bulk marketing), when a key is set on the server.
  const cfg = waEnv();
  if (to && cfg.configured) {
    const owner = !!(digits(c.phone) && to === digits(c.phone));
    const decision = sendDecision({ configured: cfg.configured, demo: !!c.demo, opt: R0.person ? (R0.person.waOpt || waOptOf(c, to)) : waOptOf(c, to), to, owner });
    if (decision.send) {
      let sent = null;
      try { sent = await sendTemplate({ to, body: d.body }); } catch { sent = null; }
      if (sent && sent.sent && /^[A-Za-z0-9._=-]{1,160}$/.test(sent.id || '')) {
        d.waMessageId = sent.id; d.waStatus = 'sent'; d.waProvider = sent.provider;
        c.waIds = Array.isArray(c.waIds) ? c.waIds : [];
        if (!c.waIds.includes(sent.id)) c.waIds.push(sent.id);
        rememberWaPhone(c, to);
        await st.put('as_cwamid:' + sent.id, JSON.stringify({ email, draftId: d.id }), Date.now());
        await st.put('as_cwaphone:' + to, JSON.stringify({ email }), Date.now());
        return mark('sent', 'whatsapp-api', 'Sent on WhatsApp (' + (sent.provider === 'gupshup' ? 'Gupshup' : 'Meta') + ').');
      }
      d.waStatus = 'failed'; errs.push('WhatsApp API did not accept the template');
    } else if (decision.reason === 'no_opt_in') errs.push('no WhatsApp opt-in for the paid API');
    else if (decision.reason === 'opt_out' && !errs.includes('opted out of WhatsApp')) errs.push('opted out of WhatsApp');
  }
  // 3. Email from the owner's own Gmail.
  if (R0.mail && !c.demo && !d.demo) {
    try {
      const r = await sendEmailOwn(st, email, secret, R0.mail, subjectOf(c, d), d.body + (c.biz ? '\n\n' + c.biz + (c.phone ? ' · ' + c.phone : '') : ''));
      return mark('sent', 'email', 'Sent by email to ' + R0.mail + ' (' + r.via + ').');
    } catch (e) { errs.push('email: ' + String(e.message || e).slice(0, 140)); }
  }
  const how = [];
  if (to && !waqrLinked(email)) how.push(waqrRuntime().available ? 'connect your WhatsApp in Settings › Integrations (free, scan a QR code)' : 'open the WhatsApp link on your phone (WhatsApp connection is coming soon)');
  if (!R0.mail) how.push(to ? 'or add their email' : 'add their phone or email');
  else if (!errs.some((x) => x.startsWith('email'))) how.push('or connect Gmail in Settings › Integrations');
  if (!to && !R0.mail) return mark('manual', '', 'Approved. Nothing was sent: there is no phone or email on file for ' + (R0.name || 'this person') + '.');
  return mark('manual', '', 'Approved. Nothing was sent automatically' + (errs.length ? ' (' + errs.join('; ') + ')' : '') + '. To send it yourself, use the WhatsApp or email link on the draft' + (how.length ? '; to send automatically, ' + how.join(' ') : '') + '.');
}
async function sendEmailOwn(st, email, secret, to, subject, body) {
  if (!secret) throw new Error('email is not available here');
  const { sendEmail } = await import('./mailer.js');
  return sendEmail({ st, email, secret, to, subject, body, ownOnly: true });
}
const NETWORKS = ['Instagram', 'Facebook', 'LinkedIn', 'X'];
const IMG_RE = /(https?:\/\/[^\s?]*\.(?:png|jpe?g|webp)(?:\?[^\s]*)?|\/api\/media\/[a-f0-9]{32}\.(?:png|jpg|webp))/i;
const netsIn = (t) => NETWORKS.filter((n) => (n === 'X' ? /\bX\b|twitter|\btweet/i : new RegExp('\\b' + n, 'i')).test(String(t || '')));
// the words of a post without picture lines/links (the picture travels separately)
const postText = (t) => String(t || '').split('\n').filter((l) => !/^\s*(Image attached by the user|Picture|Image)\s*:/i.test(l)).join('\n')
  .split(/(\s+)/).filter((part) => {
    const marker = part.toLowerCase().indexOf('/api/media/');
    return marker < 0 || !/^\/api\/media\/[a-f0-9]{32}\.(?:png|jpg|webp)\S*$/i.test(part.slice(marker));
  }).join('').replace(/\n{3,}/g, '\n\n').trim();
// Chief's publish_social_post: ONE post on Social Media with its picture + ONE approval. Approving it publishes it
// (same steps as Social Media). The same post already waiting or sent in the last day is returned instead of a copy.
export async function queueSocialPost(st, email, { text, platforms, image, when, aid }, withDataLock) {
  const words = postText(text).slice(0, 3000), nets = pickPlatforms(platforms);
  if (words.length < 3) throw new Error('Give the post text.');
  if (!nets.length) throw new Error('Say which networks: Instagram, Facebook, LinkedIn or X.');
  const pic = String(image || '').trim().match(IMG_RE)?.[0] || '';
  const at = when && Date.parse(when) && Date.parse(when) > Date.now() + 2 * 3600e3 ? new Date(Date.parse(when)).toISOString() : new Date().toISOString();
  let out = null;
  await withDataLock(email, async () => {
    const c = await load(st, email); if (!c || !c.role) throw new Error('Set up the business in the owner app first.');
    c.posts = Array.isArray(c.posts) ? c.posts : []; c.drafts = Array.isArray(c.drafts) ? c.drafts : [];
    const key = (t) => postText(t).replace(/\s+/g, ' ').toLowerCase().slice(0, 200);
    const dup = c.posts.find((p) => p.source === 'Chief' && key(p.text) === key(words) && [...(p.platforms || [])].sort((a, b) => String(a).localeCompare(String(b))).join() === [...nets].sort((a, b) => String(a).localeCompare(String(b))).join() && (p.status === 'draft' || Date.now() - Date.parse(p.at || 0) < 86400e3 || (p.publish && Date.now() - (p.publish.at || 0) < 86400e3)) && p.status !== 'rejected');
    if (dup) { out = { post: dup, existing: true }; return; }
    const ap = await queueApproval(st, email, { aid: aid || 'assistant', summary: 'Social post on ' + nets.join(', ') + ': ' + clip(words.replace(/\s+/g, ' '), 90), request: words + (pic ? '\nPicture: ' + pic : '') });
    const post = { id: nid(c.posts), at, text: words, image: pic, status: 'draft', approvalId: ap.id, topic: clip(words.replace(/\s+/g, ' '), 80), platforms: nets, demo: !!c.demo, source: 'Chief' };
    c.posts.unshift(post);
    c.drafts.unshift({ id: nid(c.drafts), agent: 'social', kind: 'post', title: 'Social post (' + nets.join(', ') + ')', body: words, waLink: '', status: 'pending', approvalId: ap.id, at: Date.now() });
    await save(st, email, c);
    out = { post, approval: ap };
  });
  return out;
}
function pickPlatforms(v) { const want = (Array.isArray(v) ? v : String(v || '').split(',')).map((x) => String(x).trim().toLowerCase()); return NETWORKS.filter((n) => want.includes(n.toLowerCase())); }
// One decision, one result, wherever it was made. The Approvals page and Chief's Approve / Deny / Always allow
// buttons both end here, so a draft approved in Chief is approved in the owner app as well (and the other way round).
// A social post Chief drafted on its own is put on the Social Media calendar when approved.
// ---------- publishing approved posts (Chief + the connected Composio accounts) ----------
const PUBLISHING = new Set();
const postImage = (p) => { const m = String(p.image || p.media || '').trim() || (String(p.text || '').match(/(https?:\/\/[^\s?]*\.(?:png|jpe?g|webp)|\/api\/media\/[a-f0-9]{32}\.(?:png|jpg|webp))/i) || [])[0] || ''; return m; };
export function parseReport(answer, platforms) {
  const t = String(answer || ''), links = [...new Set((t.match(/https?:\/\/[^\s)\]>"']+/g) || []).filter((u) => /facebook\.com|fb\.com|instagram\.com|linkedin\.com|x\.com|twitter\.com/i.test(u)))];
  const per = (platforms || []).map((n) => { const key = /x/i.test(n) && n.length < 12 ? '(x|twitter)' : n.split(/[ /]/)[0]; const line = (t.split('\n').find((l) => new RegExp('^\\W*' + key, 'i').test(l.trim())) || ''); return { network: n, ok: /published/i.test(line) && !/failed|not published|couldn/i.test(line), line: clip(line.replace(/^[-*\s]+/, ''), 300) }; });
  for (const x of per) if (!x.ok && /\bmanual\b/i.test(x.line)) x.manual = true;
  const okN = per.filter((x) => x.ok).length, manN = per.filter((x) => x.manual).length;
  const status = okN && okN === per.length ? 'published' : manN && manN === per.length ? 'manual' : okN && okN + manN === per.length ? 'partial' : okN ? 'partial' : 'failed';
  return { status, per, links };
}
// Runs in the background: the approval answers at once; the post shows "Publishing…" then the result.
export function startPublish(st, email, postId, withDataLock) {
  const key = email + '|' + postId;
  if (PUBLISHING.has(key)) return false;
  PUBLISHING.add(key);
  (async () => {
    let post = null;
    await withDataLock(email, async () => { const c = await load(st, email); post = c && (c.posts || []).find((p) => p.id === postId); if (post) { post.publish = { status: 'publishing', at: Date.now() }; await save(st, email, c); } });
    if (!post) return;
    let report, err = '';
    try {
      const { runPostPublisher } = await import('./backend.js');
      let image = postImage(post);
      if (image && image.startsWith('/api/media/')) { try { const { publicMediaUrl } = await import('./media.js'); image = await publicMediaUrl(image); } catch { /* Chief retries with a public link */ } }
      const out = await runPostPublisher({ st, email, text: post.text, platforms: post.platforms, image });
      report = parseReport(out && out.answer, post.platforms); report.answer = clip(out && out.answer, 3000);
    } catch (e) { err = String(e.message || e).slice(0, 400); }
    await withDataLock(email, async () => {
      const c = await load(st, email), p = c && (c.posts || []).find((x) => x.id === postId); if (!p) return;
      p.publish = err ? { status: 'failed', at: Date.now(), answer: 'Could not start publishing: ' + err, per: [], links: [] } : { at: Date.now(), ...report };
      if (p.publish.status === 'published') p.status = 'published';
      await save(st, email, c);
    });
  })().catch((e) => console.error('publish', e.message)).finally(() => PUBLISHING.delete(key));
  return true;
}
// Approved posts for a later date wait in one small index; the minute ticker publishes them when due.
async function queueDuePost(st, email, p) {
  const list = parse((await st.get('as_postdue'))?.v, []) || [];
  if (!list.some((x) => x.email === email && x.id === p.id)) list.push({ email, id: p.id, at: p.at });
  await st.put('as_postdue', JSON.stringify(list.slice(-2000)), Date.now());
}
export async function publishDuePosts(st, now, withDataLock) {
  const list = parse((await st.get('as_postdue'))?.v, []) || [];
  const due = list.filter((x) => Date.parse(x.at) <= now), rest = list.filter((x) => Date.parse(x.at) > now);
  if (!due.length) return 0;
  await st.put('as_postdue', JSON.stringify(rest), Date.now());
  for (const x of due) startPublish(st, x.email, x.id, withDataLock);
  return due.length;
}
export async function clinicAfterDecision(st, email, approval, withDataLock, secret) {
  const id = approval.id; let resultNote = ''; const toPublish = [];
  await withDataLock(email, async () => {
    const c = await load(st, email); if (!c || !c.role) return;
    const data = await loadData(st, email);
    const ok = approval.status === 'done', no = approval.status === 'declined';
    let touched = false;
    for (const d of c.drafts || []) if (d.approvalId === id) {
      touched = true;
      d.status = ok ? 'approved' : no ? 'rejected' : d.status; d.decidedAt = Date.now(); d.result = approval.result || '';
      if (ok && d.kind === 'followup' && d.patientId) {
        const person = (c.patients || []).find((x) => x.id === d.patientId);
        if (person && isConnectorSource(person.source)) person.broughtBack = true;
      }
      if (ok) {
        const note = await deliverApprovedDraft(st, email, c, d, secret);
        if (note) { d.result = note; resultNote = note; }
      }
    }
    for (const p of c.posts || []) if (p.approvalId === id) { touched = true; if (ok) { p.status = 'scheduled'; toPublish.push(p); } if (no) p.status = 'rejected'; }
    for (const a of c.appointments || []) if (a.reminder && a.reminder.approvalId === id) { touched = true; a.reminder.status = ok ? 'approved' : no ? 'rejected' : a.reminder.status; a.reminder.result = approval.result || ''; }
    for (const inv of c.invoices || []) if (inv.reminder && inv.reminder.approvalId === id) { touched = true; inv.reminder.status = ok ? 'approved' : no ? 'rejected' : inv.reminder.status; }
    const about = (approval.summary || '') + ' ' + (approval.app || '');
    const socialDraft = /(social|instagram|facebook|linkedin|twitter)\b[\s\S]*\b(post|publish|share|upload|tweet)|\b(post|publish|share|upload|tweet)\w*\b[\s\S]*(instagram|facebook|linkedin|twitter|\bX\b)/i.test(about) || /^(instagram|facebook|linkedin|twitter|x|cx:(instagram|facebook|linkedin|twitter))$/i.test(String(approval.app || ''));
    if (!touched && ok && approval.kind === 'draft' && socialDraft) {
      const day = (about.match(/\b(20\d\d-\d\d-\d\d)\b/) || [])[1];
      const at = day && Date.parse(day + 'T09:00:00+05:30') > Date.now() - DAY ? new Date(day + 'T09:00:00+05:30') : new Date(Date.now() + DAY);
      const platforms = netsIn(about + ' ' + String(approval.app || '').replace(/^cx:/, ''));
      c.posts = Array.isArray(c.posts) ? c.posts : [];
      const reqText = String(approval.request || approval.summary || '');
      const np = { id: nid(c.posts), at: new Date().toISOString(), text: postText(reqText).slice(0, 4000) || reqText.slice(0, 4000), image: (reqText.match(IMG_RE) || [])[0] || '', status: 'scheduled', approvalId: id, topic: clip(approval.summary, 80), platforms: platforms.length ? platforms : ['Instagram'], demo: false, source: 'Chief' };
      if (day && Date.parse(day + 'T09:00:00+05:30') > Date.now() + 2 * 3600e3) np.at = new Date(day + 'T09:00:00+05:30').toISOString();
      void at; c.posts.unshift(np); toPublish.push(np);
      touched = true;
    }
    // An approved post goes out: now when it is due (within 2 hours), else on its date (the minute ticker).
    const now0 = Date.now(), nowList = [], later = [];
    for (const p of toPublish) { if (p.demo || c.demo) continue; if (Date.parse(p.at) <= now0 + 2 * 3600e3) { p.publish = { status: 'publishing', at: now0 }; nowList.push(p); } else later.push(p); }
    if (nowList.length) resultNote = 'Approved. Publishing now on ' + [...new Set(nowList.flatMap((p) => p.platforms || []))].join(', ') + ' with its picture. The live link (or the exact error) shows on Social Media in a minute or two.';
    else if (later.length) resultNote = 'Approved. It will be published on ' + new Date(later[0].at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' }) + ' with its picture, on the connected accounts.';
    toPublish.length = 0; toPublish.push(...nowList.map((p) => p.id)); for (const p of later) await queueDuePost(st, email, p);
    if (!touched) return;
    syncWorkspace(data, c, Date.now());
    await save(st, email, c); await saveData(st, email, data);
  });
  for (const pid of toPublish) startPublish(st, email, pid, withDataLock);
  if (resultNote) {
    const { withApprovals } = await import('./appr-store.js');
    await withApprovals(st, email, (all) => { const a = all.find((x) => x.id === id); if (a) a.result = resultNote; });
    approval.result = resultNote;
  }
  return resultNote;
}
// Chief's fast path: plain questions about the business's own records are answered straight from the records,
// with no AI call (about 10 ms instead of several seconds, and no tokens). Anything that asks Chief to write, send,
// book or decide still goes to the AI.
export async function clinicQuickAnswer(st, email, q) {
  const text = String(q || '').trim();
  if (!text || text.length > 140 || /\b(draft|write|send|post|create|book|remind|schedule a|reply|message|email|add|new (enquiry|lead|client|customer)|update|change|cancel|delete|remove|mark|why|should|suggest|idea|plan|improve|explain|compare)\b/i.test(text)) return null;
  const c = await load(st, email);
  if (!c || !c.role) return null;
  const v = view(c, Date.now()), L = v.labels || {}, inrs = (n) => '₹' + Math.round(Number(n) || 0).toLocaleString('en-IN');
  const name = (id) => ((c.patients || []).find((p) => p.id === id) || {}).name || 'Unknown';
  const dayOf = (iso) => new Date(Date.parse(iso) + 5.5 * 3600e3).toISOString().slice(0, 10);
  const today = dayOf(new Date().toISOString());
  const t = text.toLowerCase(), parts = []; let hitLeads = false;
  if (/(hot|warm|cold) leads?|site visits?|pipeline|leads? (due|to follow)|closed won|how many leads|lost leads?|(meetings?|calls?|trials?|demos?|consultations?|appointments?) booked/.test(t)) {
    const f = RE.flowView(RE.syncLeads(c), Date.now()), W = f.words, row = (l) => `- ${l.name} · ${l.stageName} · score ${l.score}${l.req.budget ? ' · ' + RE.inr(l.req.budget) : ''}`;
    const cat = (t.match(/\b(hot|warm|cold) leads?/) || [])[1];
    hitLeads = true;
    if (cat) { const r = f.leads.filter((l) => l.category === cat && RE.OPEN_STAGES.includes(l.stage)); parts.push(r.length ? `${r.length} ${cat} lead${r.length === 1 ? '' : 's'}:\n` + r.slice(0, 10).map(row).join('\n') : `No ${cat} leads right now.`); }
    else if (/site visits?|booked/.test(t)) { const r = f.leads.filter((l) => l.stage === 'visit'), m = W.kind === 're' ? 'site visit' : W.meet; parts.push(r.length ? `${r.length} ${m}${r.length === 1 ? '' : 's'} booked:\n` + r.map((l) => `- ${l.name} · ${new Date(l.visit.at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' })}`).join('\n') : (W.kind === 're' ? 'No site visits are booked. Open Front Desk › Pipeline to book one.' : `No ${m} is booked from the pipeline. Open Front Desk › Pipeline to book one.`)); }
    else if (/due|to follow/.test(t)) { const r = f.leads.filter((l) => l.due); parts.push(r.length ? `${r.length} lead${r.length === 1 ? '' : 's'} due for follow-up:\n` + r.slice(0, 10).map(row).join('\n') : 'No follow-ups are due today.'); }
    else { const R = f.report; parts.push(`Pipeline: ${cnt(R.open, 'open lead')} (${R.hot} hot, ${R.warm} warm, ${R.cold} cold). ${R.dueToday} due for follow-up. ${R.won} ${W.won}${R.wonValue ? ' worth ' + RE.inr(R.wonValue) : ''}, ${R.lost} lost. Conversion ${R.conversion}%.`); }
  }
  const list = (rows, more) => rows.slice(0, 10).map((r) => '- ' + r).join('\n') + (more > 10 ? `\n…and ${more - 10} more.` : '');
  if (/(unpaid|not paid|payments? (due|pending)|pending payments?|outstanding|overdue|who owes|dues\b)/.test(t)) {
    const inv = (v.invoices || []).filter((i) => i.state !== 'paid');
    if (!inv.length) parts.push('No unpaid invoices. Everything issued so far is paid.');
    else parts.push(`${inv.length} unpaid invoice${inv.length === 1 ? '' : 's'}, ${inrs(inv.reduce((a, i) => a + Number(i.total || 0), 0))} in total:\n` + list(inv.map((i) => `${i.number} · ${name(i.patientId)} · ${inrs(i.total)} · ${i.state}`), inv.length) + '\nOpen Billing & Invoicing to queue a reminder.');

  }
  if (/\btoday\b/.test(t) && /(schedule|appointment|booking|visit|session|class|call|order|who is coming|what.*(have|do i))/.test(t)) {
    const ap = (c.appointments || []).filter((a) => a.status === 'booked' && dayOf(a.at) === today);
    if (!ap.length) parts.push(`Nothing is booked for today. Use Front Desk › ${L.bookAction || 'Book'} to add one.`);
    else parts.push(`Today: ${ap.length} ${L.visit || 'booking'}${ap.length === 1 ? '' : 's'}.\n` + list(ap.map((a) => `${new Date(a.at).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' })} · ${name(a.patientId)} · ${a.service}`), ap.length));

  }
  if (/\bdrafts?\b|waiting for (my )?approval|pending approvals?|to approve|approvals? (waiting|pending)/.test(t)) {
    const pend = (c.drafts || []).filter((d) => d.status === 'pending'), posts = (c.posts || []).filter((p) => p.status === 'draft');
    if (!pend.length && !posts.length) parts.push('Nothing is waiting for your approval.');
    else parts.push(`${pend.length + posts.length} waiting for your approval:\n` + [...pend.slice(0, 10).map((d) => `- ${d.title}${d.at ? ' · ' + istDate(d.at) : ''}`), ...posts.slice(0, 5).map((p) => `- Social post: ${clip(p.topic || p.text, 60)}`)].join('\n') + '\nOpen Approvals to approve or reject them.');

  }
  if ((!hitLeads || /(enquir|inquir)/.test(t)) && /(open|new|pending|how many|show|list|my|all|latest|recent) (my )?(enquir|inquir)|(enquir|inquir)\w* (open|today|this week|list)|^enquir|^inquir|(open|new|pending) leads?\b/.test(t)) {
    const en = (c.enquiries || []).filter((e) => e.status === 'new');
    if (!en.length) parts.push('No open enquiries right now.');
    else parts.push(`${en.length} open enquir${en.length === 1 ? 'y' : 'ies'}:\n` + list(en.map((e) => `${e.name} · ${e.channel} · ${e.phone}${e.message ? ' · “' + String(e.message).slice(0, 60) + '”' : ''}`), en.length));

  }
  if (/(who|which|list|show).*(follow.?up|gone quiet|recall|lapsed|not (come|visited)|inactive)|needs? (a )?follow.?up/.test(t)) {
    const cut = Date.now() - 180 * DAY, quiet = (c.patients || []).filter((p) => p.lastVisit && Date.parse(p.lastVisit) < cut);
    if (!quiet.length) parts.push(`No ${L.who || 'customers'} have gone quiet. Nobody is past 6 months without a ${L.visit || 'visit'}.`);
    else parts.push(`${quiet.length} ${L.who || 'customers'} with no ${L.visit || 'visit'} in 6 months:\n` + list(quiet.map((p) => `${p.name} · ${p.phone} · last ${dayOf(p.lastVisit)}`), quiet.length) + '\nOpen Front Desk › Follow-ups to draft a message.');

  }
  if (/(revenue|earned|earning|sales|collected|income|made).*(month|so far)|this month.*(revenue|sales|earn|collect)/.test(t)) {
    const s = v.stats || {};
    parts.push(`Paid this month: ${inrs(s.revenue || 0)}. Still due: ${inrs((v.invoices || []).filter((i) => i.state !== 'paid').reduce((a, i) => a + Number(i.total || 0), 0))}.`);
  }
  if (/how many (customers|patients|clients|members|students|contacts|people)/.test(t)) parts.push(`${(c.patients || []).length} ${L.who || 'customers'} on file, and ${cnt((c.enquiries || []).filter((e) => e.status === 'new').length, 'open enquiry')}.`);
  return parts.length ? parts.join('\n\n') : null;
}
function stripSamples(c) {
  for (const k of ['patients', 'appointments', 'enquiries', 'invoices', 'drafts', 'posts', 'leads']) c[k] = [];
  c.toneExamples = []; c.usage = []; c.payIds = []; c.summary = { text: 'No activity yet. Add your first enquiry in Front Desk.', at: Date.now() };
  c.connectors = c.connectors && typeof c.connectors === 'object' ? Object.fromEntries(Object.entries(c.connectors).filter(([, v]) => !(v && v.demo))) : c.connectors;
}
// A customer's WhatsApp message to the QR-linked number: known people go to their thread, unknown numbers to
// an Accept / Decline card, declined numbers are dropped. Called by lib/waqr.js (live) and the channels mock.
export async function clinicWaInbound(st, email, { from, name, text, id }) {
  const { withDataLock } = await import('./backend.js');
  let out = { route: 'ignored' };
  await withDataLock(email, async () => {
    const c = await load(st, email);
    if (!c || !c.role) return;
    out = triageInbound(c, { from, name, text, id, at: new Date().toISOString() });
    if (out.route === 'known' || out.route === 'triage') {
      await save(st, email, c);
      const data = await loadData(st, email); syncWorkspace(data, c, Date.now()); await saveData(st, email, data);
    }
  });
  return { route: out.route };
}
async function applyWaStatus(st, row, withDataLock) {
  if (!/^[A-Za-z0-9._=-]{1,160}$/.test(row.id || '')) return;
  const hit = parse((await st.get('as_cwamid:' + row.id))?.v, null);
  if (!hit || !hit.email) return;
  await withDataLock(hit.email, async () => {
    const c = await load(st, hit.email);
    if (!c) return;
    const d = (c.drafts || []).find((x) => x.waMessageId === row.id);
    if (d) d.waStatus = nextWaStatus(d.waStatus, row.status);
    await save(st, hit.email, c);
  });
}
async function applyWaInbound(st, msg, withDataLock) {
  const word = optWord(msg.text);
  if (!word || !/^\d{8,15}$/.test(msg.from || '')) return;
  const hit = parse((await st.get('as_cwaphone:' + msg.from))?.v, null);
  if (!hit || !hit.email) return;
  await withDataLock(hit.email, async () => {
    const c = await load(st, hit.email);
    if (!c) return;
    c.waOpt = c.waOpt && typeof c.waOpt === 'object' ? c.waOpt : {};
    c.waOpt[msg.from] = { status: word, at: new Date().toISOString(), source: 'whatsapp' };
    const person = (c.patients || []).find((p) => digits(p.phone) === msg.from);
    if (person) person.waOpt = word;
    rememberWaPhone(c, msg.from);
    await save(st, hit.email, c);
  });
}
async function whatsappWebhook({ method, body, headers, query, st, HttpError, withDataLock }) {
  const cfg = waEnv();
  if (!cfg.configured) throw new HttpError(404, 'not_found', 'This webhook is not turned on.');
  if (method === 'GET') {
    if (cfg.id !== 'meta') throw new HttpError(404, 'not_found', 'This webhook is not turned on.');
    const mode = query && query.get ? query.get('hub.mode') : '';
    const token = query && query.get ? query.get('hub.verify_token') : '';
    const challenge = query && query.get ? query.get('hub.challenge') : '';
    if (mode !== 'subscribe' || !safeEqual(token, cfg.metaVerify)) throw new HttpError(403, 'bad_signature', 'Webhook verification failed.');
    if (!/^[\w.\-]{1,200}$/.test(String(challenge || ''))) throw new HttpError(400, 'bad_request', 'That challenge is not valid.');
    return { __text: String(challenge) };
  }
  if (method !== 'POST') throw new HttpError(405, 'method_not_allowed');
  const raw = typeof body === 'string' ? body : JSON.stringify(body || {});
  if (cfg.id === 'meta') {
    if (!cfg.metaSecret) throw new HttpError(404, 'not_found', 'This webhook is not turned on.');
    if (!safeEqual(headers['x-hub-signature-256'] || '', metaSignature(raw, cfg.metaSecret))) throw new HttpError(401, 'bad_signature', 'Webhook signature does not match.');
  } else if (!cfg.webhookSecret || !safeEqual(headers['x-aaas-wa-secret'] || '', cfg.webhookSecret)) {
    throw new HttpError(cfg.webhookSecret ? 401 : 404, cfg.webhookSecret ? 'bad_signature' : 'not_found', cfg.webhookSecret ? 'Webhook signature does not match.' : 'This webhook is not turned on.');
  }
  let event;
  try { event = JSON.parse(raw); } catch { throw new HttpError(400, 'bad_request', 'bad json'); }
  const parsed = parseWaWebhook(cfg.id, event);
  for (const row of parsed.statuses) await applyWaStatus(st, row, withDataLock);
  for (const msg of parsed.inbound) await applyWaInbound(st, msg, withDataLock);
  return { ok: true };
}
function thanksHtml() {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Received · AIdentify</title>
<style>body{margin:0;font:16px/1.45 "Segoe UI",system-ui,sans-serif;background:#f4f6f8;color:#1b2430}main{max-width:440px;margin:48px auto;background:#fff;border:1px solid #e7eaee;border-radius:12px;padding:24px}h1{font-size:22px;margin:0 0 8px}p{color:#5c6b7a}</style></head>
<body><main><h1>Received</h1><p>The desk has the enquiry. Nothing was emailed or texted. Someone on the team will confirm.</p></main></body></html>`;
}

export async function clinicRoutes(ctx) {
  const { method, pathname, st, email, HttpError, json, ip, secret, wpSearch, wpChunks, withDataLock, userName, staff } = ctx;
  const ai = async (...args) => {
    const card = await byokSummary(st, email, secret);
    const msg = clinicAiBlock(card);
    if (msg) throw new HttpError(403, 'needs_ai_key', msg);
    return ctx.ai(...args);
  };
  if (staff) throw new HttpError(403, 'customers_only', 'The clinic team is for customer accounts.');
  const now = Date.now();
  const body = method === 'GET' ? {} : json();
  if (method === 'POST' && pathname !== '/api/clinic/plan' && pathname !== '/api/clinic/setup/call') {
    const existing = await load(st, email);
    if (existing && existing.role) assertWritable();
  }

  if (pathname === '/api/clinic' && method === 'GET') {
    let c = await load(st, email);
    if (c && c.role && c.chatRepair !== 2) { try { await repairChatContacts(st, email, withDataLock); c = await load(st, email); } catch (e) { console.error('chat repair:', e.message); } }
    if (!c || !c.role) return { product: 'AIdentify', hero: HERO, role: '', needsRole: true, plan: (c && c.plan) || '', pitch: HERO, account: email, biz: (c && c.biz) || '', city: (c && c.city) || '', aiKey: await byokSummary(st, email, secret), profile: (c && c.profile) || blank().profile, packs: publicPacks(), plans: PLANS, pricing: pricingPublic(), setupCall: (c && c.setupCall) || null };
    return presentClinic(st, email, c, now, {}, secret);
  }
  if (pathname === '/api/clinic/plan' && method === 'POST') {
    const id = String(body.plan || '');
    if (!PLANS.some((p) => p.id === id)) throw new HttpError(400, 'bad_plan', 'Pick a plan from the list.');
    // Paid plans start only when a UPI payment is approved by the platform (lib/payments.js), never by a click.
    if (PLANS.find((p) => p.id === id).priceInr > 0) throw new HttpError(402, 'pay_first', 'Pay for this plan by UPI in Settings › Plan & billing. It starts once the payment is confirmed.');
    await withDataLock(email, async () => {
      const cur = (await load(st, email)) || blank();
      cur.plan = id;
      await save(st, email, cur);
    });
    const saved = await load(st, email);
    if (!saved.role) return { product: 'AIdentify', hero: HERO, role: '', needsRole: true, plan: saved.plan || '', pitch: HERO, account: email, biz: saved.biz || '', city: saved.city || '', aiKey: await byokSummary(st, email, secret), profile: saved.profile || blank().profile, packs: publicPacks(), plans: PLANS, pricing: pricingPublic(), setupCall: saved.setupCall || null };
    return presentClinic(st, email, saved, now, {}, secret);
  }
  if (pathname === '/api/clinic/profile' && method === 'POST') {
    // Same rules as the onboarding page (lib/onboarding-rules.js). Only the fields that were sent are checked.
    const R = globalThis.OBRules;
    const sent = { ...body }; if (sent.biz === undefined && sent.name !== undefined) sent.biz = sent.name;
    const roleNow = ((await load(st, email)) || {}).role || (packOf(body.role) ? body.role : '');
    const chk = R.profile(sent, body.final ? ['biz', 'locations', 'services', 'audience'] : [], roleNow);
    if (!chk.ok) throw new HttpError(400, 'bad_profile', chk.message, { fields: chk.errors });
    const v = chk.value;
    let branches = null;
    if (body.branches !== undefined) {
      const br = R.branches(body.branches);
      if (!br.ok) throw new HttpError(400, 'bad_branches', br.message, { fields: { branches: br.errors.slice(0, 5).join(' ') } });
      branches = br.value;
    }
    for (const k of ['phone', 'tollFree']) if (body[k] !== undefined && R.clean(body[k])) { const r = R.phone10(body[k], k === 'phone' ? 'Business phone' : 'Toll-free number'); if (!r.ok) throw new HttpError(400, 'bad_profile', r.message, { fields: { [k]: r.message } }); v[k] = k === 'phone' ? '+91' + r.value : r.value; }
    for (const k of ['contactEmail', 'frontDeskEmail']) if (body[k] !== undefined && R.clean(body[k])) { const r = R.email(body[k]); if (!r.ok) throw new HttpError(400, 'bad_profile', r.message, { fields: { [k]: r.message } }); v[k] = r.value; }
    await withDataLock(email, async () => {
      const cur = await load(st, email) || blank();
      const data = await loadData(st, email);
      const was = cur.profile || {};
      if (body.plan !== undefined && (body.plan === 'free' || body.plan === 'free_byok')) cur.plan = String(body.plan);
      if (v.biz) {
        const oldBiz = cur.biz; cur.biz = v.biz;
        if (oldBiz === 'My Business' && v.biz !== oldBiz) { // the placeholder name is replaced everywhere it was written
          const sw = (t) => (typeof t === 'string' ? t.split(oldBiz).join(v.biz) : t);
          for (const d of cur.drafts || []) { d.title = sw(d.title); d.body = sw(d.body); }
          for (const pp of cur.posts || []) pp.text = sw(pp.text);
        }
      }
      if (v.locations) cur.city = R.cityLine(v.locations);
      const blankable = (k) => (body[k] !== undefined ? clip(body[k], 120) : was[k] || '');
      cur.profile = {
        services: v.services ? v.services.join(', ') : clip(was.services, 900),
        prices: clip(body.prices ?? was.prices, 400),
        audience: v.audience ? v.audience.join(', ') : clip(was.audience, 700),
        offer: v.offers ? v.offers.join(', ') : clip(was.offer, 500),
        offers: v.offers ? v.offers.map(R.offerOf) : (was.offers || []),
        locations: v.locations || was.locations || (cur.city ? R.split(cur.city).filter((c) => R.location(c).ok) : []),
        branches: branches || was.branches || [],
        businessType: v.businessType || (body.businessType !== undefined ? '' : clip(was.businessType, 80)),
        upi: clip(body.upi ?? was.upi, 80),
        payLink: clip(body.payLink ?? was.payLink, 300),
        address: blankable('address'), website: blankable('website'), gstin: clip(body.gstin ?? was.gstin, 15).toUpperCase(),
        tollFree: v.tollFree || (body.tollFree !== undefined ? '' : was.tollFree || ''),
        contactEmail: v.contactEmail || (body.contactEmail !== undefined ? '' : was.contactEmail || ''),
        frontDeskEmail: v.frontDeskEmail || (body.frontDeskEmail !== undefined ? '' : was.frontDeskEmail || ''),
      };
      if (v.phone) cur.phone = v.phone.replace(/^\+/, '');
      else if (body.phone !== undefined && !R.clean(body.phone)) cur.phone = '';
      // Services typed with a price go straight into the Catalogue (and the price list the website chat reads).
      if (cur.role && v.servicePrices && v.servicePrices.length) {
        RE.ensureFlow(cur);
        for (const sp of v.servicePrices) {
          const have = cur.catalogue.find((x) => String(x.title).toLowerCase() === sp.name.toLowerCase());
          if (have) have.price = sp.price; else { try { RE.addProperty(cur, { title: sp.name, price: sp.price }); } catch { /* skip */ } }
        }
        cur.catalogueSeen = [...new Set([...(cur.catalogueSeen || []), ...cur.catalogue.map((x) => String(x.title).toLowerCase())])].slice(-200);
        if (body.prices === undefined) cur.profile.prices = clip(v.servicePrices.map((x) => x.name + ' ₹' + x.price.toLocaleString('en-IN')).join(', '), 400);
        const names = (v.services && v.services.length) ? v.services : R.split(cur.profile.services);
        cur.profile.services = R.fmtServices(names, [...v.servicePrices, ...((cur.catalogue || []).filter((x) => x.price).map((x) => ({ name: x.title, price: x.price })))]);
      } else if (v.services && v.services.length && cur.catalogue) {
        cur.profile.services = R.fmtServices(v.services, (cur.catalogue || []).filter((x) => x.price).map((x) => ({ name: x.title, price: x.price })));
      }
      if (body.bizHours && typeof body.bizHours === 'object') {
        try { const H = await import('./hours.js'); const f = await H.writeHours(st, email, { ...body.bizHours, set: true }, cur); await H.pushHoursToSites(st, email, f); } catch (e) { console.error('hours save:', e.message); }
      }
      await save(st, email, cur);
      if (cur.role) { syncWorkspace(data, cur, now); await saveData(st, email, data); }
    });
    const saved = await load(st, email);
    return saved.role ? presentClinic(st, email, saved, now, {}, secret) : { ok: true, profile: saved.profile, biz: saved.biz, city: saved.city };
  }
  if (pathname === '/api/clinic/role' && method === 'POST') {
    const role = packOf(body.role) ? body.role : '';
    if (!role) throw new HttpError(400, 'bad_role', 'Pick an industry.');
    const c = await withDataLock(email, async () => {
      let cur = await load(st, email) || blank();
      const data = await loadData(st, email);
      const first = !cur.role;
      const prev = cur.role;
      // An onboarded business keeps its industry: data, agents and the URL all belong to it. Only the shared
      // sample business ("Explore the sample business") can switch, so demos can show every industry.
      if (prev && prev !== role && email !== DEMO_EMAIL && !cur.demo) throw new HttpError(409, 'industry_locked', `This account is set up as ${copyFor(prev).title || prev}. The industry can't be changed. Create a new account for another business.`);
      const kept = cur.profile && (cur.profile.services || cur.biz);
      cur.role = role;
      const switching = !!(prev && prev !== role);
      const demoAccount = email === DEMO_EMAIL || !!cur.demo;
      const keepTrial = cur.trialStarted || 0;
      const keepPlan = cur.plan || '';
      const keepCall = cur.setupCall || null;
      const keepSetup = cur.setup || null;
      const keepPhone = cur.phone || '';
      if (!cur.patients.length || (switching && (demoAccount || sampleOnly(cur)))) {
        const seeded = buildSeed(role, now);
        const token = cur.formToken;
        const prevBiz = prev ? copyFor(prev).biz : '';
        if (demoAccount) seeded.demo = true;
        else {
          seeded.demo = false;
          for (const inv of seeded.invoices || []) if (inv && inv.payMode === 'demo') { inv.payMode = 'upi'; inv.payId = ''; }
          const namedByOwner = !!(cur.biz && cur.biz !== prevBiz);
          if (namedByOwner) seeded.biz = cur.biz;
          if (cur.city) seeded.city = cur.city;
          if (!switching && kept) {
            seeded.biz = cur.biz || seeded.biz;
            seeded.city = cur.city || seeded.city;
            seeded.profile = { ...seeded.profile, ...(cur.profile || {}) };
          }
        }
        if (switching && cur.rules) seeded.rules = { ...seeded.rules, ...rulesOf(cur) };
        if (switching && Array.isArray(cur.toneExamples) && cur.toneExamples.length) seeded.toneExamples = cur.toneExamples;
        if (switching && cur.checklist) seeded.checklist = cur.checklist;
        if (switching && cur.paused && Object.keys(cur.paused).length) seeded.paused = cur.paused;
        const ownerCity = (cur && cur.city) || ''; // QA Dec 8 #14: never the sample pack's city on a real account
        cur = { ...seeded, role, formToken: token || seeded.formToken, demo: seeded.demo, plan: keepPlan, trialStarted: seeded.demo ? 0 : (keepTrial || now) };
        // sample drafts and posts speak in the owner's business name, not the pack's sample name
        // Real accounts start empty: no sample people, bookings, invoices, drafts or posts. (SAMPLE_DATA=on keeps them for demos and tests.)
        if (!cur.demo && process.env.SAMPLE_DATA !== 'on') stripSamples(cur);
        if (!cur.demo && !ownerCity) cur.city = '';
        { const from = copyFor(role).biz; if (!cur.demo && cur.biz && from && cur.biz !== from) { const sw = (v) => (typeof v === 'string' ? v.split(from).join(cur.biz) : v); const swUrl = (v) => (typeof v === 'string' ? v.split(encodeURIComponent(from)).join(encodeURIComponent(cur.biz)) : v); for (const d of cur.drafts || []) { d.title = sw(d.title); d.body = sw(d.body); d.waLink = swUrl(d.waLink); } for (const p of cur.posts || []) p.text = sw(p.text); } }
        if (keepCall) cur.setupCall = keepCall;
        if (keepSetup) cur.setup = keepSetup;
        if (keepPhone) cur.phone = keepPhone;
        else if (!cur.demo) cur.phone = ''; // never the sample pack's 9000000000 on a real account (or its website)
      } else {
        const cpy = copyFor(role);
        if (cur.demo) cur.city = cur.city || cpy.city;
        cur.rules = { ...(cur.rules || blank().rules), tone: (cur.rules && cur.rules.tone) || cpy.tone };
      }
      if (!cur.formToken) cur.formToken = crypto.randomBytes(16).toString('hex');
      if (!cur.demo && !cur.trialStarted) cur.trialStarted = now;
      const s = statsOf(cur, now);
      const base = baseSummary(cur, s);
      const extra = await polish(ai, ip, base);
      cur.summary = { weekOf: s.weekStart, base, text: extra ? base + '\n\n' + extra : base, at: now, demo: !!cur.demo, biz: cur.biz };
      syncWorkspace(data, cur, now);
      await save(st, email, cur); await saveData(st, email, data);
      if (cur.demo) await ensureSampleRuns(st, email);
      return { cur, first };
    });
    // Seeded drafts need approval rows. Create them once, when the id is still empty.
    await withDataLock(email, async () => {
      const cur = await load(st, email);
      const data = await loadData(st, email);
      const ids = {};
      for (const a of data.agents || []) if (a && a.clinicKey) ids[a.clinicKey] = a.id;
      let changed = false;
      for (const d of cur.drafts || []) {
        if (d.status === 'pending' && !d.approvalId) {
          const a = await queueApproval(st, email, { aid: ids[d.agent] || 'assistant', summary: d.title, request: (d.body || '') + (d.waLink ? '\n\nWhatsApp link (opens on your phone, nothing is sent by AIdentify): ' + d.waLink : '') });
          d.approvalId = a.id; changed = true;
        }
      }
      if (changed) { syncWorkspace(data, cur, Date.now()); await save(st, email, cur); await saveData(st, email, data); }
      return cur;
    });
    const saved = await load(st, email);
    return presentClinic(st, email, saved, Date.now(), { created: c.first }, secret);
  }

  if (pathname === '/api/clinic/import' && method === 'POST') {
    let rows; try { rows = parseCsv(String(body.csv || '')); } catch (e) { bad(HttpError, e); }
    const result = { patients: 0, appointments: 0, updated: 0, errors: [] };
    await mutate(ctx, (c) => { const r = applyImport(c, rows, now); Object.assign(result, r); if (!r.patients && !r.appointments && !r.updated) throw new Error(r.errors[0] ? 'Row ' + r.errors[0].row + ': ' + r.errors[0].message : 'Nothing matched. Use a name and a phone, or a when column for visits.'); });
    return { ...result, clinic: await presentClinic(st, email, await load(st, email), Date.now(), {}, secret) };
  }

  // ---------- real-estate lead workflow (lib/flow-realestate.js) ----------
  if (pathname.startsWith('/api/clinic/flow') || pathname.startsWith('/api/clinic/catalogue')) {
    if (method !== 'POST') throw new HttpError(405, 'method_not_allowed', 'Use POST.');
    let out = {}, queued = 0;
    await mutate(ctx, async (c, data) => {
      if (!c.role) throw Object.assign(new Error('Choose your industry first.'), { status: 400, code: 'no_industry' });
      const K = RE.cfgOf(c);
      RE.syncLeads(c);
      const biz = c.biz || 'our team';
      if (pathname === '/api/clinic/catalogue') { out.property = RE.addProperty(c, body); return; }
      if (pathname === '/api/clinic/catalogue/import') { const r = RE.importProperties(c, body.csv); if (!r.added.length) throw new Error(r.errors[0] || (K.kind === 're' ? 'No properties found. Use: Title, Location, BHK, Price, Size, Status.' : 'Nothing found. Use one line each: Name, ' + K.group + ', Price.')); out.added = r.added.length; out.errors = r.errors; return; }
      if (pathname === '/api/clinic/catalogue/update') {
        const p = c.catalogue.find((x) => x.id === Number(body.id)); if (!p) throw Object.assign(new Error('That ' + K.item + ' is not in the catalogue.'), { status: 404, code: 'not_found' });
        if (body.delete) { if (c.leads.some((l) => l.visit && l.visit.status === 'booked' && l.visit.propertyId === p.id)) throw new Error('A ' + K.meet + ' is booked for this ' + K.item + '. Record it first.'); c.catalogue = c.catalogue.filter((x) => x !== p); }
        else Object.assign(p, RE.cleanProperty({ ...p, ...body }, K));
        for (const l of c.leads) if (!['won', 'lost'].includes(l.stage) && !RE.missing(l.req, K).length) l.matches = RE.matchProperties(c, l.req, K).ranked.map((x) => x.id);
        return;
      }
      if (pathname !== '/api/clinic/flow') throw Object.assign(new Error('Unknown workflow address.'), { status: 404, code: 'not_found' });
      const id = Number(body.id), a = String(body.action || '');
      const step = { req: () => RE.saveRequirements(c, id, body, biz, now), recommend: () => RE.sendRecommendations(c, id, biz, now), interest: () => RE.setInterest(c, id, body, biz, now),
        visit: () => RE.bookVisit(c, id, body, biz, now), remind: () => RE.remindVisit(c, id, biz), 'visit-result': () => RE.visitResult(c, id, body, biz, now), sale: () => RE.saleResult(c, id, body, biz, now),
        follow: () => RE.followUp(c, id, body, biz, now), lost: () => RE.markLost(c, id, body), optout: () => RE.setOptOut(c, id, body) }[a];
      if (!step) throw new Error('Unknown step.');
      const r = step();
      out = { leadId: r.lead.id, stage: r.lead.stage, slotTaken: !!r.slotTaken, alternatives: r.alternatives || [], missing: r.missing || [] };
      // every message waits for the owner: nothing is sent from here
      const aid = ((data.agents || []).find((x) => x.clinicKey === 'front') || {}).id;
      for (const d of r.drafts || []) {
        const ap = await queueApproval(st, email, { aid, summary: d.title, request: d.body });
        c.drafts.unshift({ id: nid(c.drafts), agent: 'front', kind: 'lead-' + d.kind, patientId: null, leadId: r.lead.id, to: d.to, internal: d.internal, title: d.title, body: d.body, waLink: d.to ? waMe(d.to, d.body) : '', status: 'pending', approvalId: ap.id, at: Date.now(), demo: false });
        queued++;
      }
    });
    return { ...out, queued, clinic: await presentClinic(st, email, await load(st, email), Date.now(), {}, secret) };
  }
  if (pathname === '/api/clinic/enquiries' && method === 'POST') {
    const { accountPlanId } = await import('./aikeys.js');
    const activePlan = await accountPlanId(st, email);
    const lim = planLimits(activePlan);
    if (isByokPlan(activePlan)) {
      const curCheck = await load(st, email);
      const realLeads = ((curCheck && curCheck.enquiries) || []).filter((e) => e && !e.demo).length;
      if (realLeads >= lim.maxLeads) throw new HttpError(403, 'plan_limit', 'The Free (BYOK) starter plan includes up to ' + lim.maxLeads + ' leads. Upgrade to Standard in Settings › AI credits for unlimited leads and included AI credits.');
    }
    let enq, existingLead = 0;
    await mutate(ctx, (c) => {
      const name = cleanName(body.name), phone = cleanPhone(body.phone || '');
      if (!phone && !cleanEmail(body.email || '')) throw new Error('Give a phone or an email.');
      if (phone && !body.addToExisting) { // the same mobile number again: warn, never a silent duplicate
        const k = digits(phone).slice(-10), same = (x) => x && digits(x).slice(-10) === k;
        const lead = c.role ? RE.syncLeads(c).leads.find((l) => same(l.phone)) : null;
        const enqOld = (c.enquiries || []).find((e) => same(e.phone)), person = (c.patients || []).find((p) => same(p.phone));
        const who = lead || enqOld || person;
        if (who) {
          const where = lead ? 'a lead (' + (RE.flowView(c).leads.find((l) => l.id === lead.id) || {}).stageName + ')' : enqOld ? 'an enquiry' : 'in CRM';
          throw Object.assign(new Error(`This mobile number already exists: ${who.name}, ${where}. Open that record instead of adding it again.`), { status: 409, code: 'duplicate_phone', extra: { fields: { phone: 'This mobile number already exists.' }, existing: { leadId: lead ? lead.id : null, enquiryId: enqOld ? enqOld.id : null, patientId: person ? person.id : null, name: who.name } } });
        }
      }
      if (c.role && phone) { // a deliberate "add to their record": update the lead, never a duplicate
        const old = RE.syncLeads(c).leads.find((l) => digits(l.phone).slice(-10) === digits(phone).slice(-10));
        if (old) { RE.captureLead(c, { name, phone, channel: clip(body.channel || 'Phone', 40), message: clip(body.message || '', 300) }); enq = (c.enquiries || []).find((e) => e.id === old.enquiryId) || { id: 0, name: old.name, phone: old.phone }; existingLead = old.id; return; }
      }
      enq = { id: nid(c.enquiries), name, phone, email: cleanEmail(body.email || ''), channel: clip(body.channel || 'Phone', 40), message: clip(body.message || '', 1000), status: 'new', at: new Date().toISOString(), demo: false, source: 'Desk' };
      c.enquiries.unshift(enq);
    });
    return existingLead ? { enquiry: enq, existing: true, leadId: existingLead, message: 'This number is already a lead. The enquiry was added to their record.' } : { enquiry: enq };
  }
  if (pathname === '/api/clinic/enquiries/update' && method === 'POST') {
    await mutate(ctx, (c) => {
      const e = c.enquiries.find((x) => x.id === Number(body.id)); if (!e) { const err = new Error('That enquiry is not on file.'); err.status = 404; err.code = 'not_found'; throw err; }
      if (body.name != null) e.name = cleanName(body.name);
      if (body.phone != null) e.phone = cleanPhone(body.phone);
      if (body.email != null) e.email = cleanEmail(body.email);
      if (body.message != null) e.message = clip(body.message, 1000);
      if (body.channel != null) e.channel = clip(body.channel, 40);
      if (body.status != null) { if (!['new', 'booked', 'closed'].includes(body.status)) throw new Error('Status must be new, booked or closed.'); e.status = body.status; }
    });
    return { ok: true };
  }
  if (pathname === '/api/clinic/enquiries/delete' && method === 'POST') {
    await mutate(ctx, (c) => {
      const i = c.enquiries.findIndex((x) => x.id === Number(body.id)); if (i < 0) { const err = new Error('That enquiry is not on file.'); err.status = 404; throw err; }
      c.enquiries.splice(i, 1);
    });
    return { ok: true };
  }
  if (pathname === '/api/clinic/appointments' && method === 'POST') {
    let ap;
    await mutate(ctx, (c) => {
      let p = c.patients.find((x) => x.id === Number(body.patientId));
      const enq = body.enquiryId != null && body.enquiryId !== '' ? (c.enquiries || []).find((x) => x.id === Number(body.enquiryId)) : null;
      if (!p && enq && enq.patientId) p = c.patients.find((x) => x.id === enq.patientId) || null; // a website visitor already on file
      // Enquiry -> appointment: the enquirer becomes a person on file (matched by phone first), and the enquiry is marked booked.
      if (!p && (enq || body.newName)) {
        const rawName = clip(body.newName || (enq && enq.name) || '', 80);
        if (rawName.length < 2) throw new Error('Give the name of the person.');
        const newName = cleanName(rawName), newPhone = cleanPhone(body.newPhone || (enq && enq.phone) || '');
        if (!newPhone && !(enq && enq.email)) throw Object.assign(new Error('Add a phone number for ' + (newName || 'this person') + ' to book.'), { status: 400, code: 'phone_needed', extra: { fields: { newPhone: 'Add a phone number to book.' }, needPhone: true } });
        p = (newPhone && c.patients.find((x) => x.phone === newPhone)) || null;
        if (!p) { p = { id: nid(c.patients), name: newName, phone: newPhone, email: (enq && enq.email) || '', lastVisit: '', value: 0, createdAt: new Date().toISOString(), demo: false, source: enq ? (enq.channel || 'Enquiry') : 'Desk' }; c.patients.unshift(p); }
      }
      if (!p) throw new Error('Pick someone who is already on file, or add them first.');
      { // a person with no phone (a website chat that never gave one): the number is asked for inline, then saved on them and the lead
        const given = body.newPhone ? cleanPhone(body.newPhone) : '';
        if (given && !p.phone) {
          p.phone = given;
          for (const e of c.enquiries || []) if (e.patientId === p.id && !e.phone) e.phone = given;
          for (const l of c.leads || []) if ((l.patientId === p.id) && !l.phone) l.phone = digits(given);
        }
        if (!p.phone && !p.email) throw Object.assign(new Error('Add a phone number for ' + p.name + ' to book.'), { status: 400, code: 'phone_needed', extra: { fields: { newPhone: 'Add a phone number to book.' }, needPhone: true } });
      }
      const at = Date.parse(body.at || ''); if (!at) throw new Error('Give a date and time.');
      if (at < Date.now() - 10 * 60000) throw new Error('That date and time has already passed. Pick today or a later date.');
      if (at > Date.now() + 730 * DAY) throw new Error('Pick a date within the next two years.');
      if (clip(body.service, 80)) { const sv = globalThis.OBRules.service(clip(body.service, 80).slice(0, 40), c.role); if (!sv.ok) throw new Error(sv.message); }
      if (enq) enq.status = 'booked';
      const status = ['booked', 'completed', 'noshow', 'cancelled'].includes(body.status) ? body.status : 'booked';
      ap = { id: nid(c.appointments), patientId: p.id, at: new Date(at).toISOString(), service: clip(body.service || copyFor(c.role).visitName, 80), status, fee: Math.max(0, Number(body.fee) || 0), demo: false, reminder: null };
      c.appointments.unshift(ap);
      if (enq) RE.linkBooking(c, enq.id, ap, p.id); // booked straight from the Pipeline: the lead moves to its booked stage
    });
    return { appointment: ap };
  }
  if (pathname === '/api/clinic/appointments/update' && method === 'POST') {
    await mutate(ctx, (c) => {
      const a = c.appointments.find((x) => x.id === Number(body.id)); if (!a) { const err = new Error('That appointment is not on file.'); err.status = 404; throw err; }
      if (body.at != null) { const t = Date.parse(body.at); if (!t) throw new Error('Give a date and time.'); a.at = new Date(t).toISOString(); }
      if (body.service != null) a.service = clip(body.service, 80);
      if (body.fee != null) a.fee = Math.max(0, Number(body.fee) || 0);
      if (body.status != null) { if (!['booked', 'completed', 'noshow', 'cancelled'].includes(body.status)) throw new Error('Status must be booked, completed, noshow or cancelled.'); a.status = body.status; }
      if (body.patientId != null) { const p = c.patients.find((x) => x.id === Number(body.patientId)); if (!p) throw new Error('That person is not on file.'); a.patientId = p.id; }
    });
    return { ok: true };
  }
  if (pathname === '/api/clinic/appointments/delete' && method === 'POST') {
    await mutate(ctx, (c) => {
      const i = c.appointments.findIndex((x) => x.id === Number(body.id)); if (i < 0) { const err = new Error('That appointment is not on file.'); err.status = 404; throw err; }
      c.appointments.splice(i, 1);
    });
    return { ok: true };
  }
  if (pathname === '/api/clinic/reminders' && method === 'POST') {
    let draft;
    await mutate(ctx, async (c, data) => {
      const a = c.appointments.find((x) => x.id === Number(body.appointmentId)); if (!a) throw new Error('That appointment is not on file.');
      const p = c.patients.find((x) => x.id === a.patientId);
      const rules = reminderGate(c, p ? p.id : null, Date.now());
      const who = p ? p.name : copyFor(c.role).whoSingular;
      const stock = `Reminder for ${who}: ${a.service} on ${istDate(Date.parse(a.at))} at ${c.biz}. Reply if you need another time. Send window ${rules.from}–${rules.to}. Quiet hours are outside that window. AIdentify does not send this.`;
      const text = shapeWithTone(c, 'front', p && p.name, stock);
      const aid = ((data.agents || []).find((x) => x.clinicKey === 'front') || {}).id;
      const ap = await queueApproval(st, email, { aid, summary: 'Reminder queued for ' + (p ? p.name : 'appointment'), request: text + (p ? '\n\nWhatsApp link (you open it, AIdentify does not send): ' + waMe(p.phone, text) : '') });
      a.reminder = { status: 'queued', approvalId: ap.id, at: Date.now() };
      draft = { id: nid(c.drafts), agent: 'front', kind: 'reminder', patientId: p ? p.id : null, appointmentId: a.id, title: 'Reminder for ' + (p ? p.name : 'a visit'), body: text, waLink: p ? waMe(p.phone, text) : '', status: 'pending', approvalId: ap.id, at: Date.now(), demo: !!c.demo };
      c.drafts.unshift(draft);
    });
    return { draft };
  }
  if (pathname === '/api/clinic/recall/draft' && method === 'POST') return draftFor(ctx, 'recall', 'followup', body.patientId, (c, p) => {
    const cpy = copyFor(c.role);
    reminderGate(c, p.id, Date.now());
    const hi = firstName(p.name);
    // a new lead (never visited) gets a thank-you-for-asking follow-up, not "since your last visit"
    const stock = p.lastVisit ? `Hi ${hi}, it has been a while since your last ${cpy.visit} on ${istDate(Date.parse(p.lastVisit))}. ${c.biz} can book you in. Reply and the desk will confirm. Nothing is sent until you approve this draft.`
      : `Hi ${hi}, thanks for getting in touch with ${c.biz}. Would you like to book a time? Reply with a day that suits you and the desk will confirm. Nothing is sent until you approve this draft.`;
    return { title: 'Follow-up for ' + p.name, body: shapeWithTone(c, 'recall', p.name, stock) };
  });
  // Follow-ups › Draft message: the owner's own words to a lead, an enquiry or a person on file. Waits for approval.
  // Social Media › Publish now: an approved post goes out on its networks now (Chief, connected accounts, its picture)
  // X in the app's browser: open it on x.com's sign-in (the owner drives it in the live view), then check
  if (pathname.startsWith('/api/clinic/xbrowser/') && method === 'POST') {
    requireClinic(await load(st, email), HttpError);
    const B = await import('./browser.js'), XB = await import('./xbrowser.js');
    const wrap = (e) => { throw new HttpError(e.status || 400, 'x_browser', e.message); };
    if (pathname === '/api/clinic/xbrowser/open') {
      await B.computerFrame(email, XB.X_AID, { start: true }).catch(wrap);
      await B.computerControl(email, XB.X_AID, true).catch(wrap);
      await B.computerInput(email, XB.X_AID, { type: 'nav', url: XB.xWeb() + (body.home ? '/home' : '/login') }).catch(wrap);
      return { ok: true, aid: XB.X_AID };
    }
    if (pathname === '/api/clinic/xbrowser/done') {
      await B.computerControl(email, XB.X_AID, false).catch(() => {});
      return { ok: true, state: await XB.xBrowserCheck(st, email).catch(wrap) };
    }
    if (pathname === '/api/clinic/xbrowser/check') return { ok: true, state: await XB.xBrowserCheck(st, email).catch(wrap) };
    if (pathname === '/api/clinic/xbrowser/forget') { await st.put('as_xbrowser:' + email, JSON.stringify({ signedIn: false, handle: '', at: Date.now() }), Date.now()); return { ok: true }; }
    throw new HttpError(404, 'not_found', 'Unknown action.');
  }
  if (pathname.startsWith('/api/clinic/engage/') && method === 'POST') {
    requireClinic(await load(st, email), HttpError);
    const edit = engageEdit(st, email, withDataLock), { socialHelpers } = await import('./backend.js'), h = socialHelpers(st, email);
    const fail = (e) => { throw new HttpError(e.status || 400, 'engage', e.message); };
    await EG.registerEngage(st, email).catch(() => {});
    if (pathname === '/api/clinic/engage/check') { const r = await EG.checkEngagement({ st, email, secret, edit, complete: h.complete, socialAgent: h.socialAgent, force: true }).catch(fail); return { ok: true, ...r }; }
    if (pathname === '/api/clinic/engage/send') return { ok: true, ...(await EG.sendItem({ st, email, secret, edit, socialAgent: h.socialAgent, id: body.id, text: body.text }).catch(fail)) };
    if (pathname === '/api/clinic/engage/skip') { await EG.skipItem({ edit, id: body.id }).catch(fail); return { ok: true }; }
    if (pathname === '/api/clinic/engage/settings') { await EG.saveSettings({ edit, body }).catch(fail); return { ok: true }; }
    if (pathname === '/api/clinic/engage/comment') return { ok: true, item: await EG.addComment({ edit, complete: h.complete, url: body.url, text: body.text }).catch(fail) };
    throw new HttpError(404, 'not_found', 'Unknown engagement action.');
  }
  if (pathname === '/api/clinic/posts/publish' && method === 'POST') {
    const c0 = requireClinic(await load(st, email), HttpError);
    const p = (c0.posts || []).find((x) => x.id === Number(body.id));
    if (!p) throw new HttpError(404, 'not_found', 'That post is not on file.');
    if (p.demo || c0.demo) throw new HttpError(400, 'sample', 'This is a sample post. Nothing is published from samples.');
    if (!['scheduled', 'published'].includes(p.status)) throw new HttpError(400, 'not_approved', 'Approve the post first (Approvals). Only approved posts are published.');
    if (p.publish && p.publish.status === 'publishing' && Date.now() - (p.publish.at || 0) < 10 * 60000) throw new HttpError(409, 'busy', 'It is being published right now.');
    startPublish(st, email, p.id, ctx.withDataLock);
    return { ok: true, publishing: true };
  }
  if (pathname === '/api/clinic/inbox' && method === 'GET') {
    // CRM › Inbox: the website chat (and other channel) conversations, newest first, linked to the person on file.
    let c = requireClinic(await load(st, email), HttpError);
    if (c.chatRepair !== 2) { try { await repairChatContacts(st, email, withDataLock); c = requireClinic(await load(st, email), HttpError); } catch (e) { console.error('chat repair:', e.message); } }
    const conv = parse((await st.get('as_conv:' + email))?.v, []) || [];
    const byVisitor = new Map((c.patients || []).filter((p) => p.visitor).map((p) => [p.visitor, p]));
    const leadOf = (pid) => (c.leads || []).find((l) => l.patientId === pid) || null;
    const LABEL = { webchat: 'Website chat', whatsapp: 'WhatsApp', sms: 'SMS', email: 'Email', telegram: 'Telegram', slack: 'Slack' };
    const list = conv.filter((x) => x && Array.isArray(x.messages) && x.messages.length).sort((a, b) => (b.last_at || 0) - (a.last_at || 0)).slice(0, 60).map((x) => {
      const p = x.channel === 'webchat' ? byVisitor.get(x.peer) : (c.patients || []).find((q) => q.phone && digits(q.phone).slice(-10) === digits(x.peer).slice(-10));
      const l = p ? leadOf(p.id) : null;
      return { id: x.id, channel: LABEL[x.channel] || x.channel, name: (p && p.name) || x.name || 'Website visitor', phone: (p && p.phone) || '', patientId: p ? p.id : null, leadId: l ? l.id : null, stage: l ? l.stage : '', at: x.last_at || 0,
        messages: x.messages.filter((m) => m.status === 'received' || m.status === 'sent').slice(-20).map((m) => ({ dir: m.dir === 'out' ? 'out' : 'in', body: m.body, at: m.at, ai: m.from_desk === 'site_ai' })) };
    });
    return { conversations: list, siteChatAi: c.siteChatAi !== false };
  }
  if (pathname === '/api/clinic/tour' && method === 'POST') { await mutate(ctx, (c) => { c.tourDone = true; }); return { ok: true }; }
  if (pathname === '/api/clinic/sitechat' && method === 'POST') {
    // Website chat AI on (default) or off. Off: visitors get the "the team will reply" message and you answer yourself.
    await mutate(ctx, (c) => { c.siteChatAi = body.on !== false; });
    return { ok: true, siteChatAi: body.on !== false };
  }
  if (pathname === '/api/clinic/message/draft' && method === 'POST') {
    const text = clip(body.text, 1000).trim();
    if (text.length < 5 || !/\p{L}{2,}/u.test(text)) throw new HttpError(400, 'bad_message', 'Write the message first.');
    let draft;
    await mutate(ctx, async (c, data) => {
      const lead = body.leadId ? (c.leads || []).find((l) => l.id === Number(body.leadId)) : null;
      const enq = body.enquiryId ? (c.enquiries || []).find((e) => e.id === Number(body.enquiryId)) : null;
      const p = body.patientId ? (c.patients || []).find((x) => x.id === Number(body.patientId)) : null;
      const who = p || lead || enq;
      if (!who) throw new Error('That person is not on file.');
      if (lead && lead.optOut) throw new Error(lead.name + ' asked not to be contacted. Nothing was drafted.');
      const aid = ((data.agents || []).find((x) => x.clinicKey === 'recall') || {}).id;
      const to = digits(who.phone || ''), waLink = to ? waMe(to, text) : '';
      const ap = await queueApproval(st, email, { aid, summary: 'Message to ' + who.name, request: text });
      draft = { id: nid(c.drafts), agent: 'recall', kind: 'message', patientId: p ? p.id : (lead && lead.patientId) || null, leadId: lead ? lead.id : (enq && enq.leadId) || null, enquiryId: enq ? enq.id : (lead && lead.enquiryId) || null, to, email: who.email || '', title: 'Message to ' + who.name, body: text, waLink, status: 'pending', approvalId: ap.id, at: Date.now(), demo: !!who.demo };
      c.drafts.unshift(draft);
      if (lead) { lead.history = lead.history || []; lead.history.unshift({ at: new Date().toISOString(), text: 'Message drafted: “' + clip(text, 100) + '”' }); }
    });
    return { draft };
  }
  if (pathname === '/api/clinic/reviews/draft' && method === 'POST') return draftFor(ctx, 'reviews', 'review', body.patientId, (c, p) => {
    const cpy = copyFor(c.role);
    const stock = `Hi ${p.name}, thank you for coming to ${c.biz}. If it went well, a Google review helps other people find this ${cpy.place}. AIdentify will not text or email this.`;
    return { title: 'Review request for ' + p.name, body: shapeWithTone(c, 'reviews', p.name, stock) };
  });
  // WhatsApp inbox (QR): accept or decline an unknown number, and draft a reply to a known one.
  if (pathname === '/api/clinic/wa/triage' && method === 'POST') {
    const decision = String(body.decision || '');
    if (!['accept', 'decline'].includes(decision)) throw new HttpError(400, 'bad_decision', 'Choose Accept or Decline.');
    let enq = null, found = false;
    await mutate(ctx, async (c) => {
      if (decision === 'accept') { enq = acceptCard(c, String(body.id || '')); found = !!enq; }
      else found = declineCard(c, String(body.id || ''));
      if (!found) throw new Error('That WhatsApp message is no longer waiting. Refresh the page.');
    });
    const saved = await load(st, email);
    return presentClinic(st, email, saved, now, { enquiry: enq }, secret);
  }
  if (pathname === '/api/clinic/wa/reply' && method === 'POST') {
    const text = clip(body.text, 1000).trim();
    if (text.length < 2) throw new HttpError(400, 'bad_reply', 'Write the reply first.');
    let draft;
    await mutate(ctx, async (c, data) => {
      const k = knownContact(c, body.phone);
      if (!k) throw new Error('Reply only to people on file or accepted leads.');
      const to = digits(body.phone);
      const aid = ((data.agents || []).find((x) => x.clinicKey === 'front') || {}).id;
      const ap = await queueApproval(st, email, { aid, summary: 'WhatsApp reply to ' + k.name, request: text });
      draft = { id: nid(c.drafts), agent: 'front', kind: 'reply', patientId: k.kind === 'person' ? k.id : null, to, title: 'WhatsApp reply to ' + k.name, body: text, waLink: waMe(to, text), status: 'pending', approvalId: ap.id, at: Date.now(), demo: false };
      c.drafts.unshift(draft);
    });
    return { draft };
  }
  if (pathname === '/api/clinic/referrals/draft' && method === 'POST') return draftFor(ctx, 'social', 'referral', body.patientId, (c, p) => {
    const cpy = copyFor(c.role);
    const link = bookLink(c, ensureRef(p));
    const stock = `I have been coming to ${c.biz}. If you would like a ${cpy.visitName}, book with my link: ${link}. Forward this on WhatsApp.`;
    return { title: 'Forwardable referral for ' + p.name, body: shapeWithTone(c, 'social', p.name, stock, 'referral') };
  });
  // Festival calendar (Google "Holidays in India", or the built-in list) for one month: { month: 'YYYY-MM' }
  if (pathname === '/api/clinic/festivals' && method === 'POST') {
    const month = String(body.month || '').slice(0, 7);
    try { return await festivalsFor({ st, email, secret, month }); }
    catch (e) { if (e.code === 'bad_month') throw new HttpError(400, 'bad_month', 'Pick a month like 2026-11.'); throw e; }
  }
  // Posts for one festival, one version per social platform. It waits in Approvals; nothing is published.
  const isSocialFallback = (e) => e.status === 503 || e.code === 'no_key' || (e.code === 'needs_ai_key' && mockOn() && !['OPENROUTER_API_KEY', 'ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'XAI_API_KEY', 'GOOGLE_AI_API_KEY'].some((k) => process.env[k]));
  if (pathname === '/api/clinic/social/festival' && method === 'POST') {
    const date = String(body.date || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Date.parse(date)) throw new HttpError(400, 'bad_date', 'Pick a festival date.');
    const cal = await festivalsFor({ st, email, secret, month: date.slice(0, 7) });
    const fest = (cal.events || []).find((f) => f.date === date && (!body.name || f.name === String(body.name)));
    if (!fest) throw new HttpError(404, 'no_festival', 'That festival is not on the calendar for this date.');
    const known = await load(st, email);
    const dup = ((known && known.posts) || []).find((p) => p.festival === fest.name && new Date(Date.parse(p.at) + 5.5 * 3600e3).toISOString().slice(0, 10) === date && p.status !== 'rejected');
    if (dup) return { post: dup, existing: true };
    const cpy = copyFor(known && known.role);
    const biz = known?.biz || cpy.biz, city = known?.city || cpy.city;
    // The owner ticks the networks (Instagram, Facebook, LinkedIn, X). Only those get a version.
    const picked = pickPlatforms(body.platforms);
    if (body.platforms !== undefined && !picked.length) throw new HttpError(400, 'no_platform', 'Tick at least one social network.');
    const PLATFORMS = picked.length ? picked : ['Instagram / Facebook', 'X (Twitter)', 'LinkedIn', 'WhatsApp status'];
    const STYLE = { Instagram: 'warm, up to 3 relevant hashtags', Facebook: 'warm and friendly, 2-3 sentences', 'Instagram / Facebook': 'warm, up to 3 relevant hashtags', LinkedIn: '2-3 short professional sentences', X: 'under 270 characters', 'X (Twitter)': 'under 270 characters', 'WhatsApp status': 'one or two lines' };
    let text = '';
    if (llmReady()) {
      try {
        const r = await ai(`Festival: ${fest.name} on ${date}. Write festival greeting posts for ${biz} in ${city}. This is a ${(known?.role === 'other' && known?.profile?.businessType) || cpy.place}. Services: ${known?.profile?.services || cpy.services}. Audience: ${known?.profile?.audience || cpy.audience}. Current offer (mention only if it fits the festival, never invent one): ${known?.profile?.offer || 'none'}.${toneHint(known || { toneExamples: [] })}
Write one version for each of these platforms and no others, each under its own heading line exactly like ${PLATFORMS.map((p) => '"## ' + p + '"').join(', ')}. ${PLATFORMS.map((p) => p + ': ' + STYLE[p]).join('. ')}. Respectful of the festival, no religious claims, no invented discounts or prices. Do not say it was published.`, ip, { max: 900, agent: 'social' });
        text = String(r.text || '').trim();
      } catch (e) { if (!isSocialFallback(e)) throw e; }
    }
    if (!text) {
      const offer = known?.profile?.offer ? ` ${known.profile.offer}.` : '';
      const tag = `#${fest.name.replace(/[^A-Za-z0-9]/g, '')} #${city.replace(/[^A-Za-z0-9]/g, '')}`;
      const line = {
        Instagram: `Warm ${fest.name} wishes from all of us at ${biz}, ${city}! May the day bring joy to you and your family.${offer} ${tag}`,
        Facebook: `Happy ${fest.name} from the ${biz} family in ${city}! Wishing you and your loved ones a joyful celebration.${offer}`,
        'Instagram / Facebook': `Warm ${fest.name} wishes from all of us at ${biz}, ${city}! May the day bring joy to you and your family.${offer} ${tag}`,
        X: `Happy ${fest.name} from ${biz}, ${city}! Wishing you and your loved ones a wonderful day.`,
        'X (Twitter)': `Happy ${fest.name} from ${biz}, ${city}! Wishing you and your loved ones a wonderful day.`,
        LinkedIn: `On ${fest.name}, the team at ${biz} thanks everyone we serve in ${city}. Wishing you and your families a joyful celebration.`,
        'WhatsApp status': `Happy ${fest.name}! – ${biz}`,
      };
      text = PLATFORMS.map((p) => `## ${p}\n${line[p]}`).join('\n\n') + '\n\nDRAFT (no AI key on this server). Nothing is published.';
    }
    const when = new Date(date + 'T09:00:00+05:30').toISOString();
    let post;
    await mutate(ctx, async (c, data) => {
      const aid = ((data.agents || []).find((x) => x.clinicKey === 'social') || {}).id;
      const title = `${fest.name} posts (${PLATFORMS.join(', ')})`;
      const ap = await queueApproval(st, email, { aid, summary: 'Festival post: ' + fest.name, request: text });
      post = { id: nid(c.posts), at: when, text, status: 'draft', approvalId: ap.id, topic: fest.name, festival: fest.name, platforms: PLATFORMS, demo: !!c.demo };
      c.posts.unshift(post);
      c.drafts.unshift({ id: nid(c.drafts), agent: 'social', kind: 'post', title, body: text, waLink: '', status: 'pending', approvalId: ap.id, at: Date.now(), demo: !!c.demo });
    });
    return { post, source: cal.source };
  }
  if (pathname === '/api/clinic/social/draft' && method === 'POST') {
    const topic = clip(body.topic || 'this week', 160);
    const when = body.when && Date.parse(body.when) ? new Date(Date.parse(body.when)).toISOString() : istStamp(addDays(weekRange(now).end, 1), 9);
    const known = await load(st, email);
    const cpy = copyFor(known && known.role);
    let text = '';
    if (llmReady()) {
      try {
        const r = await ai(`Topic: ${topic}. Write one short social post for ${known?.biz || cpy.biz} in ${known?.city || cpy.city}. This is a ${(known?.role === 'other' && known?.profile?.businessType) || cpy.place}. Services: ${known?.profile?.services || cpy.services}. Prices: ${known?.profile?.prices || cpy.prices}. Audience: ${known?.profile?.audience || cpy.audience}. Offer: ${known?.profile?.offer || cpy.offer}.${toneHint(known || { toneExamples: [] })} Under 400 characters. No invented discounts, no hashtag spam. End with the word DRAFT. This post will not be published.`, ip, { max: 400, agent: 'social' });
        text = String(r.text || '').trim();
      } catch (e) { if (!isSocialFallback(e)) throw e; }
    }
    if (!text) text = `DRAFT (no AI key on this server): ${topic}. The owner still has to approve this. Nothing is published.`;
    const forNets = pickPlatforms(body.platforms);
    if (body.platforms !== undefined && !forNets.length) throw new HttpError(400, 'no_platform', 'Tick at least one social network.');
    let post;
    await mutate(ctx, async (c, data) => {
      const aid = ((data.agents || []).find((x) => x.clinicKey === 'social') || {}).id;
      const ap = await queueApproval(st, email, { aid, summary: 'Social post: ' + topic, request: text });
      post = { id: nid(c.posts), at: when, text, status: 'draft', approvalId: ap.id, topic, ...(forNets.length ? { platforms: forNets } : {}), demo: !!c.demo };
      c.posts.unshift(post);
      c.drafts.unshift({ id: nid(c.drafts), agent: 'social', kind: 'post', title: 'Social post: ' + topic + (forNets.length ? ' (' + forNets.join(', ') + ')' : ''), body: text, waLink: '', status: 'pending', approvalId: ap.id, at: Date.now(), demo: !!c.demo });
    });
    return { post };
  }
  if (pathname === '/api/clinic/summary/weekly' && method === 'POST') {
    let draft;
    await mutate(ctx, async (c, data) => {
      const existing = (c.drafts || []).find((d) => d.kind === 'weekly' && d.status === 'pending');
      if (existing) { draft = existing; return; }
      const text = weeklySummaryText(c, Date.now());
      const aid = ((data.agents || []).find((x) => x.clinicKey === 'insights') || {}).id;
      const waLink = waMe(c.phone, text);
      const ap = await queueApproval(st, email, { aid, summary: 'Weekly WhatsApp summary', request: text + (waLink ? '\n\nWhatsApp link (opens on your phone, nothing is sent by AIdentify): ' + waLink : '') });
      draft = { id: nid(c.drafts), agent: 'insights', kind: 'weekly', patientId: null, title: 'Weekly WhatsApp summary', body: text, waLink, status: 'pending', approvalId: ap.id, at: Date.now(), demo: !!c.demo };
      c.drafts.unshift(draft);
    });
    return { draft };
  }
  if (pathname === '/api/clinic/insights/refresh' && method === 'POST') {
    await mutate(ctx, async (c) => {
      const s = statsOf(c, now);
      const base = baseSummary(c, s);
      const extra = await polish(ai, ip, base);
      c.summary = { weekOf: s.weekStart, base, text: extra ? base + '\n\n' + extra : base, at: Date.now(), demo: !!c.demo };
    });
    return { summary: (await load(st, email)).summary };
  }
  if (pathname === '/api/clinic/rules' && method === 'POST') {
    await mutate(ctx, (c) => {
      const next = rulesOf({ rules: { ...rulesOf(c), ...body, ask: body.ask !== false && body.ask !== 'false' } });
      if (!/^\d{2}:\d{2}$/.test(next.from) || !/^\d{2}:\d{2}$/.test(next.to)) throw new Error('Use times like 09:00 and 20:00.');
      c.rules = next;
    });
    return { rules: (await load(st, email)).rules };
  }
  if (pathname === '/api/clinic/agent' && method === 'POST') {
    const key = String(body.key || '');
    if (!AGENT_KEYS.includes(key)) throw new HttpError(400, 'bad_agent', 'Unknown agent.');
    await mutate(ctx, (c) => { c.paused = c.paused || {}; c.paused[key] = !!body.paused; });
    return { ok: true, paused: !!(await load(st, email)).paused[key] };
  }
  if (pathname === '/api/clinic/drafts/edit' && method === 'POST') {
    await mutate(ctx, async (c) => {
      const d = (c.drafts || []).find((x) => x.id === Number(body.id) || x.approvalId === body.approvalId);
      if (!d || d.status !== 'pending') throw new Error('That draft is not waiting for approval.');
      const before = d.body;
      const after = clip(body.body || d.body, 4000);
      const person = d.patientId ? c.patients.find((x) => x.id === d.patientId) : null;
      rememberTone(c, d, before, after, person && person.name);
      d.body = after;
      if (person) d.waLink = waMe(person.phone, d.body);
      const { withApprovals } = await import('./appr-store.js');
      await withApprovals(st, email, (all) => { const a = all.find((x) => x.id === d.approvalId); if (a && a.status === 'pending') { a.request = clip(d.body + (d.waLink ? '\n\nWhatsApp link (opens on your phone, nothing is sent by AIdentify): ' + d.waLink : ''), 4000); a.edited = true; } });
    });
    return { ok: true };
  }
  if (pathname === '/api/clinic/decide' && method === 'POST') {
    const id = String(body.id || body.approvalId || '');
    if (!['approve', 'reject'].includes(body.decision)) throw new HttpError(400, 'bad_decision', 'Decision must be approve or reject.');
    const out = await decideApproval({ st, email, id, approve: body.decision === 'approve', secret });
    if (out.error === 'placeholder') throw new HttpError(409, 'placeholder', 'This draft still has a [placeholder]. Edit it with the real detail (or remove that phrase), then approve.');
    if (out.error) throw new HttpError(404, 'not_found', 'That approval is not in the queue.');
    const resultNote = await clinicAfterDecision(st, email, out.approval, withDataLock, secret);
    return { approval: { id: out.approval.id, status: out.approval.status, result: resultNote || out.approval.result || '' } };
  }
  if (pathname === '/api/clinic/whatsapp/opt' && method === 'POST') {
    const status = body.status === 'out' ? 'out' : body.status === 'in' ? 'in' : '';
    if (!status) throw new HttpError(400, 'bad_request', 'Opt in or opt out.');
    await mutate(ctx, async (c) => {
      const person = (c.patients || []).find((x) => x.id === Number(body.patientId));
      if (!person) throw new Error('That person is not on file.');
      const key = rememberWaPhone(c, person.phone);
      if (!key) throw new Error('That phone is not a WhatsApp number.');
      c.waOpt = c.waOpt && typeof c.waOpt === 'object' ? c.waOpt : {};
      c.waOpt[key] = { status, at: new Date().toISOString(), source: 'owner' };
      person.waOpt = status;
      await st.put('as_cwaphone:' + key, JSON.stringify({ email }), Date.now());
    });
    return { ok: true, status };
  }
  if (pathname === '/api/clinic/connectors/sync' && method === 'POST') {
    if (String(body.provider || 'eka') !== 'eka') throw new HttpError(400, 'bad_request', 'Sync Eka.care here. Other software uses CSV or the webhook.');
    const current = requireClinic(await load(st, email), HttpError);
    if (current.demo) {
      const s = statsOf(current, now);
      return { ok: true, mode: 'demo', label: 'Connected (demo)', calledNetwork: false, patients: s.fromSoftware, broughtBackInr: s.broughtBackInr };
    }
    let pulled;
    try { pulled = await pullEka(); }
    catch (e) { throw new HttpError(e.status && e.status < 500 ? e.status : 502, 'connector_failed', e.message || 'Eka.care did not answer.'); }
    const result = await ingestRows(st, email, [...pulled.patients, ...pulled.appointments], EKA_SOURCE, withDataLock, HttpError);
    return { ok: true, mode: 'live', label: 'Connected', calledNetwork: true, ...result };
  }
  if (pathname.startsWith('/api/clinic/visit')) { const vc = await load(st, email); if (vc && vc.role && !hasVisitKit(vc.role)) throw new HttpError(404, 'no_visit_kit', 'The clinic visit kit is only for clinics.'); }
  if (pathname === '/api/clinic/visit' && method === 'GET') return visitView(requireClinic(await load(st, email), HttpError));
  if (pathname === '/api/clinic/visit' && method === 'POST') {
    await mutate(ctx, (c) => { try { c.visit = normalizeVisit(body, now); } catch (e) { bad(HttpError, e); } });
    return { ok: true, visit: visitView(await load(st, email)) };
  }
  if (pathname === '/api/clinic/setup/call' && method === 'POST') {
    const name = cleanName(body.name);
    const phone = cleanPhone(body.phone || '');
    if (!phone) throw new HttpError(400, 'bad_request', 'Add a phone number for the call.');
    const when = clip(body.when || '', 80);
    if (!when) throw new HttpError(400, 'bad_request', 'Add a time that suits you.');
    await withDataLock(email, async () => {
      const cur = await load(st, email) || blank();
      cur.setupCall = { name, phone, when, note: clip(body.note || '', 400), at: new Date().toISOString() };
      await save(st, email, cur);
    });
    const saved = await load(st, email);
    return { ok: true, sent: false, setupCall: saved.setupCall };
  }
  if (pathname === '/api/clinic/setup/finish' && method === 'POST') {
    let drafts = [];
    await mutate(ctx, async (c, data) => {
      const keyCard = await byokSummary(st, email, secret);
      const demoContinue = demoPlatformKey() && (body.demoKey === true || body.demoKey === 'true');
      if (keyCard.source !== 'own' && keyCard.source !== 'credits' && !demoContinue) throw new HttpError(400, 'needs_ai_key', 'Save your AI key before the setup can finish. Agent calls use that key, and you pay your provider directly.');
      if (body.phone) {
        const phone = cleanPhone(body.phone);
        if (phone) c.phone = phone;
      }
      if (body.tone) c.rules = { ...rulesOf(c), tone: clip(body.tone, 240) };
      c.setup = { ...(c.setup || {}), ack: body.ack !== false && body.ack !== 'false', at: Date.now(), minutes: 15 };
      if (body.paste) {
        const rows = parsePaste(body.paste);
        if (rows.length) applyImport(c, rows, Date.now(), 'Paste');
      }
      if (body.csv) {
        let rows; try { rows = parseCsv(String(body.csv)); } catch (e) { bad(HttpError, e); }
        if (rows.length) applyImport(c, rows, Date.now(), 'CSV');
      }
      const pending = (c.drafts || []).filter((d) => d.setup && d.status === 'pending');
      drafts = pending.length >= 3 ? pending.slice(0, 3) : await queueSetupDrafts(st, email, c, data);
    });
    return { drafts, clinic: await presentClinic(st, email, await load(st, email), Date.now(), {}, secret) };
  }
  if (pathname === '/api/clinic/checklist' && method === 'POST') {
    const id = String(body.id || '');
    if (id !== 'form') throw new HttpError(400, 'bad_request', 'That step is completed by importing or by approving a draft.');
    await mutate(ctx, (c) => { c.checklist = { ...(c.checklist || {}), form: true }; });
    return { checklist: checklistOf(await load(st, email), Date.now()) };
  }
  if ((pathname === '/api/clinic/invoices' || pathname === '/api/clinic/invoices/edit') && method === 'POST') {
    let inv; const editing = pathname.endsWith('/edit');
    await mutate(ctx, async (c) => {
      const old = editing ? (c.invoices || []).find((x) => x.id === Number(body.id)) : null;
      if (editing && !old) throw new Error('That invoice is not on file.');
      if (old && old.status === 'paid') throw new Error('A paid invoice cannot be edited. Mark it unpaid first if it was marked paid by mistake.');
      const p = c.patients.find((x) => x.id === Number(body.patientId != null ? body.patientId : old && old.patientId));
      if (!p) throw new Error('Pick someone who is already on file.');
      const items = cleanItems(body.items);
      const gst = body.gst == null || String(body.gst).trim() === '' ? null : Number(body.gst);
      if (gst != null && (!Number.isFinite(gst) || gst < 0 || gst > 100)) throw new Error('GST is a percent, or leave it blank. There is no GSTIN on file.');
      const due = body.due ? Date.parse(body.due) : Date.now() + 7 * DAY;
      if (!due) throw new Error('The due date is not valid.');
      const n = (c.invoices || []).reduce((m, x) => Math.max(m, Number(String(x.number || '').replace(/\D/g, '')) || 0), 1000) + 1;
      const subTotal = items.reduce((s, it) => s + (Number(it.qty) || 0) * (Number(it.rate) || 0), 0);
      let discount = 0; const offerLabel = clip(body.offer || '', 80);
      if (body.discount != null && String(body.discount).trim() !== '') { discount = Number(body.discount); if (!Number.isFinite(discount) || discount < 0) throw new Error('The discount is an amount in rupees.'); }
      else if (offerLabel) { const o = globalThis.OBRules.offerOf(offerLabel); discount = o.type === 'percent' ? Math.round(subTotal * o.value) / 100 : o.type === 'flat' ? o.value : 0; }
      if (discount > subTotal) throw new Error('The discount is more than the invoice amount.');
      inv = {
        id: old ? old.id : nid(c.invoices || []), number: old ? old.number : 'INV-' + n, patientId: p.id, items, gst, status: 'unpaid', discount: Math.round(discount * 100) / 100, offer: offerLabel, appointmentId: Number(body.appointmentId) || null,
        issuedAt: old ? old.issuedAt : new Date().toISOString(), dueAt: new Date(due).toISOString(), paidAt: '', ...(old ? { editedAt: new Date().toISOString(), reminder: old.reminder } : {}),
        upi: clip(body.upi || c.profile?.upi || '', 80), payLink: clip(body.payLink || c.profile?.payLink || '', 300),
        demo: !!p.demo,
      };
      if (invoiceTotal(inv) > MAX_INVOICE) throw new Error('The total is too large. One invoice can be up to ₹10,00,00,000 (10 crore).');
      await attachPayment(c, inv, p, { amount: invoiceTotal(inv), st, email });
      c.invoices = c.invoices || [];
      if (old) c.invoices[c.invoices.indexOf(old)] = inv; else c.invoices.unshift(inv);
    });
    return { invoice: { ...inv, total: invoiceTotal(inv), state: invoiceState(inv) } };
  }
  if (pathname === '/api/clinic/payments/simulate' && method === 'POST') {
    await mutate(ctx, (c) => {
      if (!c.demo) throw new Error('Simulate is only for the sample business. A live payment is marked paid by the Razorpay webhook.');
      const inv = (c.invoices || []).find((x) => x.id === Number(body.id));
      if (!inv) throw new Error('That invoice is not on file.');
      if (inv.status === 'paid') return;
      inv.status = 'paid';
      inv.paidAt = new Date().toISOString();
      inv.paidVia = 'demo';
    });
    return { ok: true, via: 'demo' };
  }
  if (pathname === '/api/clinic/invoices/update' && method === 'POST') {
    await mutate(ctx, (c) => {
      const inv = (c.invoices || []).find((x) => x.id === Number(body.id));
      if (!inv) throw new Error('That invoice is not on file.');
      if (body.status === 'paid') { inv.status = 'paid'; inv.paidAt = new Date().toISOString(); }
      else if (body.status === 'unpaid') { inv.status = 'unpaid'; inv.paidAt = ''; }
      else throw new Error('Mark it paid or unpaid.');
    });
    return { ok: true };
  }
  if (pathname === '/api/clinic/invoices/remind' && method === 'POST') {
    let draft;
    await mutate(ctx, async (c, data) => {
      const inv = (c.invoices || []).find((x) => x.id === Number(body.id));
      if (!inv) throw new Error('That invoice is not on file.');
      const p = c.patients.find((x) => x.id === inv.patientId);
      const total = invoiceTotal(inv);
      if (p) reminderGate(c, p.id, Date.now());
      const stock = `Hi ${p ? p.name : 'there'}, invoice ${inv.number} from ${c.biz} for ${money(total)} is ${invoiceState(inv)}. ${inv.upi ? 'UPI: ' + inv.upi + '. ' : ''}${inv.payLink ? 'Payment link: ' + inv.payLink + '. ' : ''}Email draft: this note can be copied into mail. AIdentify does not send it.`;
      let text = shapeWithTone(c, 'billing', p && p.name, stock);
      if (inv.payLink && !text.includes(inv.payLink)) text = clip(text + ' Payment link: ' + inv.payLink + '.', 4000);
      const aid = ((data.agents || []).find((x) => x.clinicKey === 'billing') || {}).id;
      const wa = p ? waMe(p.phone, text) : '';
      const ap = await queueApproval(st, email, { aid, summary: 'Payment reminder ' + inv.number, request: text + (wa ? '\n\nWhatsApp link (you open it, AIdentify does not send): ' + wa : '') });
      inv.reminder = { status: 'queued', approvalId: ap.id, at: Date.now() };
      draft = { id: nid(c.drafts), agent: 'billing', kind: 'payment', patientId: p ? p.id : null, invoiceId: inv.id, title: 'Payment reminder ' + inv.number, body: text, waLink: wa, status: 'pending', approvalId: ap.id, at: Date.now(), demo: !!inv.demo };
      c.drafts.unshift(draft);
    });
    return { draft };
  }
  const payId = pathname.match(/^\/api\/clinic\/invoices\/(\d+)\/pay$/);
  if (payId && method === 'GET') {
    const c = requireClinic(await load(st, email), HttpError);
    const inv = (c.invoices || []).find((x) => x.id === Number(payId[1]));
    if (!inv) throw new HttpError(404, 'not_found', 'That invoice is not on file.');
    const total = invoiceTotal(inv), p = (c.patients || []).find((x) => x.id === inv.patientId);
    const upi = upiDeepLink({ vpa: inv.upi || (c.profile && c.profile.upi), name: c.biz, amount: total, note: inv.number });
    const link = inv.payMode === 'razorpay' && /^https:\/\//.test(inv.payLink || '') ? inv.payLink : '';
    let qr = '';
    if (upi) { try { qr = await (await import('qrcode')).default.toDataURL(upi, { margin: 1, width: 440 }); } catch { qr = ''; } }
    const msg = `Hi ${p ? p.name : 'there'}, invoice ${inv.number} from ${c.biz} for ${money(total)}.` + (link ? ' Pay here: ' + link : upi ? ' Pay by UPI to ' + (inv.upi || c.profile.upi) + ' (amount ' + money(total) + ', note ' + inv.number + ').' : '');
    return { upi, upiId: inv.upi || (c.profile && c.profile.upi) || '', link, qr, total, wa: p && p.phone ? waMe(p.phone, msg) : '' };
  }
  const printId = pathname.match(/^\/api\/clinic\/invoices\/(\d+)\/(print|pdf)$/);
  if (printId && method === 'GET') {
    const c = requireClinic(await load(st, email), HttpError);
    const inv = (c.invoices || []).find((x) => x.id === Number(printId[1]));
    if (!inv) throw new HttpError(404, 'not_found', 'That invoice is not on file.');
    const { invoiceModel, invoiceHtml, invoicePdfDoc } = await import('./invoice-doc.js');
    const total = invoiceTotal(inv);
    const model = invoiceModel(c, inv, { total, state: invoiceState(inv), upiLink: upiDeepLink({ vpa: inv.upi || (c.profile && c.profile.upi), name: c.biz, amount: total, note: inv.number }) });
    if (printId[2] === 'pdf') return { __bytes: invoicePdfDoc(model), __type: 'application/pdf', __name: (inv.number || 'invoice') + '.pdf' };
    return { __html: await invoiceHtml(model) };
  }
  if (pathname === '/api/clinic/usage' && method === 'GET') {
    const aiKey = await byokSummary(st, email, secret);
    return { usage: await clinicUsage(st, email, await load(st, email), aiKey), aiKey, provider: await providerSpend(st, email, secret), plans: PLANS, pricing: pricingPublic(), inrPerUsd: INR_PER_USD };
  }
  // Skills: short standing instructions for the agents, written by the owner. Used in every draft.
  if (pathname === '/api/clinic/skills' && method === 'POST') {
    const R = globalThis.OBRules, name = R.clean(body.name).slice(0, 40), text = R.clean(body.text).slice(0, 300);
    if (name.length < 3 || R.nonsense(name)) throw new HttpError(400, 'bad_skill', 'The skill name is not clear. Give it a short name in real words (for example “Parking info”).');
    if (!text) throw new HttpError(400, 'bad_skill', 'The instruction is empty. Write what the team should always do.');
    if (text.length < 10) throw new HttpError(400, 'bad_skill', 'The instruction is too short. Write one full sentence of at least 10 letters (for example “Always mention that parking is free behind the building”).');
    if (R.nonsense(text) || !/\p{L}{2}\s+\p{L}{2}/u.test(text)) throw new HttpError(400, 'bad_skill', 'The instruction does not read as real words. Write it as a plain sentence (for example “Always mention that parking is free behind the building”).');
    let skill;
    await mutate(ctx, (c) => {
      c.skills = Array.isArray(c.skills) ? c.skills : [];
      if (c.skills.length >= 12) throw new Error('You can save up to 12 skills. Delete one first.');
      if (c.skills.some((k) => k.name.toLowerCase() === name.toLowerCase())) throw new Error('A skill with that name already exists.');
      skill = { id: nid(c.skills), name, text, at: new Date().toISOString() }; c.skills.push(skill);
    });
    return presentClinic(st, email, await load(st, email), now, { skill }, secret);
  }
  if (pathname === '/api/clinic/skills/delete' && method === 'POST') {
    await mutate(ctx, (c) => { c.skills = (c.skills || []).filter((k) => k.id !== Number(body.id)); });
    return presentClinic(st, email, await load(st, email), now, {}, secret);
  }
  if (pathname === '/api/clinic/tone/reset' && method === 'POST') {
    await mutate(ctx, (c) => { c.toneExamples = []; });
    return { ok: true, toneExamples: [] };
  }
  if (pathname === '/api/clinic/export' && method === 'GET') {
    const c = requireClinic(await load(st, email), HttpError);
    const pack = { product: 'AIdentify', exportedAt: new Date().toISOString(), account: email, clinic: { ...c, formToken: c.formToken ? 'redacted' : '' } };
    return { __bytes: Buffer.from(JSON.stringify(pack, null, 2), 'utf8'), __type: 'application/json; charset=utf-8', __name: 'aaas-clinic-export.json' };
  }
  if (pathname === '/api/clinic/data/delete' && method === 'POST') {
    if (String(body.confirm || '') !== 'delete my data') throw new HttpError(400, 'bad_request', 'Type “delete my data” to confirm. The account stays. The records go.');
    await forgetClinic(st, email);
    return { ok: true, deleted: true };
  }
  if (pathname === '/api/clinic/chat' && method === 'POST') {
    const q = clip(body.message, 2000);
    if (!q) throw new HttpError(400, 'empty', 'Type a question first.');
    const packed = await withDataLock(email, async () => {
      const c = requireClinic(await load(st, email), HttpError);
      const data = await loadData(st, email);
      syncWorkspace(data, c, Date.now());
      await saveData(st, email, data);
      return { c, data, text: digest(c, Date.now()) };
    });
    const grounded = answerQuestion(q, packed.c, Date.now());
    const hist = (Array.isArray(body.history) ? body.history : []).slice(-6).map((m) => ({ r: m.r === 'u' ? 'u' : 'a', t: clip(m.t, 800) }));
    let agentOut = null;
    if (llmReady()) {
      const msg = clinicAiBlock(await byokSummary(st, email, secret));
      if (msg) throw new HttpError(403, 'needs_ai_key', msg);
      const run = startRun(st, email, { rid: String(body.run_id || ''), agent: null });
      try {
        agentOut = await runAgent({
          st, email, userName: userName || '', data: packed.data, agent: null, message: q, history: hist,
          tz: TZ, mode: 'chat', secret, wpSearch, wpChunks,
          app: 'BUSINESS RECORDS counted from the database. Use these numbers exactly. Do not invent people, fees, or dates.\n' + packed.text + (grounded ? '\nCounted answer to prefer: ' + grounded : ''),
          onStep: run.step,
        });
        await run.done(agentOut ? 'ok' : 'fallback', agentOut && agentOut.steps, agentOut && agentOut.approvals);
      } catch (e) {
        await run.done('error', null, null, e);
        if (e && (e.status === 429 || e.code === 'client_limit' || e.code === 'ai_timeout')) throw e;
        agentOut = null;
      }
    }
    const said = agentOut && agentOut.answer ? String(agentOut.answer) : '';
    const n = statsOf(packed.c, Date.now()).patientsLast2Months;
    const hasCount = grounded && (said.includes(String(n)) || said.includes(grounded.slice(0, 24)));
    const answer = grounded && !hasCount ? grounded + (said ? '\n\n' + said : '') : (said || grounded || 'I could not find that in this account’s records.');
    return { answer, mode: agentOut ? 'agent' : 'records', facts: { patientsLast2Months: n }, steps: (agentOut && agentOut.steps) || [], sources: (agentOut && agentOut.sources) || [] };
  }
  return undefined;
}

async function draftFor(ctx, agent, kind, patientId, build) {
  const { st, email } = ctx;
  let draft;
  await mutate(ctx, async (c, data) => {
    const p = c.patients.find((x) => x.id === Number(patientId));
    if (!p) throw new Error('That person is not on file.');
    const made = build(c, p);
    const aid = ((data.agents || []).find((x) => x.clinicKey === agent) || {}).id;
    const waLink = waMe(p.phone, made.body);
    const ap = await queueApproval(st, email, { aid, summary: made.title, request: made.body + (waLink ? '\n\nWhatsApp link (opens on your phone, nothing is sent by AIdentify): ' + waLink : '') });
    draft = { id: nid(c.drafts), agent, kind, patientId: p.id, title: made.title, body: made.body, waLink, status: 'pending', approvalId: ap.id, at: Date.now(), demo: !!p.demo };
    c.drafts.unshift(draft);
  });
  return { draft };
}
