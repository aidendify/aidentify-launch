// SITE-1.0 (pure parts): content checks, the page template, the contact link and the Vercel request.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanContent, resolveContact, renderSite, hashHtml, projectName, deployToVercel, THEMES } from '../lib/sites.js';

const GOOD = {
  headline: 'Gentle dental care for the whole family',
  tagline: 'Check-ups, cleaning and braces in Madhapur',
  about: 'We are a neighbourhood clinic.\n\nBooking is easy and the team explains every step.',
  services: [{ name: 'Check-up', text: 'A full oral exam.' }, { name: 'Braces' }],
  highlights: [{ title: 'Friendly team', text: 'We explain each step.' }],
  faq: [{ q: 'Do I need to book?', a: 'Yes, message us and we will confirm a slot.' }],
  cta: 'Book a visit',
  theme: 'fresh',
};
const FACTS = { biz: 'Smile Dental', city: 'Hyderabad', address: 'Plot 12, Madhapur', phone: '919876543210', email: 'hello@smile.example' };

test('cleanContent accepts good content and fills defaults', () => {
  const r = cleanContent(GOOD);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.content.theme, 'fresh');
  assert.equal(r.content.services.length, 2);
  assert.equal(cleanContent({ ...GOOD, theme: 'nope' }).content.theme, 'warm');
  assert.equal(cleanContent({ ...GOOD, cta: '' }).content.cta, 'Contact us');
});

test('cleanContent rejects placeholders, links, phone numbers, emails and missing parts', () => {
  for (const [patch, re] of [
    [{ headline: 'Welcome to [Business name]' }, /placeholder/i],
    [{ about: 'Call us on 9876543210 any time' }, /phone|number|contact/i],
    [{ about: 'See https://example.com for more' }, /link|contact/i],
    [{ tagline: 'Mail me at someone@example.com' }, /email|contact/i],
    [{ services: [] }, /service/i],
    [{ headline: '' }, /headline/i],
    [{ faq: [{ q: 'Do you have [answer]?', a: 'Yes.' }] }, /placeholder/i],
  ]) {
    const r = cleanContent({ ...GOOD, ...patch });
    assert.equal(r.ok, false, JSON.stringify(patch));
    assert.match(r.error, re, JSON.stringify(patch));
  }
});

test('resolveContact: only a number or email the owner really gave', () => {
  const wa = resolveContact({ channel: 'whatsapp', facts: FACTS, said: '' });
  assert.equal(wa.ok, true, JSON.stringify(wa));
  assert.match(wa.href, /^https:\/\/wa\.me\/919876543210\?text=/);
  // a number the model made up is refused
  assert.equal(resolveContact({ channel: 'whatsapp', value: '9123456780', facts: FACTS, said: '' }).ok, false);
  // a different number is fine when the owner typed it in the chat
  const typed = resolveContact({ channel: 'whatsapp', value: '+91 91234 56780', facts: FACTS, said: 'use 91234 56780 instead' });
  assert.equal(typed.ok, true, JSON.stringify(typed));
  assert.match(typed.href, /wa\.me\/919123456780/);
  assert.equal(resolveContact({ channel: 'whatsapp', value: '12345', facts: FACTS, said: '12345' }).ok, false, 'not a mobile number');
  assert.equal(resolveContact({ channel: 'whatsapp', facts: { ...FACTS, phone: '' }, said: '' }).ok, false, 'no number saved');

  const em = resolveContact({ channel: 'email', facts: FACTS, said: '' });
  assert.equal(em.ok, true);
  assert.match(em.href, /^mailto:hello@smile\.example\?subject=/);
  assert.equal(resolveContact({ channel: 'email', value: 'made@up.example', facts: FACTS, said: '' }).ok, false);
  assert.equal(resolveContact({ channel: 'email', value: 'mine@own.example', facts: FACTS, said: 'my email is mine@own.example' }).ok, true);
  assert.equal(resolveContact({ channel: 'fax', facts: FACTS, said: '' }).ok, false);
});

