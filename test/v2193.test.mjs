// v2.19.3: one source of truth for hours, chat leads get their name and phone, services with prices reach the
// Catalogue, "describe it" does not borrow another business's contact line, no "Hi Website,", honest banner.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, startServer } from './helpers.mjs';
import { parseHours, fmtHours, requestedSlot, ownerSetRow } from '../lib/hours.js';
import { contactFrom } from '../lib/sitechat.js';
import { ownerForPrompt } from '../lib/sites/claims.js';
import { guessFacts, pickNiche } from '../lib/sites/templates.js';
import '../lib/onboarding-rules.js';

const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const PW = 'Tr1ckyHorse#Blue93';

test('hours: parsed from the words an owner writes, formatted back, requested slots checked', () => {
  assert.deepEqual(parseHours('Mon–Sat 10am–8pm'), { start: '10:00', end: '20:00', days: [1, 2, 3, 4, 5, 6] });
  assert.deepEqual(parseHours('Open 10 am to 8 pm Monday to Saturday'), { start: '10:00', end: '20:00', days: [1, 2, 3, 4, 5, 6] });
  assert.equal(parseHours('call us anytime'), null);
  assert.equal(fmtHours({ start: '10:00', end: '20:00', days: [1, 2, 3, 4, 5, 6] }), 'Mon–Sat 10 am – 8 pm');
  const h = parseHours('Mon-Sat 10am-8pm');
  const sat = requestedSlot('Can I book Saturday 11am?', h); assert.equal(sat.day, 'saturday'); assert.equal(sat.dayOpen, true); assert.equal(sat.time, '11:00'); assert.equal(sat.timeOpen, true);
  assert.equal(requestedSlot('Sunday 11am please', h).dayOpen, false);
  assert.equal(requestedSlot('Saturday 9am', h).timeOpen, false);
  assert.equal(ownerSetRow({ start: '09:00', end: '19:00', days: [1, 2, 3, 4, 5, 6] }), false, 'the old default is not the owner’s choice');
  assert.equal(ownerSetRow({ start: '10:00', end: '20:00', days: [1, 2, 3, 4, 5, 6] }), true);
});

test('chat: name and phone are read from "I’m Priya, 9000054321" and the Indian formats', () => {
  assert.deepEqual(contactFrom('I’m Priya, 9000054321'), { name: 'Priya', phone: '9000054321' });
  assert.deepEqual(contactFrom("I'm Priya, 9000054321"), { name: 'Priya', phone: '9000054321' });
  assert.equal(contactFrom('call me on +91 90000 54321').phone.replace(/\D/g, '').slice(-10), '9000054321');
  assert.equal(contactFrom('my number is 09000054321').phone.replace(/\D/g, '').slice(-10), '9000054321');
  assert.equal(contactFrom('Can I book Saturday 11am?').name, '');
});

test('describe it: the description wins over a profile that is a different business or place', () => {
  const owner = { role: 'aesthetic', business: 'Glow Skin Clinic', city: 'Hyderabad', address: 'Banjara Hills, Hyderabad', phone: '9848012345', hours: 'Mon–Sat 10 am – 8 pm', services: ['Facial'], servicePrices: [], prices: '' };
  const pick = (t) => ownerForPrompt(t, owner, guessFacts(t), (x) => pickNiche(x, ''));
  const yoga = pick('a yoga studio in Jubilee Hills');
  assert.equal(yoga.match, false); assert.equal(yoga.owner.phone, ''); assert.equal(yoga.owner.address, 'Jubilee Hills'); assert.equal(yoga.owner.hours, '');
  assert.equal(pick('Open 7am-9pm daily. A yoga studio in Jubilee Hills').owner.hours, 'Every day 7 am – 9 pm');
  assert.equal(pick('Glow Skin Clinic, a skin clinic in Banjara Hills, Hyderabad').match, true);
  assert.equal(pick('a skin clinic in Hyderabad').match, true);
  assert.equal(pick('Glow Skin Clinic in Banjara Hills, Hyderabad offering facials').match, true, 'a locality inside the profile city');
  assert.equal(pick('A yoga studio in Banjara Hills, Hyderabad').match, false, 'same place, other kind of business');
  assert.equal(pick('a dental clinic in Pune').match, false, 'another city');
});

test('client: no "Hi Website," or "book a booking", the booking form asks for a missing phone inline, one list for banner and booking', () => {
  const h = read('clinic.html');
  assert.match(h, /const realFirst =/); assert.match(h, /bookPhrase\(W\.meet\)/);
  assert.doesNotMatch(h, /'Would you like to book a ' \+ W\.meet/);
  assert.match(h, /data-needp/); assert.match(h, /name="fixPhone"/);
  assert.match(h, /const haveItems = /);
});

