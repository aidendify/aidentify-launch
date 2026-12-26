// The public site: home, pricing, sign-in (/start) and legal pages. The old AaaS pages (waitlist, white label,
// landing v2) are retired: their URLs redirect to sign-up, pricing or home (v2.19.1).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { startServer, ROOT } from './helpers.mjs';
import { BUSINESS_TYPES } from '../lib/waitlist.js';
import { applyPriceTokens, TIERS } from '../lib/pricing.js';

const read = (name) => fs.readFileSync(path.join(ROOT, name), 'utf8');
const SECTION_ROUTES = [['/why-aidentify', 'problem'], ['/benefits', 'benefits'], ['/how-it-works', 'how'], ['/who-its-for', 'who'], ['/features', 'features'], ['/faq', 'faq']];
const VENDORS = /\b(AaaS|Northstar|OpenAI|Anthropic|Claude|Gemini|Google AI|DeepSeek|OpenRouter|Perplexity|GPT)\b/;
const RETIRED = [['/waitlist', '/start#signup'], ['/waitlist.html', '/start#signup'], ['/early-access', '/start#signup'], ['/v1', '/start#signup'], ['/white-label', '/pricing#agency'], ['/white-label.html', '/pricing#agency'], ['/v2', '/'], ['/landing-v2.html', '/']];

