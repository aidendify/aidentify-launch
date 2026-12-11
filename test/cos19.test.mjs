// COS-19: weekly summary consistency, one plural helper, one lead source, WhatsApp wording that matches the real state.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import '../lib/chief-guard.js';
const G = globalThis.ChiefGuard;

test('plural helper: counts read right for 0, 1 and many, including irregular words', () => {
  assert.equal(G.countOf(1, 'enquiry'), '1 enquiry'); assert.equal(G.countOf(2, 'enquiry'), '2 enquiries'); assert.equal(G.countOf(0, 'enquiry'), '0 enquiries');
  assert.equal(G.countOf(1, 'unpaid invoice'), '1 unpaid invoice'); assert.equal(G.countOf(3, 'unpaid invoice'), '3 unpaid invoices');
  assert.equal(G.countOf(1, 'open enquiry'), '1 open enquiry'); assert.equal(G.countOf(5, 'open enquiry'), '5 open enquiries');
  assert.equal(G.countOf(2, 'site visit'), '2 site visits'); assert.equal(G.countOf(2, 'class'), '2 classes'); assert.equal(G.countOf(2, 'person'), '2 people');
  assert.equal(G.countOf(2, 'day'), '2 days'); assert.equal(G.countOf(1200, 'lead'), '1,200 leads'); assert.equal(G.countOf(2, 'child', 'kids'), '2 kids');
});

test('no hard-coded plural after a count in the owner-facing summaries', () => {
  const src = fs.readFileSync(new URL('../lib/clinic.js', import.meta.url), 'utf8') + fs.readFileSync(new URL('../clinic.html', import.meta.url), 'utf8');
  const bad = src.match(/\$\{[^}]{1,60}\}\)?\}? (open |unpaid )?(enquiries|invoices|drafts|review requests)\b/g) || [];
  assert.deepEqual(bad, []);
  assert.deepEqual(src.match(/(length|\)) \+ ' (unpaid |open )?(invoices|enquiries|drafts|leads)'/g) || [], []);
});

test('weekly summary: a rewrite with other numbers is dropped, so the box never contradicts itself', async () => {
  const { startServer } = await import('./helpers.mjs');
  const s = await startServer({ RATE_LIMIT: 'off', AI_PROVIDER: 'mock', AI_MOCK: 'on', SAMPLE_DATA: 'off' });
  try {
    const tok = (await s.api('/api/auth/signup', { email: 'cos19@example.com', name: 'Owner', password: 'Passw0rd!long' })).d.token;
    await s.api('/api/clinic/profile', { biz: 'Sun Realty', role: 'realestate' }, tok);
    await s.api('/api/clinic/role', { role: 'realestate' }, tok);
    await s.api('/api/clinic/enquiries', { name: 'Ravi Kumar', phone: '9876543210', channel: 'Referral', message: '3BHK in Kokapet' }, tok);
    const sum = (await s.api('/api/clinic', undefined, tok)).d.summary.text;
    const paras = sum.split(/\n\n+/);
    const nums = (t) => (t.match(/\d[\d,]*/g) || []).filter((x) => !/^20\d\d$/.test(x));
    if (paras.length > 1) for (const p of paras.slice(1)) for (const n of nums(p)) assert.ok(nums(paras[0]).includes(n), 'rewrite number ' + n + ' is in the live counts: ' + sum);
    assert.doesNotMatch(sum, /\b1 enquiries\b|\b1 (site visits|posts|review requests)\b/);
  } finally { await s.stop(); }
});

test('lead source and WhatsApp wording are consistent', () => {
  const src = fs.readFileSync(new URL('../lib/clinic.js', import.meta.url), 'utf8');
  assert.match(src, /source: \(enq && enq\.channel\) \|\| \(lead && lead\.source\) \|\| 'Enquiry'/);
  assert.match(src, /waqrAvailable: !!waqrRuntime\(\)\.available/);
  const h = fs.readFileSync(new URL('../clinic.html', import.meta.url), 'utf8');
  assert.match(h, /state\.waqrAvailable === false\) return `<p class="small wa-hint">WhatsApp connection is coming soon/);
});
