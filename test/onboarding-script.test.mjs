// ONB-8: Chief follows one fixed question script (lib/onboarding-script.js), the first question is neutral, cities understand
// nicknames and typos and ask when unsure, and the script also asks for the business phone and a website or Instagram link.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startServer, ROOT } from './helpers.mjs';
import { STEPS, TOTAL, ask, placeholder } from '../lib/onboarding-script.js';
import '../lib/onboarding-rules.js';

const PW = 'Clinic-pass-123!';
const R = globalThis.OBRules;
const text = (r) => (r.d.say || []).join('\n');
const L = { title: 'dental clinic', who: 'patients', place: 'clinic', services: ['Check-up', 'Scaling and cleaning', 'Root canal treatment'], audience: ['Families', 'Working professionals'], offers: ['Free consultation', '10% off first visit'] };

async function boot() {
  const s = await startServer({ RATE_LIMIT: 'off' });
  let n = 0;
  const account = async () => { const email = `own${++n}@example.com`; const r = await s.api('/api/auth/signup', { email, name: 'Dr Rao', password: PW }); assert.equal(r.status, 200); return { email, tok: r.d.token }; };
  const say = (tok, message, pack) => s.api('/api/clinic/onboard', { message, ...(pack ? { pack } : {}) }, tok);
  return { s, account, say };
}
async function run(say, tok, lines) { let r; for (const l of lines) { r = await say(tok, l); assert.equal(r.status, 200, l + ' -> ' + JSON.stringify(r.d)); } return r; }

test('the script: nine steps in a fixed order, and each one has a question, a hint line and its own input placeholder', () => {
  assert.deepEqual(STEPS, ['role', 'biz', 'locations', 'services', 'offers', 'audience', 'phone', 'web', 'confirm']);
  assert.equal(TOTAL, 8);
  const seen = new Set();
  for (const id of STEPS.filter((x) => x !== 'confirm')) {
    const lines = ask(id, { role: 'dental' }, L);
    assert.ok(lines.length >= 2, id + ' has a question and a hint line');
    assert.match(lines[0], /\?$/, id + ': the first line is the question'); assert.ok(lines[1].length > 20, id + ': the hint says how to answer');
    const ph = placeholder(id, { role: 'dental' }, L); assert.ok(ph && ph !== 'Type your answer…', id + ' placeholder'); assert.ok(!seen.has(ph), 'placeholders differ per step'); seen.add(ph);
  }
  for (const id of ['phone', 'web']) assert.match(ask(id, {}, L).join(' '), /skip/i, id + ' is optional and says so');
});

test('the first question is neutral for everyone; the "came in through" wording only appears for a real industry page', () => {
  const first = ask('role', { step: 'role', hint: '' }, L).join(' ');
  assert.match(first, /What kind of business do you run\?/); assert.doesNotMatch(first, /Are you running|aesthetic|parlou?r/i);
  const hinted = ask('role', { step: 'role', hint: 'dental' }, L).join(' ');
  assert.match(hinted, /came in through our dental clinic page/i); assert.doesNotMatch(hinted, /Are you running/);
});

test('cities: nicknames and short forms are registered at once as the real city', () => {
  for (const [typed, city] of [['hyd', 'Hyderabad'], ['Hyd', 'Hyderabad'], ['HYDERABAD', 'Hyderabad'], ['blr', 'Bengaluru'], ['Bangalore', 'Bengaluru'], ['vizag', 'Visakhapatnam'], ['bombay', 'Mumbai'], ['madras', 'Chennai'], ['calcutta', 'Kolkata'], ['secbad', 'Secunderabad'], ['gurgaon', 'Gurugram'], ['pune', 'Pune']]) {
    const r = R.resolveCity(typed);
    assert.equal(r.kind, 'sure', typed + ' -> ' + JSON.stringify(r)); assert.equal(r.value, city, typed);
  }
});

test('cities: a likely typo is confirmed, two possible cities are asked about, an unlisted real place is kept, nonsense is refused', () => {
  let r = R.resolveCity('hydrabad'); assert.equal(r.kind, 'confirm'); assert.deepEqual(r.options, ['Hyderabad']);
  r = R.resolveCity('bengalore'); assert.equal(r.kind, 'sure', 'a known spelling of Bengaluru'); assert.equal(r.value, 'Bengaluru');
  r = R.resolveCity('vishakapatnam'); assert.equal(r.kind, 'confirm'); assert.deepEqual(r.options, ['Visakhapatnam']);
  r = R.resolveCity('kol'); assert.equal(r.kind, 'which'); assert.ok(r.options.includes('Kolkata') && r.options.includes('Kollam') && r.options.length >= 2);
  r = R.resolveCity('gu'); assert.equal(r.kind, 'which'); assert.ok(r.options.includes('Guntur'));
  r = R.resolveCity('Tenali'); assert.equal(r.kind, 'unknown'); assert.equal(r.value, 'Tenali');
  for (const bad of ['Qwxzt', '12345', 'a', 'owner@gmail.com', 'Hyderabad 500081']) assert.equal(R.resolveCity(bad).kind, 'bad', bad);
  // the shared single-city rule used by the server accepts the sure kinds, so "Hyd" is never stored
  assert.equal(R.location('hyd').value, 'Hyderabad'); assert.equal(R.location('Hyderabad').value, 'Hyderabad');
});