test('server: Saturday 11am, Priya, services and prices, booking the chat lead, draft, the business name', async () => {
  const s = await startServer({ RATE_LIMIT: 'off', AI_PROVIDER: 'mock', AI_MOCK: 'on', SAMPLE_DATA: 'off' });
  try {
    const tok = (await s.api('/api/auth/signup', { email: 'v2193@example.com', name: 'Owner', password: PW })).d.token;
    await s.api('/api/clinic/role', { role: 'aesthetic' }, tok);
    const pr = await s.api('/api/clinic/profile', { biz: 'Glow Skin Clinic', city: 'Hyderabad', address: 'Banjara Hills, Hyderabad', services: 'Facial ₹1,500, Chemical peel - 2000, Botox consult' }, tok);
    assert.equal(pr.status, 200, JSON.stringify(pr.d));
    assert.deepEqual(pr.d.flow.catalogue.map((x) => [x.title, x.price]).sort(), [['Chemical peel', 2000], ['Facial', 1500]], 'priced services are in the Catalogue');
    assert.match(pr.d.profile.services, /Facial - ₹1,500/); assert.match(pr.d.profile.services, /Chemical peel - ₹2,000/); assert.match(pr.d.profile.services, /Botox consult/);
    // hours: the owner's Front Desk hours are the one source; the chat and the slots follow
    const av = await s.api('/api/frontdesk/availability', { start: '10:00', end: '20:00', days: [1, 2, 3, 4, 5, 6] }, tok);
    assert.equal(av.status, 200);
    const t = (await s.api('/api/frontdesk/widget', {}, tok)).d.widget.token;
    const say = async (text, visitor = 'visitor12345') => (await fetch(s.base + '/c/' + t + '/message', { method: 'POST', body: JSON.stringify({ text, visitor }) })).json();
    const a1 = await say('Can I book Saturday 11am?');
    assert.doesNotMatch(a1.reply, /9 ?am|9:00 am|7 ?pm/i, 'never the default hours: ' + a1.reply);
    assert.match(a1.reply, /name and phone|name/i);
    const a2 = await say('I’m Priya, 9000054321');
    assert.doesNotMatch(a2.reply, /(share|give|send|tell).{0,25}(name|phone)/i, 'does not ask again: ' + a2.reply);
    const c = (await s.api('/api/clinic', undefined, tok)).d;
    assert.deepEqual(c.patients.map((p) => [p.name, p.phone]), [['Priya', '919000054321']]);
    const lead = c.flow.leads[0];
    assert.equal(lead.name, 'Priya'); assert.equal(String(lead.phone).slice(-10), '9000054321');
    assert.equal(c.hours.set, true); assert.equal(c.hours.start, '10:00');
    const a3 = await say('Do you have a price for a facial?');
    assert.match(a3.reply, /₹1,500/);
    // booking that lead succeeds
    const day = new Date(Date.now() + 2 * 864e5).toISOString().slice(0, 10);
    const bk = await s.api('/api/clinic/appointments', { enquiryId: c.enquiries[0].id, service: 'Facial', fee: 1500, at: day + 'T11:00:00+05:30' }, tok);
    assert.equal(bk.status, 200, JSON.stringify(bk.d));
    // an anonymous visitor has no phone: booking says so with a code the screen answers inline, then works with the number
    await say('Do you do peels?', 'visitor77777');
    const c2 = (await s.api('/api/clinic', undefined, tok)).d;
    const anon = c2.enquiries.find((e) => e.name === 'Website visitor');
    const no = await s.api('/api/clinic/appointments', { enquiryId: anon.id, service: 'Peel', fee: 0, at: day + 'T12:00:00+05:30' }, tok);
    assert.equal(no.status, 400); assert.equal(no.d.error, 'phone_needed');
    const yes = await s.api('/api/clinic/appointments', { enquiryId: anon.id, newPhone: '9000011111', service: 'Peel', fee: 0, at: day + 'T12:00:00+05:30' }, tok);
    assert.equal(yes.status, 200);
    // the summary names the business
    const sm = await s.api('/api/clinic/summary/weekly', {}, tok);
    const c3 = (await s.api('/api/clinic', undefined, tok)).d;
    assert.ok(c3.summary && !/My Business/.test(c3.summary.text || ''), 'summary text: ' + (c3.summary && c3.summary.text));
    void sm;
  } finally { await s.stop(); }
});

