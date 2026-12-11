// ONB-7.2: Chief asks the onboarding questions, the owner types the answers. The server drives the order (no AI needed),
// every answer goes through OBRules, and the account ends up exactly as the old form left it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startServer, ROOT } from './helpers.mjs';
import { turn } from '../lib/onboarding-chat.js';
import '../lib/onboarding-rules.js';

const PW = 'Clinic-pass-123!';
const R = globalThis.OBRules;
const text = (r) => (r.d.say || []).join('\n');

async function boot(env = {}) {
  const s = await startServer({ RATE_LIMIT: 'off', ...env });
  let n = 0;
  const account = async (email = `owner${++n}@example.com`) => {
    const signed = await s.api('/api/auth/signup', { email, name: 'Dr Rao', password: PW });
    assert.equal(signed.status, 200, JSON.stringify(signed.d));
    return { email, tok: signed.d.token };
  };
  const say = (tok, message, pack) => s.api('/api/clinic/onboard', { message, ...(pack ? { pack } : {}) }, tok);
  const row = (email) => Object.values(JSON.parse(fs.readFileSync(path.join(s.dir, 'data', 'kv.json'), 'utf8'))).find((x) => x && x.k === 'as_clinic:' + email);
  return { s, account, say, row };
}
async function run(say, tok, lines) { let r; for (const l of lines) { r = await say(tok, l); assert.equal(r.status, 200, l + ' -> ' + JSON.stringify(r.d)); } return r; }

test('a whole conversation with no AI key at all (keyyy on the server) creates the team the same way the old form did', async () => {
  const { s, account, say, row } = await boot({ AI_PROVIDER: 'openrouter', OPENROUTER_API_KEY: 'keyyy' });
  try {
    const a = await account();
    const first = await say(a.tok, '');
    assert.equal(first.status, 200, JSON.stringify(first.d));
    assert.equal(first.d.done, false); assert.equal(first.d.step, 'role');
    assert.match(text(first), /Chief/); assert.match(text(first), /what kind of business/i);
    const r = await run(say, a.tok, ['I run a dental clinic', 'Smile Care', 'Hyderabad, Secunderabad', 'Root canal treatment, Scaling and cleaning', 'Free consultation', 'Families, Working professionals', 'skip', 'skip']);
    assert.equal(r.d.step, 'confirm'); assert.match(text(r), /Smile Care/); assert.match(text(r), /Root canal treatment/);
    const done = await say(a.tok, 'yes');
    assert.equal(done.status, 200, JSON.stringify(done.d));
    assert.equal(done.d.done, true);
    assert.equal(done.d.clinic.role, 'dental'); assert.equal(done.d.clinic.biz, 'Smile Care');
    // the stored account is the same as the old two-call flow with the same answers
    const b = await account();
    const old = { biz: 'Smile Care', locations: ['Hyderabad', 'Secunderabad'], services: ['Root canal treatment', 'Scaling and cleaning'], audience: ['Families', 'Working professionals'], offers: ['Free consultation'], final: true, role: 'dental' };
    assert.equal((await s.api('/api/clinic/profile', old, b.tok)).status, 200);
    assert.equal((await s.api('/api/clinic/role', { role: 'dental' }, b.tok)).status, 200);
    const A = (await s.api('/api/clinic', undefined, a.tok)).d, B = (await s.api('/api/clinic', undefined, b.tok)).d;
    for (const k of ['role', 'biz', 'city', 'roleTitle']) assert.deepEqual(A[k], B[k], k);
    for (const k of ['services', 'audience', 'offer', 'offers', 'locations', 'businessType']) assert.deepEqual(A.profile[k], B.profile[k], 'profile.' + k);
    assert.equal(A.agents.length, B.agents.length);
    // the draft is gone and never reaches the page
    assert.doesNotMatch(JSON.stringify(A), /"ob":/); assert.doesNotMatch(JSON.stringify(row(a.email)), /\\"ob\\":/);
  } finally { await s.stop(); }
});