test('renderSite: escapes everything, has no scripts or outside links, locks down with a CSP, has the contact section', () => {
  const evil = '<script>alert(1)</script><img src=x onerror=alert(2)>';
  const c = cleanContent({ ...GOOD, headline: 'Hello ' + evil, about: evil, services: [{ name: evil, text: evil }], highlights: [{ title: evil, text: evil }], faq: [{ q: evil, a: evil }], cta: evil.slice(0, 20) }).content;
  const contact = resolveContact({ channel: 'whatsapp', facts: { ...FACTS, biz: evil }, said: '' });
  const html = renderSite({ content: c, contact, facts: { ...FACTS, biz: evil, address: evil } });
  assert.match(html, /^<!doctype html>/i);
  assert.doesNotMatch(html, /<script/i, 'no script tags at all');
  assert.doesNotMatch(html, /<img[^>]+onerror/i);
  assert.doesNotMatch(html, /<iframe|<object|<embed|<form|<link|@import/i);
  assert.match(html, /Content-Security-Policy[^>]+default-src 'none'/);
  assert.doesNotMatch(html, /script-src/);
  const urls = [...html.matchAll(/(?:href|src|action)="([^"]*)"/g)].map((m) => m[1]);
  for (const u of urls) assert.match(u, /^(#|https:\/\/wa\.me\/|mailto:)/, 'only in-page, WhatsApp or mail links: ' + u);
  assert.match(html, /id="contact"/);
  assert.match(html, /href="https:\/\/wa\.me\/919876543210\?text=/);
  assert.match(html, /name="viewport"/);
  assert.match(html, /&lt;script&gt;/, 'the text is shown, escaped');
});

test('renderSite: a normal page has every section, the email variant, and a stable hash', () => {
  const c = cleanContent(GOOD).content;
  const html = renderSite({ content: c, contact: resolveContact({ channel: 'email', facts: FACTS, said: '' }), facts: FACTS });
  for (const s of ['Gentle dental care for the whole family', 'Smile Dental', 'Check-up', 'Braces', 'Friendly team', 'Do I need to book?', 'Plot 12, Madhapur', 'hello@smile.example']) assert.ok(html.includes(s), s);
  assert.match(html, /href="mailto:hello@smile\.example\?subject=/);
  assert.equal(hashHtml(html), hashHtml(html));
  assert.notEqual(hashHtml(html), hashHtml(html + ' '));
  assert.ok(html.length < 40_000, 'page stays small: ' + html.length);
  for (const t of Object.keys(THEMES)) assert.ok(renderSite({ content: { ...c, theme: t }, contact: resolveContact({ channel: 'email', facts: FACTS, said: '' }), facts: FACTS }).includes('<style>'));
});

test('projectName: stable per account, valid for Vercel', () => {
  const a = projectName('Smile Dental & Co.!', 'owner@example.com');
  assert.equal(a, projectName('Smile Dental & Co.!', 'owner@example.com'));
  assert.notEqual(a, projectName('Smile Dental & Co.!', 'other@example.com'));
  assert.match(a, /^[a-z0-9][a-z0-9._-]{0,98}[a-z0-9]$/);
  assert.doesNotMatch(a, /---/);
  assert.match(projectName('!!!', 'x@y.z'), /^site-[a-z0-9-]+$/);
});

test('deployToVercel: sends the page as index.html with the token, waits for READY, returns the alias URL', async () => {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method || 'GET', headers: init.headers, body: init.body ? JSON.parse(init.body) : null });
    const post = (init.method || 'GET') === 'POST';
    const polled = calls.filter((c) => c.method === 'GET').length;
    const body = post ? { id: 'dpl_1', url: 'site-abc-123.vercel.app', readyState: 'QUEUED' } : { id: 'dpl_1', url: 'site-abc-123.vercel.app', readyState: polled >= 2 ? 'READY' : 'BUILDING', alias: polled >= 2 ? ['site-abc.vercel.app'] : [] };
    return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) };
  };
  const out = await deployToVercel({ token: 'tok_secret', teamId: 'team_1', name: 'site-abc', html: '<!doctype html><title>x</title>', base: 'https://vercel.test', fetchImpl, pollMs: 1, maxMs: 2000 });
  assert.equal(out.ready, true);
  assert.equal(out.url, 'https://site-abc.vercel.app');
  const post = calls[0];
  assert.equal(post.method, 'POST');
  assert.match(post.url, /^https:\/\/vercel\.test\/v13\/deployments\?.*teamId=team_1/);
  assert.equal(post.headers.authorization, 'Bearer tok_secret');
  assert.equal(post.body.name, 'site-abc');
  assert.equal(post.body.target, 'production');
  assert.deepEqual(post.body.files, [{ file: 'index.html', data: '<!doctype html><title>x</title>' }]);
  assert.ok(calls.length >= 3, 'polled until ready');
});

