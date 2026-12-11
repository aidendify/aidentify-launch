// v2.19.2: website chat AI on by default, no invented claims on generated sites, chat leads are real contacts,
// a native Inbox and Pipeline, booking times inside business hours, services with prices in the Catalogue.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, startServer } from './helpers.mjs';
import { hasClaim, scrubSite, publicSections, isPlaceholder } from '../lib/sites/claims.js';
import { finishClaims, sitePrompt } from '../lib/sites/ai.js';
import { renderPage } from '../lib/sites/render.js';
import { cleanPages } from '../lib/sites/schema.js';
import { contactFrom, realPhone } from '../lib/sitechat.js';
import { packForPath, packPath } from '../lib/clinic-packs.js';
import { bookA } from '../lib/flow.js';
import '../lib/onboarding-rules.js';

const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const visible = (html) => html.replace(/<style>[\s\S]*?<\/style>|<script>[\s\S]*?<\/script>|<[^>]+>/g, ' ').replace(/\s+/g, ' ');

// what a model typically invents
const INVENTED = () => ({ name: 'Glow Skin Clinic', pages: cleanPages([{ title: 'Home', slug: '', seo: { title: 'Glow', description: 'Trusted by 500+ happy clients for 10+ years.' }, sections: [
  { type: 'hero', props: { title: 'Glowing skin starts here', subtitle: 'Over 10 years of care. Rated 4.9 by our patients. Book today.', badges: ['500+ Happy Clients', 'Easy online booking', '98% Success'] } },
  { type: 'stats', props: { items: [{ value: '500+', label: 'Happy Clients' }, { value: '10+', label: 'Years' }, { value: '98%', label: 'Success' }, { value: '4.9★', label: 'Rating' }] } },
  { type: 'features', props: { title: 'Treatments', items: [{ icon: 'sparkle', title: 'Laser hair removal', text: 'Smooth skin in a few sessions.', price: '₹1,999' }, { icon: 'heart', title: 'HydraFacial', text: 'Deep clean and glow. Award-winning results.', price: '₹3,500' }] } },
  { type: 'about', props: { title: 'About us', text: 'We are a modern skin clinic. Established in 2012, we have served 8,000+ patients. Our team listens first.', points: ['Award-winning team', 'Clear advice'] } },
  { type: 'testimonials', props: { title: 'Reviews', items: [{ quote: 'Amazing results!', name: 'Priya S.', role: 'Patient' }, { quote: 'Best clinic in town.', name: 'Rahul K.', role: 'Patient' }] } },
  { type: 'faq', props: { items: [{ q: 'How much is a session?', a: 'Sessions start at ₹999. Call us to book.' }, { q: 'Do you take walk-ins?', a: 'Yes, during opening hours.' }] } },
  { type: 'contact', props: { title: 'Visit us', phone: '+91 98765 43210', whatsapp: '919876543210', email: 'info@glow-skin-clinic.com', address: '12 MG Road, Banjara Hills, Hyderabad 500034', hours: 'Mon–Sat 10–8', form: true, button: { label: 'Book now' } } },
] }]) });