test('bad answers: Chief says what is wrong with the same words the old form used, and asks again at the same step', async () => {
  const { s, account, say } = await boot();
  try {
    const a = await account();
    await run(say, a.tok, ['', 'dental clinic']);
    let r = await say(a.tok, '12345'); assert.equal(r.d.step, 'biz'); assert.ok(text(r).includes(R.MSG.biz));
    r = await say(a.tok, 'owner@gmail.com'); assert.equal(r.d.step, 'biz'); assert.ok(text(r).includes(R.MSG.biz));
    r = await say(a.tok, 'Smile Care'); assert.equal(r.d.step, 'locations');
    r = await say(a.tok, 'Hyderabad 500081'); assert.equal(r.d.step, 'locations'); assert.ok(text(r).includes(R.MSG.location));
    r = await say(a.tok, 'Qwxzt'); assert.equal(r.d.step, 'locations');
    r = await say(a.tok, 'Hyderabad'); assert.equal(r.d.step, 'services');
    r = await say(a.tok, 'asdf'); assert.equal(r.d.step, 'services'); assert.ok(text(r).includes(R.MSG.nonsense));
    r = await say(a.tok, 'Facial, Haircut'); assert.equal(r.d.step, 'services'); assert.match(text(r), /doesn’t fit a dental clinic/);
    r = await say(a.tok, Array.from({ length: 25 }, (_, i) => 'Service ' + 'abcdefghijklmnopqrstuvwxy'[i]).join(', ')); assert.equal(r.d.step, 'services'); assert.ok(text(r).includes(R.MSG.serviceMax));
    r = await say(a.tok, 'Check-up'); assert.equal(r.d.step, 'offers');
    r = await say(a.tok, 'yes'); assert.equal(r.d.step, 'offers', '"yes" is not an offer');
    r = await say(a.tok, 'none'); assert.equal(r.d.step, 'audience');
    r = await say(a.tok, '555'); assert.equal(r.d.step, 'audience');
  } finally { await s.stop(); }
});

test('lists: services and customers keep "and" inside an item; places split on "and" and "&"', async () => {
  const { s, account, say } = await boot();
  try {
    const a = await account();
    await run(say, a.tok, ['', 'salon', 'Glow Studio']);
    let r = await say(a.tok, 'Hyderabad and Secunderabad & Pune'); assert.equal(r.d.step, 'services'); assert.match(text(r), /Hyderabad, Secunderabad, Pune/);
    r = await say(a.tok, 'Manicure and pedicure, Haircut'); assert.equal(r.d.step, 'offers');
    r = await say(a.tok, 'none'); assert.equal(r.d.step, 'audience');
    r = await say(a.tok, 'Brides and grooms, Working professionals'); assert.equal(r.d.step, 'phone'); await say(a.tok, 'skip'); r = await say(a.tok, 'skip'); assert.equal(r.d.step, 'confirm');
    assert.match(text(r), /Manicure and pedicure, Haircut/); assert.match(text(r), /Brides and grooms, Working professionals/);
    assert.match(text(r), /Where: Hyderabad, Secunderabad, Pune/);
    // lead-in words are tolerated
    const b = await account();
    await run(say, b.tok, ['', 'salon', 'my business is called Glow Studio']);
    r = await say(b.tok, 'we work in Hyderabad'); assert.equal(r.d.step, 'services'); assert.match(text(r), /Got it: Hyderabad\./);
    r = await say(b.tok, 'we offer Haircut, Facial'); assert.equal(r.d.step, 'offers'); assert.match(text(r), /2 services/);
  } finally { await s.stop(); }
});

test('resume: closing the page and signing in again (a new session) asks the same question with the earlier answers kept', async () => {
  const { s, account, say } = await boot();
  try {
    const a = await account();
    await run(say, a.tok, ['', 'real estate agency', 'Prime Homes', 'Pune']);
    const login = await s.api('/api/auth/login', { email: a.email, password: PW });
    assert.equal(login.status, 200);
    const back = await say(login.d.token, '');
    assert.equal(back.d.step, 'services'); assert.match(text(back), /Welcome back/); assert.match(text(back), /what do you offer/i);
    const r = await run(say, login.d.token, ['Site visits, Resale', 'none', 'Home buyers', 'skip', 'skip']);
    assert.equal(r.d.step, 'confirm'); assert.match(text(r), /Prime Homes/); assert.match(text(r), /Pune/);
    const GET = await s.api('/api/clinic/onboard', undefined, login.d.token);
    assert.equal(GET.status, 200); assert.equal(GET.d.step, 'confirm');
  } finally { await s.stop(); }
});