test('deployToVercel: failures never leak the token, and a slow build returns the link as not ready yet', async () => {
  const refuse = async () => ({ ok: false, status: 403, json: async () => ({ error: { message: 'Not authorized: tok_secret' } }), text: async () => 'Not authorized' });
  await assert.rejects(deployToVercel({ token: 'tok_secret', name: 'x', html: 'h', base: 'https://vercel.test', fetchImpl: refuse, pollMs: 1, maxMs: 50 }), (e) => { assert.doesNotMatch(e.message, /tok_secret/); assert.match(e.message, /VERCEL_TOKEN|rejected|refused/i); return true; });
  const slow = async (url, init = {}) => ({ ok: true, status: 200, json: async () => ({ id: 'd', url: 'x-1.vercel.app', readyState: 'BUILDING' }), text: async () => '' });
  const out = await deployToVercel({ token: 't', name: 'x', html: 'h', base: 'https://vercel.test', fetchImpl: slow, pollMs: 1, maxMs: 30 });
  assert.equal(out.ready, false);
  assert.equal(out.url, 'https://x-1.vercel.app');
});

test('chat page: the preview is a fully sandboxed iframe, the page is never saved with the chat, and "Always allow" is hidden for sites', async () => {
  const fs = await import('node:fs'); const path = await import('node:path'); const { ROOT } = await import('./helpers.mjs');
  const src = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const card = src.match(/function wpSiteCard\(a\)\{[\s\S]*?\n\}/)[0];
  assert.match(card, /<iframe class="wp-sitepv" sandbox="" /, 'empty sandbox: no scripts, no forms, no same-origin');
  assert.doesNotMatch(card, /allow-/, 'no sandbox permissions are granted');
  assert.match(card, /srcdoc="\$\{esc\(pv\)\}"/, 'the HTML is escaped into srcdoc');
  assert.match(src, /const wpPreviews=\{\};/);
  // the saved chat message keeps only the label, never the page HTML
  const mapped = src.match(/m\.appr=\(r\.approvals\|\|\[\]\)\.map\(a=>\(\{[^\n]*/)[0];
  assert.doesNotMatch(mapped, /preview/, 'preview HTML is not copied into the saved message');
  assert.match(src, /a\.kind==='site_deploy'\?'':`<button type="button" class="btn gh sm wp-always"/);
});

test('cleanContent: prices and ranges are fine, phone numbers are not', () => {
  for (const ok of ['Braces from 25000 - 45000', 'Braces from ₹25000-45000', 'Check-up ₹500', 'Pin code 500081', 'Open since 1998, 2 branches', '₹1,00,000 packages']) {
    const r = cleanContent({ ...GOOD, tagline: ok });
    assert.equal(r.ok, true, ok + ' -> ' + r.error);
  }
  for (const bad of ['Call 98765 43210 today', 'Call +91 98765 43210', 'Landline 040-2345-6789', 'WhatsApp 9876543210']) {
    assert.equal(cleanContent({ ...GOOD, tagline: bad }).ok, false, bad);
  }
});

test('renderSite: the hero keeps the side padding of .wrap (a shorthand padding on .hero used to push the headline to the screen edge)', () => {
  const c = cleanContent(GOOD).content;
  const html = renderSite({ content: c, contact: resolveContact({ channel: 'email', facts: FACTS, said: '' }), facts: FACTS });
  assert.doesNotMatch(html, /\.hero\{padding:/, 'use padding-top and padding-bottom only, so .wrap keeps its left and right padding');
  assert.match(html, /\.hero\{padding-top:72px;padding-bottom:56px\}/);
  assert.match(html, /@media\(max-width:560px\)\{\.hero\{padding-top:48px;padding-bottom:36px\}/);
});

// ---- SITE-1.1: template v2 (more themes, "How it works", "Find us") ----
const EMAIL = resolveContact({ channel: 'email', facts: FACTS, said: '' });

test('SITE-1.1: six themes, each with a complete palette, and cleanContent accepts them all', () => {
  assert.deepEqual(Object.keys(THEMES).sort(), ['bold', 'forest', 'fresh', 'ocean', 'rose', 'warm']);
  for (const [k, t] of Object.entries(THEMES)) {
    for (const f of ['bg', 'ink', 'mute', 'brand', 'on', 'soft', 'line']) assert.match(t[f], /^#[0-9a-f]{6}$/i, `${k}.${f}`);
    assert.equal(cleanContent({ ...GOOD, theme: k }).content.theme, k);
    assert.ok(renderSite({ content: cleanContent({ ...GOOD, theme: k }).content, contact: EMAIL, facts: FACTS }).includes(THEMES[k].brand), k);
  }
});

test('SITE-1.1: steps are optional, capped at 3, and held to the same rules as other words', () => {
  assert.deepEqual(cleanContent(GOOD).content.steps, []);
  const ok = cleanContent({ ...GOOD, steps: [{ title: 'Message us', text: 'Tell us what you need.' }, 'Pick a time', { title: 'Visit' }, { title: 'fourth is dropped' }] });
  assert.equal(ok.ok, true, JSON.stringify(ok));
  assert.equal(ok.content.steps.length, 3);
  for (const [steps, re] of [
    [[{ title: 'Call 98765 43210' }], /phone|number|contact/i],
    [[{ title: 'Step [one]' }], /placeholder/i],
    [[{ title: 'Visit', text: 'See https://example.com' }], /link|contact/i],
    [[{ title: '' }], /steps\[0\]\.title/],
  ]) { const r = cleanContent({ ...GOOD, steps }); assert.equal(r.ok, false, JSON.stringify(steps)); assert.match(r.error, re); }
});

test('SITE-1.1: "How it works" and "Find us" appear only when there is something true to show', () => {
  const full = renderSite({ content: cleanContent({ ...GOOD, steps: [{ title: 'Message us', text: 'Tell us what you need.' }, { title: 'Visit' }] }).content, contact: EMAIL, facts: FACTS });
  assert.match(full, /<h2>How it works<\/h2>/);
  assert.match(full, /class="step"><b>Message us<\/b><span>Tell us what you need\.<\/span>/);
  assert.match(full, /<h2>Find us<\/h2><p class="place">Plot 12, Madhapur, Hyderabad<\/p>/);
  assert.match(full, /class="eyebrow">Hyderabad</);
  const bare = renderSite({ content: cleanContent(GOOD).content, contact: EMAIL, facts: { biz: 'Smile Dental' } });
  assert.doesNotMatch(bare, /How it works|Find us|eyebrow">/);
  assert.match(bare, /id="contact"/);
});

test('SITE-1.1: the new fields are escaped like everything else', () => {
  const evil = '<script>alert(1)</script>';
  const c = cleanContent({ ...GOOD, steps: [{ title: evil, text: evil }] }).content;
  const html = renderSite({ content: c, contact: EMAIL, facts: { ...FACTS, address: evil, city: evil } });
  assert.doesNotMatch(html, /<script/i);
  assert.match(html, /&lt;script&gt;/);
  assert.ok(html.length < 40_000);
});