test('a generated site keeps no invented stats, ratings, testimonials, awards, years, prices or contact details', () => {
  const owner = { business: 'Glow Skin Clinic', city: 'Hyderabad', phone: '919848012345', email: '', address: '', servicePrices: [{ name: 'Laser hair removal', price: 2500 }] };
  const m = finishClaims(INVENTED(), owner);
  const site = { ...m, id: 'x', theme: { primary: '#0f766e', accent: '#f59e0b', font: 'modern', mode: 'light', radius: 'soft' }, niche: 'clinic' };
  const html = visible(renderPage(site, site.pages[0], { live: { sig: 'x', leadUrl: '/api/sites/public/lead' } }));
  for (const bad of [/500\+/, /10\+/, /98%/, /4\.9/, /★/, /Priya S\./, /Rahul K\./, /info@/, /98765/, /MG Road/, /Award/i, /8,000/, /2012/, /₹1,999/, /₹3,500/, /₹999/, /\[Add/, /\[object Object\]/]) assert.doesNotMatch(html, bad, String(bad));
  assert.match(html, /Laser hair removal/); assert.match(html, /₹2,500/, 'the owner\'s own price is kept');
  assert.match(html, /\+919848012345/, 'the owner\'s phone'); assert.match(html, /Hyderabad/, 'the owner\'s city as the address');
  assert.match(html, /Easy online booking/, 'claims-free copy stays'); assert.match(html, /Our team listens first/);
  assert.match(html, /Book now/, 'the form button has its label');
  // the editor shows the placeholders so the owner can fill them; they never reach the published page
  const ed = renderPage(site, site.pages[0], { edit: true });
  assert.match(ed, /\[Add a real testimonial from a customer\]/);
  assert.ok(!site.pages[0].sections.some((s) => s.type === 'stats'), 'no numbers section');
});

test('claim detection and placeholders', () => {
  for (const t of ['500+ Happy Clients', '10+ Years', '98% Success', '4.9★ rating', 'Rated 4.8/5', 'Since 2010', 'Over 20 years of experience', 'Award-winning', '#1 clinic', '2,000 happy customers']) assert.ok(hasClaim(t), t);
  for (const t of ['Easy online booking', 'Clear prices before we start', 'Open Monday to Saturday', 'Gentle, expert care']) assert.ok(!hasClaim(t), t);
  assert.ok(isPlaceholder('[Add a real testimonial]')); assert.ok(!isPlaceholder('Real words [sic] here'));
  const pub = publicSections([{ id: 's1', type: 'testimonials', props: { title: 'Reviews', items: [{ quote: '[Add a real testimonial]', name: '[Customer name]', role: '' }] } }, { id: 's2', type: 'testimonials', props: { title: 'Reviews', items: [{ quote: 'Lovely staff.', name: 'Asha', role: '' }, { quote: '[Add a real testimonial]', name: '[Customer name]' }] } }]);
  assert.equal(pub.length, 1, 'an all-placeholder section is not shown'); assert.equal(pub[0].props.items.length, 1, 'only the real quote');
  assert.match(sitePrompt('A skin clinic', { business: 'Glow', city: 'Hyderabad' }), /never invent facts[\s\S]*OWNER FACTS/i);
  assert.doesNotMatch(read('lib/sites/render.js'), /4\.9 rating|Next slot available/);
});

test('fake sample phone never reaches a real account or a site; "book a booking" reads right; /Other is /dashboard', () => {
  assert.equal(realPhone('919000000000'), ''); assert.equal(realPhone('9000000000'), ''); assert.equal(realPhone('919848012345'), '919848012345');
  assert.equal(bookA({ meet: 'booking' }), 'make a booking'); assert.equal(bookA({ meet: 'appointment' }), 'book an appointment'); assert.equal(bookA({ meet: 'site visit' }), 'book a site visit');
  assert.equal(packPath('other'), '/dashboard'); assert.equal(packForPath('/Other'), 'other', 'the old URL still opens the dashboard'); assert.equal(packForPath('/dashboard'), 'other');
  const html = read('clinic.html');
  assert.match(html, /<title>AIdentify · Your AI team<\/title>/);
  assert.match(html, /if \(!token\) \{ try \{ render\(\); \}/, 'the sign-in form paints before the meta fetch');
  assert.match(html, /function tourStart\(\)/); assert.doesNotMatch(html, /tourDue\(\)\) tourAt = 0/);
  assert.equal(JSON.parse(read('vercel.json')).redirects.some((r) => r.source === '/dashboard'), false);
  assert.deepEqual(contactFrom('Hi, my name is priya sharma and my number is 98480 12345'), { name: 'Priya Sharma', phone: '9848012345' });
  assert.deepEqual(contactFrom('I am looking for a facial'), { name: '', phone: '' });
  const ps = globalThis.OBRules.pricedServices('Laser hair removal ₹2,500, HydraFacial - 3000, Botox');
  assert.deepEqual(ps.names, ['Laser hair removal', 'HydraFacial', 'Botox']); assert.deepEqual(ps.priced.map((x) => x.price), [2500, 3000]);
});

test('server: website chat answers with AI, the visitor becomes a person, lead, Inbox conversation; drafts and bookings work', async () => {
  const s = await startServer({ RATE_LIMIT: 'off', AI_PROVIDER: 'mock', AI_MOCK: 'on', SAMPLE_DATA: 'off' });
  try {
    const tok = (await s.api('/api/auth/signup', { email: 'v2192@example.com', name: 'Owner', password: 'Tr1ckyHorse#Blue92' })).d.token;
    await s.api('/api/clinic/role', { role: 'aesthetic' }, tok);
    const pr = await s.api('/api/clinic/profile', { biz: 'Glow Skin Clinic', services: 'Laser hair removal ₹2,500, HydraFacial' }, tok);
    assert.equal(pr.status, 200); assert.equal(pr.d.phone, '', 'no sample phone'); assert.equal(pr.d.siteChatAi, true, 'AI on by default');
    assert.deepEqual(pr.d.flow.catalogue.map((x) => [x.title, x.price]), [['Laser hair removal', 2500]], 'a typed price goes into the Catalogue');
    const t = (await s.api('/api/frontdesk/widget', {}, tok)).d.widget.token;
    const say = async (text) => (await fetch(s.base + '/c/' + t + '/message', { method: 'POST', body: JSON.stringify({ text, visitor: 'visitor12345' }) })).json();
    const a1 = await say('How much is laser hair removal?');
    assert.match(a1.reply, /₹2,500/, 'price from the profile'); assert.equal(a1.messages.at(-1).dir, 'out', 'the reply is in the chat');
    const a2 = await say('Can I book an appointment this week?');
    assert.match(a2.reply, /name and phone/); assert.doesNotMatch(a2.reply, /\d:\d\d (am|pm)/, 'no hours set anywhere: no times are invented');
    await say('My name is Priya Sharma, 98480 12345');
    const c = (await s.api('/api/clinic', undefined, tok)).d;
    assert.deepEqual(c.patients.map((p) => [p.name, p.phone]), [['Priya Sharma', '919848012345']], 'the chat visitor is a real person on file');
    const lead = c.flow.leads[0];
    assert.equal(lead.stage, 'new'); assert.equal(lead.name, 'Priya Sharma'); assert.equal(lead.req.need, 'Laser hair removal', 'Looking for, from the chat');
    for (const b of [{ leadId: lead.id }, { enquiryId: c.enquiries[0].id }, { patientId: c.patients[0].id }]) assert.equal((await s.api('/api/clinic/message/draft', { ...b, text: 'Hi Priya, following up on your question.' }, tok)).status, 200, JSON.stringify(b));
    const rd = await s.api('/api/clinic/recall/draft', { patientId: c.patients[0].id }, tok);
    assert.match(rd.d.draft.body, /^Hi Priya,/); assert.doesNotMatch(rd.d.draft.body, /since your last/);
    const ib = (await s.api('/api/clinic/inbox', undefined, tok)).d;
    assert.equal(ib.conversations.length, 1); assert.equal(ib.conversations[0].name, 'Priya Sharma'); assert.equal(ib.conversations[0].leadId, lead.id);
    assert.ok(ib.conversations[0].messages.some((m) => m.dir === 'out' && m.ai), 'AI answers are marked');
    assert.equal(c.hours.start, '09:00'); assert.equal(c.hours.end, '19:00'); assert.equal(c.hours.set, false);
    // a second, anonymous visitor: still a person and a lead (no "not on file")
    await fetch(s.base + '/c/' + t + '/message', { method: 'POST', body: JSON.stringify({ text: 'Do you do facials?', visitor: 'visitor99999' }) });
    const c2 = (await s.api('/api/clinic', undefined, tok)).d;
    const anon = c2.flow.leads.find((l) => l.name === 'Website visitor');
    assert.ok(anon && anon.patientId, 'anonymous chat lead has a person');
    assert.equal((await s.api('/api/clinic/message/draft', { leadId: anon.id, text: 'Hi there, thanks for asking about facials.' }, tok)).status, 200);
    const rd2 = await s.api('/api/clinic/recall/draft', { patientId: anon.patientId }, tok); assert.match(rd2.d.draft.body, /^Hi there,/);
    // booking from that enquiry uses the person already on file
    const enq = c2.enquiries.find((e) => e.patientId === anon.patientId);
    const day = new Date(Date.now() + 2 * 864e5).toISOString().slice(0, 10);
    const nop = await s.api('/api/clinic/appointments', { enquiryId: enq.id, service: 'Facial', fee: 0, at: day + 'T10:00:00+05:30' }, tok);
    assert.equal(nop.status, 400); assert.equal(nop.d.error, 'phone_needed');
    assert.equal((await s.api('/api/clinic/appointments', { enquiryId: enq.id, newPhone: '9000011111', service: 'Facial', fee: 0, at: day + 'T10:00:00+05:30' }, tok)).status, 200);
    // turned off: the polite hand-off line, no AI reply
    await s.api('/api/clinic/sitechat', { on: false }, tok);
    const off = await say('Are you open on Sunday?');
    assert.equal(off.reply, undefined); assert.match(off.handoffText, /team will reply/);
  } finally { await s.stop(); }
});