test('server: describe-it on a clinic account for a yoga studio does not use the clinic contact line', async () => {
  const s = await startServer({ RATE_LIMIT: 'off', AI_PROVIDER: 'mock', AI_MOCK: 'on', SAMPLE_DATA: 'off' });
  try {
    const tok = (await s.api('/api/auth/signup', { email: 'v2193b@example.com', name: 'Owner', password: PW })).d.token;
    await s.api('/api/clinic/role', { role: 'aesthetic' }, tok);
    await s.api('/api/clinic/profile', { biz: 'Glow Skin Clinic', city: 'Hyderabad', address: 'Banjara Hills, Hyderabad' }, tok);
    await s.api('/api/frontdesk/availability', { start: '10:00', end: '20:00', days: [1, 2, 3, 4, 5, 6] }, tok);
    const gen = await s.api('/api/sites', { prompt: 'a yoga studio in Jubilee Hills' }, tok);
    assert.equal(gen.status, 200, JSON.stringify(gen.d));
    const site = gen.d.site; assert.equal(site.profileMatch, false);
    const ct = site.pages[0].sections.find((x) => x.type === 'contact').props;
    assert.doesNotMatch(JSON.stringify(ct), /Banjara|10 ?am|8 ?pm/i, JSON.stringify(ct));
    assert.match(ct.address, /Jubilee Hills/);
    const own = await s.api('/api/sites', { prompt: 'Glow Skin Clinic, a skin clinic in Banjara Hills, Hyderabad' }, tok);
    assert.equal(own.d.site.profileMatch, true);
  } finally { await s.stop(); }
});

test('server: a chat from before this version (no person on file, name and phone typed) is repaired once', async () => {
  const now = Date.now();
  const conv = [{ id: 'cv1', channel: 'webchat', peer: 'legacyvisitor1', name: 'Website visitor', messages: [
    { id: 'm1', dir: 'in', body: 'Can I book Saturday 11am?', at: now - 9e5, status: 'received' },
    { id: 'm2', dir: 'out', body: 'Please share your name and phone.', at: now - 8e5, status: 'sent' },
    { id: 'm3', dir: 'in', body: 'I’m Priya, 9000054321', at: now - 7e5, status: 'received' }] }];
  const s = await startServer({ RATE_LIMIT: 'off', AI_PROVIDER: 'mock', AI_MOCK: 'on', SAMPLE_DATA: 'off' }, { seed: { 'as_conv:v2193c@example.com': conv } });
  try {
    const tok = (await s.api('/api/auth/signup', { email: 'v2193c@example.com', name: 'Owner', password: PW })).d.token;
    await s.api('/api/clinic/role', { role: 'aesthetic' }, tok);
    const c = (await s.api('/api/clinic', undefined, tok)).d;
    assert.deepEqual(c.patients.map((p) => [p.name, p.phone]), [['Priya', '919000054321']]);
    assert.equal(c.flow.leads[0].name, 'Priya'); assert.equal(String(c.flow.leads[0].phone).slice(-10), '9000054321');
    const again = (await s.api('/api/clinic', undefined, tok)).d;
    assert.equal(again.patients.length, 1, 'repair runs once');
    const bk = await s.api('/api/clinic/appointments', { enquiryId: c.enquiries[0].id, service: 'Facial', fee: 0, at: new Date(now + 3 * 864e5).toISOString().slice(0, 10) + 'T11:00:00+05:30' }, tok);
    assert.equal(bk.status, 200, JSON.stringify(bk.d));
  } finally { await s.stop(); }
});

test('server: hours written on the published website are the hours the chat and the booking grid use', async () => {
  const s = await startServer({ RATE_LIMIT: 'off', AI_PROVIDER: 'mock', AI_MOCK: 'on', SAMPLE_DATA: 'off' });
  try {
    const tok = (await s.api('/api/auth/signup', { email: 'v2193d@example.com', name: 'Owner', password: PW })).d.token;
    await s.api('/api/clinic/role', { role: 'aesthetic' }, tok);
    await s.api('/api/clinic/profile', { biz: 'Glow Skin Clinic', city: 'Hyderabad', services: 'Facial ₹1500' }, tok);
    const gen = await s.api('/api/sites', { prompt: 'Glow Skin Clinic, a skin clinic in Hyderabad. Open Mon–Sat 10am–8pm' }, tok);
    assert.equal(gen.status, 200, JSON.stringify(gen.d));
    assert.match(JSON.stringify(gen.d.site.pages[0].sections.find((x) => x.type === 'contact').props.hours), /10 am – 8 pm/);
    const draftHours = (await s.api('/api/clinic', undefined, tok)).d.hours;
    assert.ok(!draftHours || draftHours.source !== 'website', 'a site draft must not become the account hours: ' + JSON.stringify(draftHours));
    const pub = await s.api('/api/sites/' + gen.d.site.id + '/publish', {}, tok);
    assert.equal(pub.status, 200, JSON.stringify(pub.d));
    const c0 = (await s.api('/api/clinic', undefined, tok)).d;
    assert.deepEqual([c0.hours.start, c0.hours.end, c0.hours.source], ['10:00', '20:00', 'website']);
    const t = (await s.api('/api/frontdesk/widget', {}, tok)).d.widget.token;
    const r = await (await fetch(s.base + '/c/' + t + '/message', { method: 'POST', body: JSON.stringify({ text: 'Can I book Saturday 11am?', visitor: 'visitor12345' }) })).json();
    assert.doesNotMatch(r.reply, /9 ?am|7 ?pm/i, r.reply);
    assert.match(r.reply, /Saturday|11/i, r.reply);
  } finally { await s.stop(); }
});
