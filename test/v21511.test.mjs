// v2.15.11: dark theme for the landing page (home.html) and the owner dashboard (clinic.html), same palette as the landing artifact.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, startServer } from './helpers.mjs';

const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

test('dashboard theme tokens are the dark landing palette', () => {
  const theme = read('clinic-theme.css');
  assert.match(theme, /color-scheme: dark/);
  assert.match(theme, /--bg: #09090B/);
  assert.match(theme, /--font: "Plus Jakarta Sans"/);
  assert.match(theme, /--solid: #FAFAFA/);
  const clinic = read('clinic.html');
  const css = clinic.slice(clinic.indexOf('<style>'), clinic.indexOf('</style>'));
  assert.match(css, /Composio-style design layer/);
  assert.match(css, /\.btn \{ background:var\(--solid\); color:var\(--solid-contrast\); \}/, 'primary buttons are white with near-black text');
  assert.match(css, /\.chat-fab \{[^}]*background:var\(--solid\)/, 'Chief button is the white pill');
  assert.match(css, /\.nav button\[aria-current="page"\] \{ background:rgba\(124,92,255,\.16\)/);
  const surfaces = css.replace('.pay-qr, .wa-qr { background:#fff; }', ''); // QR codes stay on white so phones can scan them
  for (const light of ['background:#fff;', 'background:#f6f8fb', 'background:#fafbfc', 'background:#eef2f6']) assert.ok(!surfaces.includes(light), 'no light surface left: ' + light);
});

test('Chief panel inside the dashboard follows the app theme (light after sign-in unless the owner chose dark)', () => {
    assert.match(read('index.html'), /const theme=\(\)=>ST\.get\('as_theme'\)\|\|'light';/);
});

test('landing sign-up hands the typed email to the create-account screen only', () => {
  const clinic = read('clinic.html');
  assert.match(clinic, /sessionStorage\.getItem\('aidentify_intent'\)/);
  assert.match(clinic, /authEmail = intent\.email\.slice\(0, 200\)/);
  const js = read('home.js');
  assert.doesNotMatch(js, /fetch\(|XMLHttpRequest|sendBeacon/, 'the landing never sends what was typed anywhere');
});

test('the server serves the new landing and its assets', async (t) => {
  const s = await startServer();
  t.after(s.stop);
  const home = await fetch(s.base + '/');
  assert.equal(home.status, 200);
  const html = await home.text();
  assert.match(html, /Hire an AI team\./);
  assert.match(html, /<link rel="stylesheet" href="\/home\.css">/);
  const css = await fetch(s.base + '/home.css');
  assert.match(css.headers.get('content-type'), /text\/css/);
  assert.match(await css.text(), /\.hero h1/);
  const theme = await fetch(s.base + '/clinic-theme.css');
  assert.match(await theme.text(), /--bg: #09090B/);
});
