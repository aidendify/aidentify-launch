// v2.19.4: describe-it never copies a clinic address onto a different business; hours setting is the
// single source (parsed from Address when needed); catalogue prices reach the chat without republish;
// weekly summary uses the same bookings count as the dashboard tile; Settings keeps prices visible.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, startServer } from './helpers.mjs';
import { parseHours, splitPlaceHours, requestedSlot, fromWeek } from '../lib/hours.js';
import { ownerForPrompt, applyDescriptionWins, placeConflict } from '../lib/sites/claims.js';
import { guessFacts, pickNiche, templateSite } from '../lib/sites/templates.js';
import { finishClaims } from '../lib/sites/ai.js';
import '../lib/onboarding-rules.js';

const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const PW = 'Tr1ckyHorse#Blue94';
const PROMPT = 'Sunrise Yoga Studio in Jubilee Hills, 6am-8pm daily';
const clinicOwner = { role: 'aesthetic', business: 'Glow Skin Clinic', city: 'Hyderabad', address: 'Banjara Hills, Hyderabad. Open 10am-8pm Mon-Sat', phone: '9848012345', hours: 'Mon–Sat 10 am – 8 pm', services: ['Facial'], email: 'clinic@example.com' };

test('hours in an Address line are split from the place, and Sunday / 7pm are checked against them', () => {
  const sp = splitPlaceHours('Banjara Hills, Hyderabad. Open 10am-8pm Mon-Sat');
  assert.equal(sp.address, 'Banjara Hills, Hyderabad');
  assert.deepEqual(sp.hours, { start: '10:00', end: '20:00', days: [1, 2, 3, 4, 5, 6] });
  const h = fromWeek(sp.hours);
  assert.equal(requestedSlot('What time do you open on Sunday?', h).dayOpen, false);
  assert.equal(requestedSlot('Are you open at 7pm?', h).timeOpen, true);
  assert.equal(requestedSlot('Are you open at 9pm?', h).timeOpen, false);
  assert.equal(requestedSlot('Saturday 11am', h).timeOpen, true);
});

test('describe it: the exact yoga prompt never inherits the clinic Address line', () => {
  assert.equal(placeConflict('Banjara Hills, Hyderabad. Open 10am-8pm Mon-Sat', 'Jubilee Hills'), true);
  const g = guessFacts(PROMPT);
  assert.equal(g.name, 'Sunrise Yoga Studio');
  assert.equal(g.city, 'Jubilee Hills');
  const r = ownerForPrompt(PROMPT, clinicOwner, g, (t) => pickNiche(t));
  assert.equal(r.match, false);
  assert.equal(r.owner.address, 'Jubilee Hills');
  assert.match(r.owner.hours, /6 am – 8 pm/);
  // even if an earlier fill left the profile address on the contact line, the post-process strips it
  const model = finishClaims(templateSite(pickNiche(PROMPT), { name: 'Sunrise Yoga Studio', city: 'Jubilee Hills' }), { ...clinicOwner, hours: 'Mon–Sat 10 am – 8 pm' });
  applyDescriptionWins(model, { prompt: PROMPT, owner: clinicOwner, match: true, guess: g });
  const ct = model.pages[0].sections.find((x) => x.type === 'contact').props;
  assert.doesNotMatch(JSON.stringify(ct), /Banjara|Hyderabad|10 ?am/i, JSON.stringify(ct));
  assert.match(ct.address, /Jubilee Hills/);
  assert.match(ct.hours, /6 am – 8 pm/);
});

test('client: Settings shows a per-day hours editor; services keep their prices; booking form has no hidden default', () => {
  const h = read('clinic.html');
  assert.match(h, /hoursEditorHtml/);
  assert.match(h, /Business hours/);
  assert.match(h, /servicesWithPrices/);
  assert.match(h, /No hours saved yet|from your Address|Settings › Business hours/);
  assert.match(h, /Bookings this week/);
});

