// LAND-1.1: the landing prompt box shows live example prompts (typewriter), and industry example chips sit under it.
// Static checks on the shipped files; the behaviour in a real browser is described in docs/FIX-REPORT.md.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers.mjs';

const read = (name) => fs.readFileSync(path.join(ROOT, name), 'utf8');
const js = read('home.js');
const html = read('home.html');
const css = read('home.css');

// Evaluate only the EXAMPLES literal, so the test sees the real data and not a copy.
const EXAMPLES = (() => {
  const m = js.match(/const EXAMPLES = (\[[\s\S]*?\n  \]);/);
  assert.ok(m, 'home.js has a const EXAMPLES = [ ... ] list');
  return Function('return ' + m[1])();
})();

test('there are at least eight example prompts, short enough for two lines on a phone', () => {
  assert.ok(EXAMPLES.length >= 8, 'at least 8 examples, got ' + EXAMPLES.length);
  const seen = new Set();
  for (const e of EXAMPLES) {
    assert.equal(typeof e.text, 'string');
    assert.ok(e.text.length >= 30 && e.text.length <= 80, `length ${e.text.length}: ${e.text}`);
    assert.doesNotMatch(e.text, /https?:|www\.|@|\d{5,}/, 'no links, emails or phone-like numbers in an example');
    assert.ok(!seen.has(e.text), 'no duplicate example: ' + e.text);
    seen.add(e.text);
  }
});

test('the five example chips are the ones in the design, and each fills the box with its own example', () => {
  const chips = EXAMPLES.filter((e) => e.chip).map((e) => e.chip);
  assert.deepEqual(chips, [
    'Clinic: bookings + follow-ups',
    'Salon: appointments + offers',
    'Coach: calls + LinkedIn',
    'Broker: leads + site visits',
    'Agency: leads + social',
  ]);
  assert.match(js, /EXAMPLES\.filter\(\(e\) => e\.chip\)/, 'chips are built from EXAMPLES');
  assert.doesNotMatch(js, /for \(const a of AGENTS\) \{\s*const b = document\.createElement\('button'\); b\.type = 'button'; b\.className = 'chip'/,
    'the four agent buttons are no longer chips');
});

test('the agent list still exists for the "/" menu and the command button', () => {
  for (const agent of ['Front desk agent', 'Follow-up agent', 'Social media agent', 'Invoice agent']) assert.ok(js.includes(agent), agent);
  assert.match(js, /palette\.appendChild\(c\)/);
});

test('the live hint is decorative, the real placeholder stays for screen readers and no-JS', () => {
  assert.match(html, /<div class="ghost" id="ghost" aria-hidden="true">\s*<span id="ghost-text"><\/span>\s*<i class="caret"><\/i>\s*<\/div>/);
  assert.match(html, /<textarea id="prompt"[^>]*placeholder="Describe your business and what your AI team should do…"/);
  assert.match(css, /\.card\.has-ghost textarea::placeholder\s*\{\s*color:\s*transparent/);
  assert.match(css, /\.card\.typed \.ghost\s*\{\s*display:\s*none/);
});

test('the typewriter pauses when hidden or off screen, hides while typing, and respects reduced motion', () => {
  assert.match(js, /visibilitychange/);
  assert.match(js, /IntersectionObserver/);
  assert.match(js, /classList\.toggle\('typed'/, 'the hint hides when the box has text');
  assert.match(js, /reduce\b[\s\S]{0,400}4500|4500[\s\S]{0,400}reduce\b/, 'reduced motion swaps the line every 4.5 s without typing');
  assert.match(css, /\.caret\s*\{[^}]*animation:\s*blink/);
  assert.doesNotMatch(css, /backdrop-filter\s*:|filter:\s*blur/, 'no blur on phones');
});

test('the landing still sends nothing anywhere', () => {
  assert.doesNotMatch(js, /fetch\(|XMLHttpRequest|sendBeacon/);
  assert.doesNotMatch(js, /https?:\/\//);
});