test('a page opened on an industry URL asks "You came in through our … page. Is that the kind of business you run?" first; "yes" accepts it, anything else is read as the real answer', async () => {
  const { s, account, say } = await boot();
  try {
    const a = await account();
    let r = await say(a.tok, '', 'dental');
    assert.match(text(r), /You came in through our dental clinic page/); assert.doesNotMatch(text(r), /Are you running/);
    r = await say(a.tok, 'yes'); assert.equal(r.d.step, 'biz'); assert.match(text(r), /dental clinic/i);
    const b = await account();
    await say(b.tok, '', 'dental');
    r = await say(b.tok, 'we run a digital marketing agency'); assert.equal(r.d.step, 'biz'); assert.match(text(r), /digital marketing agency/i);
    await run(say, b.tok, ['Reach Co', 'Pune', 'SEO, Google Ads', 'none', 'Startups and founders', 'skip', 'skip']);
    const done = await say(b.tok, 'yes');
    assert.equal(done.d.clinic.role, 'marketing', 'what they typed wins over the URL');
  } finally { await s.stop(); }
});

test('an industry that is not in the list becomes "other" with what the owner typed, and Chief suggests from that kit', async () => {
  const { s, account, say } = await boot();
  try {
    const a = await account();
    await say(a.tok, '');
    let r = await say(a.tok, 'bakery'); assert.equal(r.d.step, 'biz'); assert.match(text(r), /bakery/i);
    await run(say, a.tok, ['Sweet Tooth', 'Pune']);
    r = await say(a.tok, ''); assert.match(text(r), /Birthday cakes/, 'the bakery kit gives the examples');
    await run(say, a.tok, ['Birthday cakes, Cupcakes', 'none', 'Families', 'skip', 'skip']);
    const done = await say(a.tok, 'yes');
    assert.equal(done.status, 200, JSON.stringify(done.d));
    assert.equal(done.d.clinic.role, 'other'); assert.equal(done.d.clinic.profile.businessType, 'bakery');
    // nonsense or "yes" is never taken as a kind of business
    const b = await account();
    await say(b.tok, '');
    r = await say(b.tok, 'asdf'); assert.equal(r.d.step, 'type');
    r = await say(b.tok, 'yes'); assert.equal(r.d.step, 'type');
    r = await say(b.tok, 'something else'); assert.equal(r.d.step, 'type');
    r = await say(b.tok, 'pet clinic'); assert.equal(r.d.step, 'biz');
  } finally { await s.stop(); }
});

test('words pick the industry from the shared word tables; a weak or tied match is confirmed, never assumed', async () => {
  const pick = async (t) => { const r = await turn({ step: 'role', hint: '' }, t, {}); return { step: r.ob.step, role: r.ob.role, ambig: r.ob.ambig }; };
  for (const [t, role] of [['dentist', 'dental'], ['I run a gym', 'studio'], ['interior designer', 'home'], ['digital marketing agency', 'marketing'], ['we are real estate brokers', 'realestate'], ['skin clinic', 'aesthetic'], ['JEE coaching classes', 'institute']]) {
    const g = await pick(t);
    assert.ok((g.step === 'biz' && g.role === role) || (g.step === 'role2' && (g.ambig || []).includes(role)), t + ' -> ' + JSON.stringify(g));
  }
  const unclear = await pick('hmm not sure'); assert.notEqual(unclear.step, 'biz', 'an unclear answer is not turned into an industry');
});