test('server: yoga prompt on a clinic account, hours from Address, live catalogue prices, Sunday/7pm, summary count, visible prices', async () => {
  const s = await startServer({ RATE_LIMIT: 'off', AI_PROVIDER: 'mock', AI_MOCK: 'on', SAMPLE_DATA: 'off' });
  try {
    const tok = (await s.api('/api/auth/signup', { email: 'v2194@example.com', name: 'Owner', password: PW })).d.token;
    await s.api('/api/clinic/role', { role: 'aesthetic' }, tok);
    const pr = await s.api('/api/clinic/profile', { biz: 'Glow Skin Clinic', city: 'Hyderabad', address: 'Banjara Hills, Hyderabad. Open 10am-8pm Mon-Sat' }, tok);
    assert.equal(pr.status, 200, JSON.stringify(pr.d));
    // hours come from the Address — booking grid and chat use 10–8, never a hidden 9–7
    assert.equal(pr.d.hours.start, '10:00'); assert.equal(pr.d.hours.end, '20:00'); assert.equal(pr.d.hours.source, 'address');
    assert.ok(pr.d.hours.week && pr.d.hours.week[6] && !pr.d.hours.week[0]);

    const gen = await s.api('/api/sites', { prompt: PROMPT }, tok);
    assert.equal(gen.status, 200, JSON.stringify(gen.d));
    assert.equal(gen.d.site.profileMatch, false);
    const ct = gen.d.site.pages[0].sections.find((x) => x.type === 'contact').props;
    assert.doesNotMatch(JSON.stringify(ct), /Banjara|Hyderabad|10 ?am/i, JSON.stringify(ct));
    assert.match(ct.address, /Jubilee Hills/);
    assert.match(String(ct.hours), /6 am – 8 pm/);

    const t = (await s.api('/api/frontdesk/widget', {}, tok)).d.widget.token;
    const say = async (text, visitor = 'visitor12345') => (await fetch(s.base + '/c/' + t + '/message', { method: 'POST', body: JSON.stringify({ text, visitor }) })).json();
    const sun = await say('What time do you open on Sunday?');
    assert.match(sun.reply, /closed on sunday/i, sun.reply);
    assert.doesNotMatch(sun.reply, /9 ?am|7 ?pm/i, sun.reply);
    const seven = await say('Are you open at 7pm?');
    assert.match(seven.reply, /yes|open/i, seven.reply);
    assert.doesNotMatch(seven.reply, /not open|closed/i, seven.reply);

    // catalogue prices reach the chat without publishing a site
    const sv = await s.api('/api/clinic/profile', { services: 'Laser hair removal ₹3,000, Facial ₹1,500' }, tok);
    assert.equal(sv.status, 200);
    assert.match(sv.d.profile.services, /Laser hair removal - ₹3,000/);
    assert.match(sv.d.profile.services, /Facial - ₹1,500/);
    const price = await say('How much is laser hair removal?');
    assert.match(price.reply, /3,?000/, price.reply);

    // two bookings this week → summary and stats agree
    const day = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
    await s.api('/api/clinic/appointments', { newName: 'Asha', newPhone: '9000011111', service: 'Facial', fee: 1500, at: day + 'T11:00:00+05:30' }, tok);
    await s.api('/api/clinic/appointments', { newName: 'Ravi', newPhone: '9000022222', service: 'Facial', fee: 1500, at: day + 'T12:00:00+05:30' }, tok);
    const c = (await s.api('/api/clinic', undefined, tok)).d;
    assert.equal(c.stats.bookingsWeek, 2);
    assert.match(c.summary.text, /2 consults this week/, c.summary.text); // the industry's own word (QA 8 Dec 2026, item 18)
    assert.equal(c.summary.bookingsWeek, 2);
  } finally { await s.stop(); }
});


test("admin: search by site slug, confirm with the email, then the published site is 404; customers cannot", async () => {
  const ADMIN_PW = "Admin-Pass-2194!";
  const s = await startServer({ RATE_LIMIT: "off", AI_PROVIDER: "mock", AI_MOCK: "on", SAMPLE_DATA: "off", ADMIN_EMAIL: "boss@example.com", ADMIN_PASSWORD: ADMIN_PW });
  try {
    const admin = (await s.api("/api/auth/login", { email: "boss@example.com", password: ADMIN_PW })).d.token;
    assert.ok(admin);
    const tok = (await s.api("/api/auth/signup", { email: "orphan-s2194@example.com", name: "Orphan", password: PW })).d.token;
    await s.api("/api/clinic/role", { role: "aesthetic" }, tok);
    await s.api("/api/clinic/profile", { biz: "Glow Skin Clinic", city: "Hyderabad" }, tok);
    const gen = await s.api("/api/sites", { prompt: "Glow Skin Clinic, a skin clinic in Hyderabad" }, tok);
    assert.equal(gen.status, 200, JSON.stringify(gen.d));
    const sid = gen.d.site.id;
    const pub = await s.api("/api/sites/" + sid + "/publish", {}, tok);
    const slug = pub.d.site.slug;
    assert.ok(slug);
    assert.equal((await fetch(s.base + "/s/" + slug)).status, 200);

    assert.equal((await s.api("/api/admin/accounts?q=" + slug, undefined, tok)).status, 403);
    const found = await s.api("/api/admin/accounts?q=/s/" + slug, undefined, admin);
    assert.equal(found.status, 200, JSON.stringify(found.d));
    assert.equal(found.d.accounts[0].email, "orphan-s2194@example.com");
    assert.ok(found.d.accounts[0].sites.some((x) => x.slug === slug));

    const no = await s.api("/api/admin/accounts/delete", { email: "orphan-s2194@example.com", confirm: "wrong" }, admin);
    assert.equal(no.status, 400);
    assert.equal((await fetch(s.base + "/s/" + slug)).status, 200, "wrong confirm must not delete");

    const yes = await s.api("/api/admin/accounts/delete", { email: "orphan-s2194@example.com", confirm: "orphan-s2194@example.com" }, admin);
    assert.equal(yes.status, 200, JSON.stringify(yes.d));
    assert.equal((await fetch(s.base + "/s/" + slug)).status, 404);
    assert.equal((await s.api("/api/auth/lookup", { email: "orphan-s2194@example.com" })).d.exists, false);
  } finally { await s.stop(); }
});
