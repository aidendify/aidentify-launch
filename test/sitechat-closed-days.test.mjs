// Market-readiness fix (15 Dec 2026): "Open 10 am to 8 pm, closed on Tuesdays" was read as "open Tuesdays only", so the
// website chat told a visitor the salon was open on its closed day and offered slots that day. The chat also did not know
// the services or FAQ written on the owner's own site.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHours, fmtHours, hoursOn } from '../lib/hours.js';
import { siteChatFacts, siteChatPrompt } from '../lib/sitechat.js';

test('hours: closed days are the days it is NOT open', () => {
  for (const t of ['Open 10 am to 8 pm, closed on Tuesdays', 'We are open from 10 am to 8 pm, and closed on Tuesdays', 'Tuesday closed. 10-8', 'Open daily 10am to 8pm except Tuesday']) {
    const h = parseHours(t);
    assert.deepEqual(h.days, [0, 1, 3, 4, 5, 6], t);
    assert.equal(hoursOn(h, 2), null, t);
    assert.equal(h.start, '10:00'); assert.equal(h.end, '20:00');
    assert.deepEqual(parseHours(fmtHours(h)).days, h.days, 'the Contact line written from it reads back the same');
  }
  assert.deepEqual(parseHours('Mon-Sat 10am-8pm, Sunday closed').days, [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(parseHours('Mon to Fri 9-6, closed Sat and Sun').days, [1, 2, 3, 4, 5]);
  assert.deepEqual(parseHours('Mon-Sat 9am-7pm').days, [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(parseHours('Open Mon, Wed, Fri 10am-2pm').days, [1, 3, 5]);
  assert.deepEqual(parseHours('Daily 9am-9pm').days, [0, 1, 2, 3, 4, 5, 6]);
});

test('site chat: uses the services and FAQ on the site, and hours that skip the closed day', async () => {
  const st = { get: async () => null, put: async () => {}, del: async () => {} };
  const site = { id: 's1', pages: [{ sections: [
    { type: 'features', props: { items: [{ title: 'Hair Spa', text: 'Relax', price: '₹1,200' }, { title: 'Facials', text: 'Glow' }] } },
    { type: 'faq', props: { items: [{ q: 'What are your working hours?', a: 'We are open from 10 am to 8 pm, and closed on Tuesdays.' }] } },
    { type: 'contact', props: { hours: 'Open 10 am to 8 pm, closed on Tuesdays' } },
  ] }] };
  const f = await siteChatFacts(st, 'owner@example.com', site);
  assert.ok(f.services.some((s) => s.name === 'Facials'));
  assert.equal(f.services.find((s) => s.name === 'Hair Spa').price, '₹1,200');
  assert.ok(f.faqs.some((q) => /closed on Tuesdays/.test(q.a)));
  assert.ok(!/Tue/.test(f.hours), f.hours);
  assert.ok(f.slots.every((s) => !s.startsWith('Tue')), f.slots.join('; '));
});

test('site chat: with no hours known it names no days or times', () => {
  const p = siteChatPrompt({ business: 'Glow', services: [], hours: '', slots: [], faqs: [] }, [], 'Are you open on Tuesday?');
  assert.match(p, /"hours":"not set \(do not state opening hours, open or closed days, or any times/);
  assert.match(p, /If BUSINESS\.slots is empty, do not suggest any day or time/);
  assert.match(p, /"slots":\[\]/);
});
