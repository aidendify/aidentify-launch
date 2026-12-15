// Funnel onboarding (Dec 15 2026): every setup path asks "Do you already have a website?". A yes saves the link and stops the
// automatic Funnel build (100 credits); a no builds as before. The guided chat's existing website question decides it too.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startServer, ROOT } from './helpers.mjs';
import '../lib/onboarding-rules.js';

const R = globalThis.OBRules;
const PW = 'Clinic-pass-123!';
const page = fs.readFileSync(path.join(ROOT, 'clinic.html'), 'utf8');

test('rules: hasSite reads yes/no/blank and ownSite tells a website from a social page', () => {
  assert.equal(R.hasSite('yes').value, 'yes'); assert.equal(R.hasSite('No').value, 'no'); assert.equal(R.hasSite('').value, '');
  assert.equal(R.hasSite('maybe').ok, false);
  assert.equal(R.ownSite('https://smilecare.in'), true);
  assert.equal(R.ownSite('https://instagram.com/smilecare'), false);
  assert.equal(R.ownSite('https://www.facebook.com/smilecare'), false);
  assert.equal(R.ownSite(''), false);
});

test('profile: the website answer and link are saved; a bad answer is refused', async () => {
  const s = await startServer({ RATE_LIMIT: 'off' });
  try {
    const signed = await s.api('/api/auth/signup', { email: 'yes@example.com', name: 'Dr Rao', password: PW });
    const tok = signed.d.token;
    const r = await s.api('/api/clinic/profile', { biz: 'Smile Care', hasSite: 'yes', website: 'www.smilecare.in' }, tok);
    assert.equal(r.status, 200, JSON.stringify(r.d));
    let c = (await s.api('/api/clinic', undefined, tok)).d;
    assert.equal(c.profile.hasSite, 'yes'); assert.equal(c.profile.website, 'https://www.smilecare.in');
    // a later save that does not send the answer keeps it
    assert.equal((await s.api('/api/clinic/profile', { biz: 'Smile Care Dental' }, tok)).status, 200);
    c = (await s.api('/api/clinic', undefined, tok)).d; assert.equal(c.profile.hasSite, 'yes');
    const bad = await s.api('/api/clinic/profile', { hasSite: 'perhaps' }, tok);
    assert.equal(bad.status, 400); assert.ok(bad.d.fields && bad.d.fields.hasSite);
  } finally { await s.stop(); }
});

async function chat(s, email, web) {
  const signed = await s.api('/api/auth/signup', { email, name: 'Dr Rao', password: PW });
  const tok = signed.d.token;
  await s.api('/api/clinic/onboard', { message: '' }, tok);
  for (const l of ['I run a dental clinic', 'Smile Care', 'Hyderabad', 'Root canal treatment, Scaling and cleaning', 'Free consultation', 'Families, Working professionals', 'skip', web, 'yes']) {
    const r = await s.api('/api/clinic/onboard', { message: l }, tok); assert.equal(r.status, 200, l + ' -> ' + JSON.stringify(r.d));
  }
  return (await s.api('/api/clinic', undefined, tok)).d.profile;
}
test('guided chat: its existing website answer decides the build (website = yes; skip or Instagram = no)', async () => {
  const s = await startServer({ RATE_LIMIT: 'off', AI_PROVIDER: 'openrouter', OPENROUTER_API_KEY: 'keyyy' });
  try {
    const a = await chat(s, 'c1@example.com', 'www.smilecare.in');
    assert.equal(a.hasSite, 'yes'); assert.equal(a.website, 'https://www.smilecare.in');
    assert.equal((await chat(s, 'c2@example.com', 'skip')).hasSite, 'no');
    assert.equal((await chat(s, 'c3@example.com', '@smilecare')).hasSite, 'no');
  } finally { await s.stop(); }
});

test('page: the short question, the one-step form and step-by-step setup all ask the website question', () => {
  const qs = page.slice(page.indexOf('function quickStartView('), page.indexOf('let cb = null'));
  assert.equal((qs.match(/siteQ\(v0, (true|false)\)/g) || []).length, 2, 'short form and one-step form');
  const wiz = page.slice(page.indexOf('function setupView('), page.indexOf('// ---------- Owner app'));
  assert.match(wiz, /siteQ\(/, 'step-by-step Business details');
  assert.match(page, /Do you already have a website\?/);
  const qsFn = page.slice(page.indexOf('async function quickStart('), page.indexOf('function website()'));
  assert.match(qsFn, /siteAnswer\(f\)/); assert.match(qsFn, /body\.hasSite/);
  const det = page.slice(page.indexOf("if (name === 'setup-details')"), page.indexOf("if (name === 'setup-skip')"));
  assert.match(det, /siteAnswer\(f\)/);
});

test('page: with a yes the home-page idea goes to Chief but no Funnel build starts; otherwise the build runs as before', () => {
  const fn = page.slice(page.indexOf('async function consumeLaunchPrompt('), page.indexOf('async function reload('));
  const yes = fn.indexOf("siteChoice() === 'yes'"), build = fn.indexOf('startSiteBuild(p)');
  assert.ok(yes > 0 && build > yes, 'the yes check comes before the build');
  const yesBlock = fn.slice(yes, build);
  assert.doesNotMatch(yesBlock, /startSiteBuild/); assert.match(yesBlock, /return false/); assert.match(yesBlock, /no credits were used/);
  assert.match(fn, /takePendingPrompt\(\);[\s\S]*siteChoice/, 'the idea is used up either way, so a reload does not build later');
});
