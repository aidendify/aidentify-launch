// v2.19.1: neutral sign-in, the workspace picked from the idea, no sample-business button on the live site.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers.mjs';
import { demoLoginAllowed } from '../lib/clinic.js';
import { publicPacks } from '../lib/clinic-packs.js';

const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

test('the sample business sign-in is hidden on Vercel production, kept locally and on previews', () => {
  const keep = { ...process.env };
  try {
    for (const k of ['VERCEL', 'VERCEL_ENV', 'CLINIC_DEMO', 'HOSTED', 'NODE_ENV']) delete process.env[k];
    assert.equal(demoLoginAllowed(), true, 'local');
    Object.assign(process.env, { VERCEL: '1', VERCEL_ENV: 'production', CLINIC_DEMO: '1' });
    assert.equal(demoLoginAllowed(), false, 'live site, even with CLINIC_DEMO=1');
    process.env.VERCEL_ENV = 'preview';
    assert.equal(demoLoginAllowed(), true, 'preview with CLINIC_DEMO=1');
  } finally { for (const k of Object.keys(process.env)) delete process.env[k]; Object.assign(process.env, keep); }
});

test('sign-in at /start is neutral; the idea picks the workspace; no idea means Local business', () => {
  const html = read('clinic.html');
  assert.match(html, /const ON_ROOT = \/\^\\\/\(index\(\\\.html\)\?\|start\)\?\$\//, '/start keeps no industry');
  assert.match(html, /function toRoot\(\) \{ if \(location\.pathname !== '\/start'/);
  assert.doesNotMatch(html, /\/Aesthetic/);
  assert.doesNotMatch(html, /<code>\$\{esc\(p\.path\)\}<\/code>/, 'industry tiles show names, not raw paths');
  // Dec 15 clinic test: the landing form promises "one optional question", so no idea means one skippable question, not silence
  assert.match(html, /qsPrompt\(\) \? quickStartView\(\) : qsAuto \? autoQuickStart\(\) : quickStartView\(true\)/, 'no idea: one optional question');
  // the same rules the page uses
  const rules = html.match(/const QS_RULES = (\[[\s\S]*?\]\]);/)[1];
  const QS = Function('return ' + rules)();
  const infer = (t) => { for (const [id, re] of QS) if (re.test(t)) return id; return 'other'; };
  assert.equal(infer('A unisex salon in Pune, I want weekend bookings'), 'studio');
  assert.equal(infer('A digital marketing agency for D2C brands'), 'marketing');
  assert.equal(infer('A bakery near my home'), 'other');
  assert.equal(publicPacks().find((p) => p.id === 'other').title, 'Local business');
  assert.equal(publicPacks().find((p) => p.id === 'studio').path, '/Studio');
});

test('public copy says AIdentify, not AaaS, and uses no em-dashes in the app pages', () => {
  for (const f of ['clinic.html', 'index.html', 'settings.html', 'board.html', 'lib/public.js']) {
    assert.doesNotMatch(read(f), /\bAaaS\b/, f);
  }
  for (const f of ['clinic.html', 'index.html', 'settings.html']) assert.doesNotMatch(read(f), /—/, f);
});

test('the business name is read from ideas like "Glow Unisex Salon in Koramangala"', () => {
  const line = read('clinic.html').split('\n').find((l) => l.includes('if (!m) m = t.match('));
  const re = Function('return ' + line.slice(line.indexOf('t.match(') + 8, line.lastIndexOf(');')))();
  const name = (t) => (t.match(re) || [])[1];
  assert.equal(name('Glow Unisex Salon in Koramangala, Bengaluru.'), 'Glow Unisex Salon');
  assert.equal(name('Smile Bright Dental, a dental clinic'), 'Smile Bright Dental');
  assert.equal(name('Keystone Realty is a broker'), 'Keystone Realty');
  assert.equal(name('A salon in Pune'), undefined);
});