test('home page: team-first, neutral sign-in at /start, favicon and link preview', () => {
  const home = read('home.html');
  const homeBrand = home.match(/<a class="brand"[^>]*>([\s\S]*?)<\/a>/)?.[1] || '';
  assert.match(homeBrand, /<img class="brand-lockup" src="\/aidentify-logo-horizontal-on-dark\.svg" alt="AIdentify"/); // brand kit Dec 15: one horizontal lockup
  assert.doesNotMatch(homeBrand, /aidentify-logo\.svg|brand-rest/);
  assert.match(home, /Describe your business\.<br><span class="grad">Get your AI team\.<\/span>/);
  assert.match(home, /href="\/theme\.css"/, 'the home page uses the one global theme');
  assert.match(home, /Describe your business and what you want help with/);
  assert.match(home, /<form class="prompt" id="idea" action="\/start"/);
  assert.match(home, /<textarea id="ideaText" name="prompt"/);
  assert.match(home, /Powered by IntelligenzIT/);
  assert.match(home, /href="\/start">Sign in/);
  assert.match(home, /href="\/start#signup">Start free/);
  assert.match(home, /href="\/landing\.css(?:\?v=\d+)?"/, 'the dark editorial home theme');
  assert.match(home, /id="calc" data-gst="\{\{GST_PCT\}\}" data-standard="\{\{STANDARD_AMOUNT\}\}"/, 'calculator prices come from lib/pricing.js');
  assert.doesNotMatch(home, /\/Aesthetic/, 'no link opens the skin clinic workspace');
  assert.doesNotMatch(home, /Get Started Free/);
  assert.doesNotMatch(home, /free forever|forever/i);
  assert.doesNotMatch(home, /₹[1-9]|\$\d/, 'no price is typed into the home page');
  assert.doesNotMatch(applyPriceTokens(home), /\{\{[A-Z_]+\}\}/);
  assert.match(applyPriceTokens(home), /data-standard="1499" data-premium="3999" data-agency="9999"/);
  assert.match(applyPriceTokens(home), /150 AI credits<\/span><span>14-day free trial<\/span><span>No card needed/);
  assert.doesNotMatch(home, /—|–/);
  assert.doesNotMatch(home, VENDORS);
  assert.doesNotMatch(home, /href="\/white-label"|href="\/waitlist"|href="\/v1"/);
  const primaryNav = home.match(/<nav class="nav"[^>]*>([\s\S]*?)<\/nav>/)?.[1] || '';
  assert.match(primaryNav, /href="#how"/);
  assert.match(primaryNav, /href="\/pricing"/);
  assert.match(read('home.js'), /sessionStorage\.setItem\('launch_prompt'/, 'the idea goes to the Website builder after sign-up');
  assert.match(read('home.js'), /'\/start#signup'/);
  assert.match(read('home.js'), /SpeechRecognition/);
  assert.match(read('home.css'), /grid-template-columns:\s*repeat\(3,/);
  for (const page of [home, read('pricing.html')]) {
    assert.match(page, /<meta property="og:image" content="https:\/\/aidentify\.vercel\.app\/og-image\.png">/);
    assert.match(page, /<meta name="twitter:image" content="https:\/\/aidentify\.vercel\.app\/og-image\.png">/);
    assert.match(page, /<link rel="manifest" href="\/site\.webmanifest">/);
    assert.equal((page.match(/rel="icon"/g) || []).length, 4, 'one icon set');
    assert.equal((page.match(/property="og:image"/g) || []).length, 1, 'one og:image');
    assert.match(page, /<meta property="og:image:width" content="1200">/);
    assert.match(page, /<meta name="twitter:card" content="summary_large_image">/);
    assert.match(page, /<link rel="icon" href="\/favicon\.ico"/);
    assert.match(page, /<link rel="apple-touch-icon" href="\/apple-touch-icon\.png"/);
  }
  for (const f of ['favicon.ico', 'favicon.svg', 'favicon-16x16.png', 'favicon-32x32.png', 'favicon-48x48.png', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'site.webmanifest', 'og-image.png', 'aidentify-logo-horizontal-on-dark.svg', 'aidentify-logo-horizontal-on-light.svg', 'aidentify-mark.svg']) assert.ok(fs.existsSync(path.join(ROOT, 'site-root', f)), f);
  assert.ok(fs.existsSync(path.join(ROOT, 'brand', 'og-image.png')));
});

test('pricing: one price source, no developer note, no "free forever", FAQ matches', () => {
  const html = read('pricing.html'), js = read('pricing.js');
  assert.doesNotMatch(js, /edit the PRICING block/i);
  assert.doesNotMatch(html + js, /free forever|forever/i);
  assert.doesNotMatch(html + js, /—/);
  // Free (BYOK) names OpenRouter because the customer brings their own OpenRouter key; other vendors stay banned.
  assert.doesNotMatch(html + js, /\b(AaaS|Northstar|OpenAI|Anthropic|Claude|Gemini|Google AI|DeepSeek|Perplexity|GPT)\b/);
  assert.doesNotMatch(html, /href="\/white-label"|href="\/waitlist"|\/Aesthetic/);
  assert.match(js, /cta: 'Start free'/);
  assert.match(js, /'\/start#signup'/);
  for (const [i, tok] of [[1, 'STANDARD'], [2, 'PREMIUM'], [3, 'AGENCY']]) {
    assert.match(js, new RegExp(`Number\\('\\{\\{${tok}_AMOUNT\\}\\}'\\)`), tok + ' price comes from lib/pricing.js');
    assert.doesNotMatch(js, new RegExp(`name: '${TIERS[i].name}', price: \\d`), tok + ' price is not typed twice');
  }
  const priced = applyPriceTokens(js);
  assert.doesNotMatch(priced, /\{\{[A-Z_]+\}\}/);
  assert.match(priced, /Number\('9999'\)/);
  assert.match(priced, /new account gets 150 AI credits for 14 days/i);
  assert.match(applyPriceTokens(html), /Start with a free 14-day trial, no card needed/);
  assert.match(applyPriceTokens(html), /150<\/b> credits once/);
  assert.match(priced, /"credits":500,"price":499\},\{"credits":1100,"price":999\},\{"credits":2400,"price":1999/);
  assert.doesNotMatch(applyPriceTokens(html), /every month/);
});

test('privacy and legal pages name no model vendors; sample names are neutral', () => {
  for (const f of ['privacy.html', 'terms.html', 'data-deletion.html', 'checkout.html']) {
    assert.doesNotMatch(read(f), VENDORS, f);
    assert.doesNotMatch(read(f), /—/, f);
  }
  assert.match(read('privacy.html'), /AI providers we use/);
  for (const f of ['website.js', 'lib/sites/templates.js']) assert.doesNotMatch(read(f), /Northstar/i, f);
});

test('build: retired pages are gone, prices and favicon are in the output', () => {
  const vercel = JSON.parse(read('vercel.json'));
  for (const [src, to] of RETIRED) {
    assert.equal(vercel.redirects.find((r) => r.source === src)?.destination, to, src);
    assert.equal(vercel.rewrites.some((r) => r.source === src), false, src);
  }
  assert.equal(vercel.rewrites.find((r) => r.source === '/start')?.destination, '/clinic.html');
  for (const [src, to] of [['/login', '/start'], ['/signin', '/start'], ['/signup', '/start#signup'], ['/register', '/start#signup']]) assert.equal(vercel.redirects.find((r) => r.source === src)?.destination, to, src);
  for (const f of ['waitlist.html', 'white-label.html', 'landing-v2.html', 'landing-v2.js', 'landing-v2.css']) assert.equal(fs.existsSync(path.join(ROOT, f)), false, f);
  const pub = (name) => fs.readFileSync(path.join(ROOT, 'public', name), 'utf8');
  try {
    execFileSync(process.execPath, ['scripts/vercel-build.mjs'], { cwd: ROOT, env: process.env });
    assert.equal(pub('index.html'), applyPriceTokens(read('home.html')), 'the home page is served at /');
    assert.equal(pub('app.html'), read('index.html'), 'the workplace app moves to /app');
    for (const f of ['waitlist.html', 'white-label.html', 'landing-v2.html']) assert.equal(fs.existsSync(path.join(ROOT, 'public', f)), false, f);
    for (const f of ['favicon.ico', 'favicon.svg', 'favicon-32x32.png', 'apple-touch-icon.png', 'site.webmanifest', 'og-image.png', 'aidentify-logo-horizontal-on-dark.svg', 'brand/og-image.png', 'brand/aidentify-mark-small.svg']) assert.ok(fs.existsSync(path.join(ROOT, 'public', f)), f);
    assert.equal(pub('pricing.js'), applyPriceTokens(read('pricing.js')));
    assert.equal(pub('pricing.html'), applyPriceTokens(read('pricing.html')));
    assert.deepEqual(fs.readFileSync(path.join(ROOT, 'public', 'brand', 'aidentify-logo.svg')), fs.readFileSync(path.join(ROOT, 'brand', 'aidentify-logo.svg')));
    assert.match(pub('index.html'), /<img class="brand-lockup" src="\/aidentify-logo-horizontal-on-dark\.svg" alt="AIdentify"/, 'home header uses the horizontal logo');
    for (const f of ['clinic.html', 'app.html']) {
      const html = pub(f);
      assert.match(html, /src="\/brand\/aidentify-mark-small\.svg"/, f);
      assert.match(html, /class="brand-ai">AI<\/span>/, f);
    }
    for (const f of ['home.css', 'home.js', 'landing.css', 'assets/landing/chief.png', 'assets/landing/dashboard.png', 'assets/landing/crm.png', 'assets/landing/approvals.png']) assert.ok(fs.existsSync(path.join(ROOT, 'public', f)), f);
    for (const [route] of SECTION_ROUTES) assert.equal(fs.readFileSync(path.join(ROOT, 'public', route.slice(1), 'index.html'), 'utf8'), applyPriceTokens(read('home.html')), route);
  } finally {
    fs.rmSync(path.join(ROOT, 'public'), { recursive: true, force: true });
  }
});

test('server: retired pages redirect, /start is the sign-in, favicon and priced pricing page load', async (t) => {
  const s = await startServer();
  t.after(s.stop);
  for (const [src, to] of RETIRED) {
    const r = await fetch(s.base + src, { redirect: 'manual' });
    assert.equal(r.status, 302, src);
    assert.equal(r.headers.get('location'), to, src);
  }
  for (const [src, to] of [['/login', '/start'], ['/signup', '/start#signup']]) assert.equal((await fetch(s.base + src, { redirect: 'manual' })).headers.get('location'), to);
  const start = await fetch(s.base + '/start');
  assert.equal(start.status, 200);
  assert.match(await start.text(), /const ON_ROOT = \/\^\\\/\(index\(\\\.html\)\?\|start\)\?\$\//);
  for (const f of ['/favicon.ico', '/apple-touch-icon.png', '/og-image.png', '/favicon-32x32.png', '/brand/og-image.png', '/favicon.svg']) {
    const r = await fetch(s.base + f);
    assert.equal(r.status, 200, f);
    assert.match(r.headers.get('content-type'), /image\//, f);
  }
  const pricing = await (await fetch(s.base + '/pricing')).text();
  assert.match(pricing, /Agency ₹9,999 a month/);
  assert.doesNotMatch(pricing, /\{\{[A-Z_]+\}\}/);
  const pjs = await (await fetch(s.base + '/pricing.js')).text();
  assert.match(pjs, /Number\('9999'\)/);
  const home = await (await fetch(s.base + '/')).text();
  assert.match(home, /Get your AI team/);
  // the waitlist API stays for admins and old forms
  const opts = await s.api('/api/waitlist/options');
  assert.deepEqual(opts.d.businessTypes, BUSINESS_TYPES);
});
