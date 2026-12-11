// PLAN-1.2: the pricing cards on the landing page (home.js) are the four plans on the pricing card, and they cannot drift
// from the plans the app enforces (lib/pricing.js SAAS_PLANS).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers.mjs';
import { SAAS_PLANS } from '../lib/pricing.js';

const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const js = read('home.js'), html = read('home.html'), css = read('home.css');
const LANDING = (() => {
  const m = js.match(/const PLANS = (\[[\s\S]*?\n  \]);/);
  assert.ok(m, 'home.js has a const PLANS = [ ... ] list');
  return Function('return ' + m[1])();
})();
const inr = (n) => '₹' + Number(n).toLocaleString('en-IN');

test('the landing shows exactly the four plans, in order, with the same words as lib/pricing.js', () => {
  assert.equal(LANDING.length, SAAS_PLANS.length);
  SAAS_PLANS.forEach((p, i) => {
    const c = LANDING[i];
    assert.equal(c.id, p.id); assert.equal(c.name, p.name); assert.equal(c.tagline, p.tagline);
    assert.equal(c.price, inr(p.priceInr), p.id + ' price');
    assert.equal(c.gst, p.priceInr ? `${inr(p.gstInr)} with 18% GST` : p.note, p.id + ' GST line');
    assert.equal(c.credits, p.creditsLine, p.id + ' credits');
    assert.deepEqual(c.features, p.features, p.id + ' features');
    assert.equal(c.cta, p.cta); assert.equal(!!c.popular, !!p.popular, p.id + ' popular');
  });
  assert.deepEqual(LANDING.map((c) => c.price), ['₹0', '₹499', '₹1,499', '₹4,999']);
  assert.deepEqual(LANDING.map((c) => c.gst), ['No card needed', '₹589 with 18% GST', '₹1,769 with 18% GST', '₹5,899 with 18% GST']);
  assert.deepEqual(LANDING.map((c) => c.credits), ['150 free AI credits to start', '500 AI credits / month', '2,500 AI credits / month', '5,000 AI credits / month · 5 workspaces']);
  assert.equal(LANDING.filter((c) => c.popular).map((c) => c.id).join(), 'standard');
});

test('the card layout follows the design: name, tagline, price, GST line, credits, button, then the feature list', () => {
  assert.match(js, /<h3><\/h3><p class="tagline"><\/p><div class="price"><\/div><p class="gst"><\/p><p class="cred"><\/p><a class="go"[^>]*><\/a><ul><\/ul>/);
  assert.match(css, /\.plan \.tagline\s*\{/); assert.match(css, /\.plan \.gst\s*\{/);
  assert.doesNotMatch(css, /backdrop-filter\s*:|filter:\s*blur/, 'no blur on phones');
});

test('the note under the cards matches what the app really does, and the old token claim is gone', () => {
  const note = html.match(/<p class="note">([\s\S]*?)<\/p>/)[1];
  assert.match(note, /do not include 18% GST/); assert.match(note, /one-time trial/); assert.match(note, /reset on the 1st/); assert.match(note, /extra credits/);
  assert.doesNotMatch(html + js, /Opus 5\.5 tokens|1,000 Opus|Models: Haiku|Enterprise|₹9,999|Basic/, 'nothing left of the old plans');
});
