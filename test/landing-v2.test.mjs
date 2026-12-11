// Landing site (AIDENTIFY_SITE=landing): v2 is /. v1 stays at /v1. /v2 and /white-label keep working.
// The product server still serves the app at /.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { startServer, ROOT } from './helpers.mjs';
import { BUSINESS_TYPES } from '../lib/waitlist.js';
import { applyPriceTokens, SELF_HOSTED_INR, HOSTED_INR, SETUP_INR } from '../lib/pricing.js';

const read = (name) => fs.readFileSync(path.join(ROOT, name), 'utf8');
const SECTION_ROUTES = [['/why-aidentify', 'problem'], ['/benefits', 'benefits'], ['/how-it-works', 'how'], ['/who-its-for', 'who'], ['/features', 'features'], ['/faq', 'faq']];

test('landing v2 reuses the waitlist business types, with no default on the main page', () => {
  const js = read('landing-v2.js');
  const listed = Function('return ' + js.match(/const BUSINESS_TYPES = (\[[\s\S]*?\]);/)[1])();
  assert.deepEqual(listed, BUSINESS_TYPES);
  assert.ok(BUSINESS_TYPES.length >= 14, 'canonical list is the server list');
  assert.equal(new Set(BUSINESS_TYPES).size, BUSINESS_TYPES.length);
  assert.ok(BUSINESS_TYPES.includes('Digital marketing agency'));
  assert.ok(BUSINESS_TYPES.includes('Other'));

  const main = read('landing-v2.html');
  const wl = read('white-label.html');
  const productHome = read('home.html');
  const homeBrand = productHome.match(/<a class="brand"[^>]*>([\s\S]*?)<\/a>/)?.[1] || '';
  assert.match(homeBrand, /src="\/brand\/aidentify-logo\.svg"/);
  assert.match(homeBrand, /class="brand-ai">AI<\/span>/);
  assert.match(homeBrand, /class="brand-rest">dentify<\/span>/);
  // v2.15.11: the home page is the dark "Hire an AI team." landing with the chat composer and four plans
  assert.match(productHome, /<h1 id="hero-title">Hire an AI team\.<\/h1>/);
  assert.match(productHome, /<textarea id="prompt"/);
  assert.match(productHome, /href="\/Aesthetic" class="hide-sm">Sign in/);
  assert.match(productHome, /href="\/Aesthetic#signup" data-start class="btn-dark">Get started/);
  assert.match(productHome, /href="\/api\/auth\/google\/start\?next=clinic"/);
  assert.match(productHome, /<meta name="theme-color" content="#140E0C">/); // UI-9: Molten
  const homeJs = read('home.js');
  for (const plan of ['Free', 'Standard', 'Premium', 'Agency']) assert.match(homeJs, new RegExp(`name: '${plan}'`));
  for (const agent of ['Front desk agent', 'Follow-up agent', 'Social media agent', 'Invoice agent']) assert.ok(homeJs.includes(agent), agent);
  assert.match(homeJs, /SIGNUP_URL = '\/Aesthetic#signup'/);
  assert.match(homeJs, /sessionStorage\.setItem\('aidentify_intent'/);
  assert.doesNotMatch(homeJs, /https?:\/\//, 'sign-up stays on this site');
  const homeCss = read('home.css');
  assert.match(homeCss, /--bg: #140E0C/); // UI-9: Molten
  assert.doesNotMatch(homeCss, /backdrop-filter\s*:|filter:\s*blur/, 'no blur on phones');
  assert.match(main, /name="businessType" required/);
  assert.match(main, /<option value="" selected>Choose one<\/option>/);
  assert.doesNotMatch(main, /data-preselect/);
  assert.match(wl, /data-preselect="Digital marketing agency"/);
  assert.match(js, /sel\.value = pre && BUSINESS_TYPES\.includes\(pre\) \? pre : ''/);
  for (const page of [main, wl]) {
    assert.match(page, /id="join-form"/);
    assert.match(page, /name="consent"/);
    assert.match(page, /name="website"/);
    assert.match(page, /src="\/landing-v2\.js"/);
  }
  assert.match(js, /fetch\('\/api\/waitlist'/);
  assert.match(main, /class="tab" href="\/white-label"/);
  assert.doesNotMatch(main, /₹14,999/);
  assert.match(wl, /₹14,999/);
  assert.match(main, /\{\{SELF_INR\}\}/);
  assert.match(main, /\{\{HOSTED_INR\}\}/);
  assert.match(main, /\{\{SETUP_INR\}\}/);
  const priced = applyPriceTokens(main);
  assert.match(priced, new RegExp(SELF_HOSTED_INR.toLocaleString('en-IN')));
  assert.match(priced, new RegExp(HOSTED_INR.toLocaleString('en-IN')));
  assert.match(priced, new RegExp(SETUP_INR.toLocaleString('en-IN')));
  assert.doesNotMatch(priced, /₹5,999|₹8,000|₹15,000/);
  assert.doesNotMatch(main, /\bSMS\b/);
  assert.doesNotMatch(main, /\bsms\b/);
  assert.doesNotMatch(main, /MSG91/);
  assert.match(main, /Product preview/);
  assert.doesNotMatch(main, /testimonial|trusted by|★★|customers love/i);
  assert.match(read('waitlist.html'), /Join the waitlist/);
  assert.doesNotMatch(read('waitlist.html'), /landing-v2/);
});

test('landing build serves v2 at / and keeps v1 as waitlist.html', () => {
  const vercel = JSON.parse(read('vercel.json'));
  const rewrite = (src) => vercel.rewrites.find((r) => r.source === src);
  assert.equal(rewrite('/v1').destination, '/waitlist.html');
  assert.equal(rewrite('/v2').destination, '/landing-v2.html');
  assert.equal(rewrite('/white-label').destination, '/white-label.html');
  assert.equal(vercel.rewrites.some((r) => r.source === '/' || r.source === '/index.html'), false);
  const build = (env) => execFileSync(process.execPath, ['scripts/vercel-build.mjs'], { cwd: ROOT, env: { ...process.env, ...env } });
  const pub = (name) => fs.readFileSync(path.join(ROOT, 'public', name), 'utf8');
  try {
    build({ AIDENTIFY_SITE: '' });
    assert.equal(pub('index.html'), read('home.html'), 'product build serves the home page at /; Sign in opens /clinic');
    assert.deepEqual(fs.readFileSync(path.join(ROOT, 'public', 'logos', 'aidentify.png')), fs.readFileSync(path.join(ROOT, 'logos', 'aidentify.png')), 'Vercel output includes the AIdentify logo unchanged');
    assert.deepEqual(fs.readFileSync(path.join(ROOT, 'public', 'brand', 'aidentify-logo.svg')), fs.readFileSync(path.join(ROOT, 'brand', 'aidentify-logo.svg')), 'Vercel output includes the AIdentify mark unchanged');
    for (const f of ['index.html', 'clinic.html', 'app.html', 'landing-v2.html', 'waitlist.html', 'white-label.html']) {
      const html = pub(f);
      assert.match(html, /src="\/brand\/aidentify-logo\.svg"/, f);
      assert.match(html, /class="brand-ai">AI<\/span>/, f);
      assert.match(html, /class="brand-rest">dentify<\/span>/, f);
    }
    for (const f of ['home.css', 'home.js', 'assets/landing/chief.png', 'assets/landing/dashboard.png', 'assets/landing/dashboard-reference.png', 'assets/landing/crm.png', 'assets/landing/approvals.png']) assert.ok(fs.existsSync(path.join(ROOT, 'public', f)), f);
    assert.deepEqual(fs.readFileSync(path.join(ROOT, 'public', 'assets', 'landing', 'dashboard.png')), fs.readFileSync(path.join(ROOT, 'assets', 'landing', 'dashboard.png')), 'Vercel output includes the updated dashboard image');
    assert.deepEqual(fs.readFileSync(path.join(ROOT, 'public', 'assets', 'landing', 'crm.png')), fs.readFileSync(path.join(ROOT, 'assets', 'landing', 'crm.png')), 'Vercel output includes the updated CRM image');
    assert.deepEqual(fs.readFileSync(path.join(ROOT, 'public', 'assets', 'landing', 'approvals.png')), fs.readFileSync(path.join(ROOT, 'assets', 'landing', 'approvals.png')), 'Vercel output includes the updated approvals image');
    for (const [route] of SECTION_ROUTES) {
      assert.equal(fs.readFileSync(path.join(ROOT, 'public', route.slice(1), 'index.html'), 'utf8'), read('home.html'), `Vercel output serves the home content at ${route}`);
    }
    for (const f of ['onboarding-carousel-step-1.png', 'onboarding-carousel-step-2.png', 'onboarding-carousel-step-3.png', 'onboarding-carousel-step-4.png', 'onboarding-carousel-step-5.png', 'onboarding-carousel-step-6.png', 'onboarding-carousel-step-7.png', 'onboarding-user-ready.webp', 'onboarding-carousel-ready.png']) {
      assert.ok(fs.existsSync(path.join(ROOT, 'public', 'assets', 'landing', f)), f);
      assert.deepEqual(fs.readFileSync(path.join(ROOT, 'public', 'assets', 'landing', f)), fs.readFileSync(path.join(ROOT, 'assets', 'landing', f)), `Vercel output includes ${f}`);
    }
    assert.equal(pub('app.html'), read('index.html'), 'the workplace app moves to /app');
    build({ AIDENTIFY_SITE: 'landing' });
    assert.equal(pub('index.html'), applyPriceTokens(read('landing-v2.html')));
    assert.match(pub('index.html'), /class="brand-ai">AI<\/span>/);
    assert.match(pub('index.html'), /class="brand-rest">dentify<\/span>/);
    assert.notEqual(pub('index.html'), read('waitlist.html'));
    assert.equal(pub('landing-v2.html'), applyPriceTokens(read('landing-v2.html')));
    for (const f of ['white-label.html', 'landing-v2.css', 'landing-v2.js', 'waitlist.html']) {
      assert.equal(pub(f), read(f));
    }
  } finally {
    fs.rmSync(path.join(ROOT, 'public'), { recursive: true, force: true });
  }
});

test('server serves /v2 and /white-label and leaves / on the app', async (t) => {
  const s = await startServer();
  t.after(s.stop);
  const v2 = await fetch(s.base + '/v2');
  assert.equal(v2.status, 200);
  assert.match(v2.headers.get('content-type'), /text\/html/);
  const html = await v2.text();
  assert.match(html, /Hire an AI team/);
  assert.match(html, /₹4,999/);
  assert.match(html, /₹9,999/);
  assert.doesNotMatch(html, /\{\{SELF_INR\}\}/);
  assert.match(html, /White Label/);
  assert.doesNotMatch(html, /\bSMS\b/);
  assert.doesNotMatch(html, /\bsms\b/);
  const wl = await fetch(s.base + '/white-label');
  assert.equal(wl.status, 200);
  assert.match(await wl.text(), /Resell AaaS under your brand/);
  const css = await fetch(s.base + '/landing-v2.css');
  assert.equal(css.status, 200);
  assert.match(css.headers.get('content-type'), /text\/css/);
  const js = await fetch(s.base + '/landing-v2.js');
  assert.equal(js.status, 200);
  const home = await fetch(s.base + '/');
  const homeHtml = await home.text();
  assert.equal(home.status, 200);
  assert.doesNotMatch(homeHtml, /landing-v2\.(?:js|css)/, 'the product site serves home.html at /, not landing v2');
  const v1 = await fetch(s.base + '/v1');
  assert.equal(v1.status, 200);
  assert.match(await v1.text(), /Never miss a lead again/);
  const wait = await fetch(s.base + '/waitlist');
  assert.match(await wait.text(), /Join the waitlist/);
  const opts = await s.api('/api/waitlist/options');
  assert.deepEqual(opts.d.businessTypes, BUSINESS_TYPES);
  const joined = await s.api('/api/waitlist', {
    name: 'Asha Rao', email: 'asha@clinic.example', businessType: 'Clinic: skin / aesthetic / hair',
    city: 'Pune', whatsapp: '9876543211', consent: true, source: 'landing-v2',
  });
  assert.equal(joined.status, 200);
  assert.equal(joined.d.ok, true);
  const missing = await s.api('/api/waitlist', {
    name: 'Asha Rao', email: 'asha@clinic.example', businessType: '',
    city: 'Pune', whatsapp: '9876543211', consent: true,
  });
  assert.equal(missing.status, 400);
  assert.ok(missing.d.fields.businessType);
});

test('landing site serves v2 at / and v1 at /v1', async (t) => {
  const s = await startServer({ AIDENTIFY_SITE: 'landing' });
  t.after(s.stop);
  const home = await fetch(s.base + '/');
  assert.equal(home.status, 200);
  const homeHtml = await home.text();
  assert.match(homeHtml, /Hire an AI team/);
  assert.match(homeHtml, /href="\/white-label"/);
  const v2 = await fetch(s.base + '/v2');
  assert.match(await v2.text(), /Hire an AI team/);
  const v1 = await fetch(s.base + '/v1');
  const v1Html = await v1.text();
  assert.match(v1Html, /Never miss a lead again/);
  assert.doesNotMatch(v1Html, /landing-v2/);
  const wl = await fetch(s.base + '/white-label');
  assert.match(await wl.text(), /Resell AaaS under your brand/);
});