test('back, start over, change …, and "change industry" keep what still fits', async () => {
  const { s, account, say } = await boot();
  try {
    const a = await account();
    await run(say, a.tok, ['', 'dental clinic', 'Smile Care', 'Hyderabad']);
    let r = await say(a.tok, 'back'); assert.equal(r.d.step, 'locations');
    r = await say(a.tok, 'Pune'); assert.equal(r.d.step, 'services');
    await run(say, a.tok, ['Check-up, Fillings', 'none', 'Families']);
    r = await say(a.tok, 'change cities'); assert.equal(r.d.step, 'locations');
    r = await say(a.tok, 'Mumbai'); assert.equal(r.d.step, 'confirm', 'a change goes straight back to the brief'); assert.match(text(r), /Where: Mumbai/);
    r = await say(a.tok, 'change industry'); assert.equal(r.d.step, 'role');
    r = await say(a.tok, 'marketing agency'); assert.equal(r.d.step, 'services', 'dental services do not fit an agency, so Chief asks for them again');
    assert.match(text(r), /do not fit/i);
    r = await say(a.tok, 'SEO, Google Ads'); assert.equal(r.d.step, 'confirm'); assert.match(text(r), /SEO, Google Ads/); assert.match(text(r), /Smile Care/);
    r = await say(a.tok, 'start over'); assert.equal(r.d.step, 'role');
    r = await say(a.tok, ''); assert.match(text(r), /what kind of business/i);
    const GET = await s.api('/api/clinic', undefined, a.tok); assert.equal(GET.d.needsRole, true, 'nothing was created by a restart');
  } finally { await s.stop(); }
});

test('after the team exists the route answers "done" and never throws, messages are capped, and only signed-in accounts can talk to Chief', async () => {
  const { s, account, say } = await boot();
  try {
    assert.equal((await s.api('/api/clinic/onboard', { message: 'hi' })).status, 401);
    const a = await account();
    await run(say, a.tok, ['', 'dental clinic', 'Smile Care', 'Pune', 'Check-up', 'none', 'Families', 'skip', 'skip', 'yes']);
    const again = await say(a.tok, 'anything');
    assert.equal(again.status, 200, JSON.stringify(again.d)); assert.equal(again.d.done, true); assert.ok(again.d.clinic.role);
    const g = await s.api('/api/clinic/onboard', undefined, a.tok); assert.equal(g.status, 200); assert.equal(g.d.done, true);
    const b = await account();
    assert.equal((await say(b.tok, 'x'.repeat(2500))).status, 400);
    await say(b.tok, '');
    const long = await say(b.tok, 'dental clinic ' + 'very long '.repeat(80));
    assert.equal(long.status, 200, JSON.stringify(long.d));
  } finally { await s.stop(); }
});

test('the page asks nothing itself: a chat box that talks to /api/clinic/onboard, with no option widgets, no key step and no client-side draft (ONB-7.3)', () => {
  const html = fs.readFileSync(path.join(ROOT, 'clinic.html'), 'utf8');
  assert.match(html, /\/api\/clinic\/onboard/);
  assert.match(html, /data-act="onboard"/);
  assert.match(html, /role="log"/, 'the conversation is a live region for screen readers');
  assert.match(html, /aria-label="Your answer"/);
  // nothing to click or pick: no cards, chips, tag boxes, city list, step buttons or radio groups for the industry
  assert.doesNotMatch(html, /ob-cards|ob-chip|ob-tag|ob-loc|ob-step|data-ob=|name="role"/);
  // no AI key anywhere in the owner page, and the old browser-side draft is gone
  assert.doesNotMatch(html, /aaas_ob_draft|Connect your AI|aiKeyFields|Use your own AI key/);
  // the page carries no question order and no field list of its own
  assert.doesNotMatch(html, /obSteps|obCheck|obPayload|obNext/);
  // Back, Start over and the setup-call and sign-out links remain
  assert.match(html, /data-cb="back"/); assert.match(html, /data-cb="restart"/);
  assert.match(html, /Prefer a setup call\?/);
});

test('an answer typed as the very first message (the opening request never arrived) is read as an answer, not answered with the greeting', async () => {
  const { s, account, say } = await boot();
  try {
    const a = await account();
    const r = await say(a.tok, 'we run a dental clinic');
    assert.equal(r.status, 200, JSON.stringify(r.d));
    assert.equal(r.d.step, 'biz'); assert.match(text(r), /dental clinic/i);
    const b = await account();
    const g = await say(b.tok, '12345');
    assert.equal(g.d.step, 'type', 'a number is not a kind of business'); assert.match(text(g), /could not tell what kind of business/i);
  } finally { await s.stop(); }
});