test('a website or Instagram link: a domain, a link or an @handle becomes a clean https link; text that is not a link is refused', () => {
  for (const [typed, out] of [['www.smilecare.in', 'https://www.smilecare.in'], ['https://smilecare.in/about', 'https://smilecare.in/about'], ['SmileCare.IN', 'https://smilecare.in'], ['@smilecare', 'https://instagram.com/smilecare'], ['instagram.com/smilecare', 'https://instagram.com/smilecare']]) {
    const r = R.website(typed); assert.equal(r.ok, true, typed + ' ' + r.message); assert.equal(r.value, out, typed);
  }
  for (const bad of ['smilecare', 'two words.com', 'javascript:alert(1)', 'a@b.com', 'http://', 'x'.repeat(130) + '.com']) { const r = R.website(bad); assert.equal(r.ok, false, bad); assert.equal(r.message, R.MSG.website); }
});

test('a whole conversation: "hyd and vizag" is saved as Hyderabad and Visakhapatnam, with the phone and the website, and Chief says what it understood', async () => {
  const { s, account, say } = await boot();
  try {
    const a = await account();
    const first = await say(a.tok, '');
    assert.match(text(first), /What kind of business do you run\?/); assert.match(text(first), /8 (short )?questions/i); assert.equal(first.d.progress.of, 8);
    assert.ok(first.d.placeholder && first.d.placeholder !== 'Type your answer…', 'the route returns the placeholder for the box');
    let r = await run(say, a.tok, ['dental clinic', 'Smile Care']);
    r = await say(a.tok, 'hyd and vizag');
    assert.equal(r.d.step, 'services'); assert.match(text(r), /Got it: Hyderabad, Visakhapatnam\./); assert.match(text(r), /I read “hyd” as Hyderabad/); assert.match(text(r), /I read “vizag” as Visakhapatnam/);
    r = await run(say, a.tok, ['Root canal treatment, Scaling and cleaning', 'none', 'Families']);
    assert.equal(r.d.step, 'phone'); assert.match(text(r), /10-digit/);
    r = await say(a.tok, 'my number is +91 98765 43210'); assert.equal(r.d.step, 'web');
    r = await say(a.tok, 'www.smilecare.in'); assert.equal(r.d.step, 'confirm');
    assert.match(text(r), /Where: Hyderabad, Visakhapatnam/); assert.match(text(r), /Phone: \+91 9876543210/); assert.match(text(r), /Website: https:\/\/www\.smilecare\.in/);
    const done = await say(a.tok, 'yes'); assert.equal(done.d.done, true, JSON.stringify(done.d));
    const c = (await s.api('/api/clinic', undefined, a.tok)).d;
    assert.equal(c.city, 'Hyderabad, Visakhapatnam'); assert.deepEqual(c.profile.locations, ['Hyderabad', 'Visakhapatnam']);
    assert.match(String(c.phone), /9876543210$/); assert.equal(c.profile.website, 'https://www.smilecare.in');
  } finally { await s.stop(); }
});

test('an unsure city is asked about: "hydrabad" -> "Did you mean Hyderabad?"; yes registers it; no lets them retype; "kol" asks which', async () => {
  const { s, account, say } = await boot();
  try {
    const a = await account();
    await run(say, a.tok, ['', 'dental clinic', 'Smile Care']);
    let r = await say(a.tok, 'hydrabad, pune');
    assert.equal(r.d.step, 'locations2'); assert.match(text(r), /Did you mean Hyderabad\?/);
    r = await say(a.tok, 'yes'); assert.equal(r.d.step, 'services'); assert.match(text(r), /Got it: Hyderabad, Pune\./);
    // back to the cities, and say no to the guess
    r = await say(a.tok, 'change cities'); r = await say(a.tok, 'hydrabad');
    assert.equal(r.d.step, 'locations2');
    r = await say(a.tok, 'no'); assert.equal(r.d.step, 'locations2'); assert.match(text(r), /hydrabad/i); assert.match(text(r), /type|tell me/i);
    r = await say(a.tok, 'hydrabad'); assert.equal(r.d.step, 'confirm', 'typing the same word again keeps it as typed instead of asking forever'); assert.match(text(r), /Where: Hydrabad/);
    // which one
    r = await say(a.tok, 'change cities'); r = await say(a.tok, 'kol');
    assert.equal(r.d.step, 'locations2'); assert.match(text(r), /Which one/); assert.match(text(r), /Kolkata/);
    r = await say(a.tok, 'Kolkata'); assert.equal(r.d.step, 'confirm'); assert.match(text(r), /Where: Kolkata/);
    // an unlisted real place is kept as typed and no question is asked
    r = await say(a.tok, 'change cities'); r = await say(a.tok, 'Tenali'); assert.equal(r.d.step, 'confirm'); assert.match(text(r), /Where: Tenali/);
    // the saved draft resumes on another session at the same question
    r = await say(a.tok, 'change cities'); await say(a.tok, 'hydrabad');
    const login = await s.api('/api/auth/login', { email: a.email, password: PW });
    const back = await say(login.d.token, ''); assert.equal(back.d.step, 'locations2'); assert.match(text(back), /Did you mean Hyderabad\?/);
  } finally { await s.stop(); }
});

