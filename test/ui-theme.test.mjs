// UI restyle (Composio-style): font, type scale, theme default (login dark, signed-in app light, saved choice wins), nav unchanged.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers.mjs';

const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

test('theme tokens: Plus Jakarta Sans with Inter fallback, one small type scale, no Geist', () => {
  const css = read('clinic-theme.css');
  assert.match(css, /family=Plus\+Jakarta\+Sans/);
  assert.match(css, /--font: "Plus Jakarta Sans", Inter/);
  for (const t of ['--fs-xs', '--fs-sm', '--fs-base: 13.5px', '--fs-h1: 20px', '--radius: 10px', '--r-ctl: 8px', '--ctl-h: 32px', '--field-h: 34px']) assert.ok(css.includes(t), 'token ' + t);
  assert.doesNotMatch(css, /Geist/);
  assert.doesNotMatch(read('clinic.html'), /Geist/);
});

test('owner app: login and app open in cream (light), a saved choice always wins (UI-8)', () => {
  const html = read('clinic.html');
  // before first paint
  assert.match(html, /localStorage\.getItem\('as_theme'\);document\.documentElement\.dataset\.theme=\(t==='light'\|\|t==='dark'\)\?t:'light'\}/);
  // on every render (covers sign-in, sign-out and the cross-tab storage event)
  assert.match(html, /function applyTheme\(\) \{[\s\S]{0,300}\(t === 'light' \|\| t === 'dark'\) \? t : 'light';/);
  assert.match(html, /function render\(\) \{\s*applyTheme\(\);/);
  // the toggle still stores the explicit choice
  assert.match(html, /localStorage\.setItem\('as_theme', next\)/);
});

test('sign-in form keeps its hooks; nav keeps the same 9 items, each with an icon', () => {
  const html = read('clinic.html');
  assert.match(html, /<form class="panel stack" data-act="auth">/);
  assert.match(html, /href="\/api\/auth\/google\/start\?next=clinic"/);
  const nav = html.match(/const NAV = \[(.*?)\];/)[1];
  const ids = [...nav.matchAll(/\['(\w+)',/g)].map((m) => m[1]);
  assert.deepEqual(ids, ['dash', 'front', 'crm', 'outreach', 'social', 'billing', 'approvals', 'skills', 'settings']);
  const icons = html.match(/const NAV_ICON = \{([\s\S]*?)\n\};/)[1];
  for (const id of ids) assert.ok(new RegExp('\\n  ' + id + ': \'').test('\n' + icons), 'icon for ' + id);
});

test('the design layer keeps the mobile rules it would otherwise override', () => {
  const html = read('clinic.html');
  const layer = html.slice(html.indexOf('Composio-style design layer'), html.indexOf('</style>'));
  assert.match(layer, /@media \(max-width:800px\) \{[\s\S]*\.side \{ width:auto;/);
  assert.match(layer, /@media \(max-width:800px\) \{[\s\S]*font-size:16px;/, 'inputs stay 16px on phones so iOS does not zoom');
});

test('/app (Workplace, Chief, Bot Mode): same font and theme rule as the owner app', () => {
  const html = read('index.html');
  assert.doesNotMatch(html, /Geist/);
  assert.match(html, /--sans:'Plus Jakarta Sans','Inter'/);
  assert.doesNotMatch(html, /<html[^>]*data-theme="dark"/, 'no hard-coded dark default');
  // no saved choice means light (this page is only reached signed in); a saved choice wins
  assert.match(html, /const t=localStorage\.getItem\('as_theme'\);document\.documentElement\.dataset\.theme=\(t==='light'\|\|t==='dark'\)\?t:'light'/);
  assert.match(html, /const theme=\(\)=>ST\.get\('as_theme'\)\|\|'light';/);
  assert.match(html, /UI-5: Composio-style restyle/);
});

// UI-6.1: Tavily-style cream (yellow-tinted surfaces, warm charcoal text and buttons, warm borders). Light mode only.
const CREAM = { page: '#FBF8EF', card: '#FFFCF6', side: '#F8F4E9', field: '#FFFDF8', chip: '#F3EFE4', ink: '#2E2C2A', muted: '#5C5955', faint: '#6E6A63', line: '#E8E4DA', solid: '#33312F' };
const tok = (block, name) => (block.match(new RegExp('(?:^|[;{\\s])' + name + ':\\s*(#[0-9a-fA-F]{3,6})')) || [])[1];
const checkTokens = (where, block, want) => { for (const [name, v] of Object.entries(want)) assert.equal((tok(block, name) || '').toUpperCase(), v, where + ' ' + name); };

test('UI-6 / UI-6.1: owner app light theme is Tavily-style cream, not white or cool grey', () => {
  const light = read('clinic-theme.css').match(/:root\[data-theme="light"\] \{([\s\S]*?)\}/)[1];
  checkTokens('clinic-theme.css', light, { '--bg': CREAM.page, '--card': CREAM.card, '--side': CREAM.side, '--field': CREAM.field, '--ink': CREAM.ink, '--muted': CREAM.muted, '--faint': CREAM.faint, '--line': CREAM.line, '--line-strong': '#D9D4C7', '--solid': CREAM.solid, '--solid-h': '#4A4846', '--solid-contrast': CREAM.card });
  assert.match(light, /--shadow: 0 1px 2px rgba\(11, 9, 7, \.05\)/, 'warm shadow');
  assert.doesNotMatch(light, /#FFFFFF|#FAFAFA|#09090B|rgba\(9, 9, 11/i, 'no pure white, cool zinc or cool shadow left in light mode');
  // dark mode keeps its tokens
  const dark = read('clinic-theme.css').match(/:root \{([\s\S]*?)\}/)[1];
  checkTokens('dark', dark, { '--bg': '#09090B', '--card': '#101013', '--ink': '#FAFAFA' });
});

test('UI-6 / UI-6.1: Chief / Bot Mode (/app) and Groups board use the same cream', () => {
  const app = read('index.html');
  const appLight = app.match(/:root\[data-theme="light"\]\{([\s\S]*?)\}/)[1];
  checkTokens('index.html', appLight, { '--bg': CREAM.card, '--page': CREAM.page, '--ink': CREAM.ink, '--mute': CREAM.muted, '--mute2': CREAM.faint, '--line': CREAM.line, '--bd': '#E2DDD1', '--accent': CREAM.solid, '--dark': CREAM.solid, '--soft': CREAM.chip, '--pv': CREAM.chip, '--v': CREAM.chip, '--b': CREAM.chip, '--i': CREAM.chip, '--t': CREAM.chip, '--gr': CREAM.chip });
  assert.doesNotMatch(appLight, /#fff;|#ffffff|#fafafa|#f4f4f5|#0a0a0a/i, 'no white, zinc chips or pure black left in /app light mode');
  assert.doesNotMatch(app, /src="\/board\.html"[^>]*background:#fff/, 'Groups frame is not painted white');
  const board = read('board.html').match(/:root \{([^}]*)\}/)[1];
  checkTokens('board.html', board, { '--bg': CREAM.page, '--card': CREAM.card, '--ink': CREAM.ink, '--mute': CREAM.muted, '--line': CREAM.line });
});

test('UI-9: the home page is Molten (ember dark), colour only', () => {
  const css = read('home.css');
  const root = css.match(/:root \{([\s\S]*?)\}/)[1];
  assert.match(root, /color-scheme: dark;/);
  for (const [k, v] of Object.entries({ '--bg': '#140E0C', '--bg-2': '#22140F', '--fg': '#F7EBDD', '--muted': '#C9B3A0', '--faint': '#9C8574', '--line': 'rgba(247,235,221,.09)', '--grid': 'rgba(247,235,221,.055)', '--ember': '#F07818', '--amber': '#F59A3C', '--rust': '#A83018' })) {
    assert.ok(root.includes(k + ': ' + v + ';'), 'home.css ' + k + ' should be ' + v);
  }
  // no cool, violet, indigo or fuchsia left; no pure white
  assert.doesNotMatch(css, /#07070A|#12110F|#1C1A17|#9B87FF|#7C5CFF|#4F46E5|#C026D3|#0F0C1B|#161127|rgba\((155|124), ?(135|92|105), ?255|rgba\(79, ?70, ?229|rgba\(192, ?38, ?211|rgba\(255, ?255, ?255|#fff\b|--violet|--indigo|--fuchsia/i);
  assert.match(css, /\.btn-dark \{[^}]*background: var\(--ember\); color: #140E0C !important;/, 'the main call to action is ember');
  assert.match(read('home.html'), /<meta name="theme-color" content="#140E0C">/);
});

test('UI-9: the login is Ember sand, scoped to the signed-out page; the app tokens are untouched', () => {
  const html = read('clinic.html');
  const m = html.match(/:root\[data-theme="light"\] \.landing \{([^}]*)\}/);
  assert.ok(m, 'a light-mode token block scoped to the login (.landing)');
  for (const [k, v] of Object.entries({ '--bg': '#F6E7D3', '--card': '#FDF6EC', '--field': '#FDF6EC', '--line': '#EAD9C3', '--line-strong': '#DCC5A9', '--faint': '#66625B', '--primary': '#A83018', '--blue': '#A83018', '--glow': 'rgba(240, 120, 24, .22)' })) {
    assert.ok(m[1].includes(k + ': ' + v + ';'), 'login ' + k + ' should be ' + v);
  }
  // the app's cream stays exactly as it is (checked token by token in the UI-6.1 test above)
  const light = read('clinic-theme.css').match(/:root\[data-theme="light"\] \{([\s\S]*?)\}/)[1];
  assert.ok(light.includes('--bg: #FBF8EF;') && light.includes('--card: #FFFCF6;'));
});

test('UI-10: the /app sign-in is Ember sand too, scoped to the overlay; the /app cream is untouched', () => {
  const html = read('index.html');
  const m = html.match(/:root\[data-theme="light"\] \.auth\{([^}]*)\}/);
  assert.ok(m, 'a light-mode token block scoped to the /app sign-in (.auth)');
  for (const [k, v] of Object.entries({ '--page': '#F6E7D3', '--bg': '#FDF6EC', '--bd': '#EAD9C3', '--line': '#EAD9C3', '--link': '#A83018', '--logo-blue': '#5B4BE8' })) {
    assert.ok(m[1].includes(k + ':' + v), '/app sign-in ' + k + ' should be ' + v);
  }
  assert.match(html, /:root\[data-theme="light"\] \.auth \.ms-card\{background:var\(--bg\)/, 'the sign-in card is filled, like the owner sign-in card');
  const light = html.match(/:root\[data-theme="light"\]\{([^}]*)\}/)[1];
  assert.ok(light.includes('--page:#FBF8EF') && light.includes('--bg:#FFFCF6'), 'the app behind the sign-in keeps its cream');
});

test('UI-11: admin /setup is Ember sand and /settings opens in the cream theme', () => {
  const setup = read('setup.html');
  const root = setup.match(/:root\{([^}]*)\}/)[1];
  for (const [k, v] of Object.entries({ '--bg': '#F6E7D3', '--card': '#FDF6EC', '--ink': '#2E2C2A', '--line': '#EAD9C3', '--acc': '#33312F' })) assert.ok(root.includes(k + ':' + v), 'setup ' + k + ' should be ' + v);
  assert.doesNotMatch(setup, /#0a0a0a|#6d5efc|prefers-color-scheme/i, 'no dark default, violet button or OS-driven theme left');

  const settings = read('settings.html');
  const head = settings.slice(0, settings.indexOf('<style>'));
  assert.match(head, /dataset\.theme=\(t==='light'\|\|t==='dark'\)\?t:'light'/, 'pre-paint in <head>: light unless dark was chosen');
  const light = settings.match(/:root\[data-theme=light\]\{([^}]*)\}/)[1];
  for (const [k, v] of Object.entries({ '--bg': '#FBF8EF', '--card': '#FFFCF6', '--soft': '#F3EFE4', '--ink': '#2E2C2A', '--mute': '#5C5955', '--line': '#E8E4DA', '--acc': '#33312F' })) assert.ok(light.includes(k + ':' + v), 'settings ' + k + ' should be ' + v);
  assert.doesNotMatch(settings, /prefers-color-scheme/, 'the OS setting no longer turns settings dark');
});