test('the optional steps: skip leaves them empty; a bad phone or link gets the fixed retry wording and the same question again', async () => {
  const { s, account, say } = await boot();
  try {
    const a = await account();
    await run(say, a.tok, ['', 'dental clinic', 'Smile Care', 'Pune', 'Check-up', 'none', 'Families']);
    let r = await say(a.tok, '12345'); assert.equal(r.d.step, 'phone'); assert.match(text(r), /Let’s try that again/); assert.ok(text(r).includes('10 digits'));
    r = await say(a.tok, '5876543210'); assert.equal(r.d.step, 'phone'); assert.match(text(r), /6, 7, 8 or 9/);
    r = await say(a.tok, 'skip'); assert.equal(r.d.step, 'web'); assert.match(text(r), /add it later|Settings/i);
    r = await say(a.tok, 'smilecare'); assert.equal(r.d.step, 'web'); assert.ok(text(r).includes(R.MSG.website)); assert.match(text(r), /Let’s try that again/);
    r = await say(a.tok, "I don't have one yet"); assert.equal(r.d.step, 'confirm'); assert.match(text(r), /Phone: not added/); assert.match(text(r), /Website: not added/);
    r = await say(a.tok, 'change phone'); assert.equal(r.d.step, 'phone'); r = await say(a.tok, '9876543210'); assert.equal(r.d.step, 'confirm'); assert.match(text(r), /Phone: \+91 9876543210/);
    const done = await say(a.tok, 'yes'); assert.equal(done.d.done, true);
    const c = (await s.api('/api/clinic', undefined, a.tok)).d; assert.equal(c.profile.website || '', '');
  } finally { await s.stop(); }
});

test('the server never trusts the page: a bad website sent straight to /api/clinic/profile is refused, a good one is stored clean', async () => {
  const { s, account } = await boot();
  try {
    const a = await account();
    const bad = await s.api('/api/clinic/profile', { website: 'not a link' }, a.tok);
    assert.equal(bad.status, 400, JSON.stringify(bad.d)); assert.equal(bad.d.error, 'bad_profile'); assert.ok(bad.d.fields && bad.d.fields.website, 'the field is named');
    const ok = await s.api('/api/clinic/profile', { website: 'SmileCare.in' }, a.tok); assert.equal(ok.status, 200, JSON.stringify(ok.d));
    assert.equal((await s.api('/api/clinic', undefined, a.tok)).d.profile.website, 'https://smilecare.in');
  } finally { await s.stop(); }
});

test('the shared sign-in door (/Aesthetic, used by every sign-in and sign-up link) never makes Chief guess an industry; a real industry page still does', () => {
  const html = fs.readFileSync(path.join(ROOT, 'clinic.html'), 'utf8');
  assert.match(html, /const SIGN_IN_DOOR = '\/aesthetic'/);
  assert.match(html, /function cbPackHint\(\) \{[^\n]*ep\.id !== 'other' && String\(ep\.path \|\| ''\)\.toLowerCase\(\) !== SIGN_IN_DOOR \? ep\.id : ''/);
  // every link on the landing page still goes to that same door, so this one rule covers them all
  assert.match(fs.readFileSync(path.join(ROOT, 'home.js'), 'utf8'), /const SIGNUP_URL = '\/Aesthetic#signup'/);
});

test('the page shows the placeholder Chief sends, and the wording lives only in the script file', () => {
  const html = fs.readFileSync(path.join(ROOT, 'clinic.html'), 'utf8');
  assert.match(html, /inp\.placeholder = cb\.placeholder/, 'the box is updated on every turn, not only when the page is first drawn');
  assert.doesNotMatch(html, / of 6<|' of 6'|of: 6 \}/, 'the question count comes from Chief (8), not from a number in the page');
  assert.match(html, /function cbNo\(\)/);
  assert.match(html, /cb\.placeholder/); assert.match(html, /placeholder="\$\{esc\(cb\.placeholder \|\| 'Type your answer…'\)\}"/);
  const chat = fs.readFileSync(path.join(ROOT, 'lib', 'onboarding-chat.js'), 'utf8');
  assert.doesNotMatch(chat, /What is the name of your|Which city or cities|Do you run any offers|Who are your best/, 'no question sentence is left in the logic file');
});
