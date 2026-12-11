import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.mjs';
import { packForPath } from '../lib/clinic-packs.js';

const PW = 'Clinic-pass-123!';

test('generic dashboard redirects, /Dental legacy alias, and HTML vs JSON 404', async () => {
  assert.equal(packForPath('/Dental'), 'dental');
  const s = await startServer({ RATE_LIMIT: 'off' });
  try {
    const suNoAi = await s.api('/api/auth/signup', { email: 'nokey@example.com', name: 'No Key', password: PW });
    const kb = await s.api('/api/agents/kb/generate', { prompt: 'Build KB for receptionist agent' }, suNoAi.d.token);
    assert.equal(kb.status, 200);
    assert.equal(kb.d.skipped, true);
    assert.equal(kb.d.text, '');
    for (const [src, to] of [
      ['/studio', '/dashboard?screen=website'],
      ['/projects', '/dashboard'],
      ['/account', '/dashboard?screen=settings'],
      ['/team', '/dashboard'],
    ]) {
      const r = await fetch(s.base + src, { redirect: 'manual' });
      assert.equal(r.status, 302, src);
      assert.equal(r.headers.get('location'), to, src);
    }
    const dentalAlias = await fetch(s.base + '/Dental');
    assert.equal(dentalAlias.status, 200);
    assert.match(await dentalAlias.text(), /function homePath\(\)/);

    const html404 = await fetch(s.base + '/definitely-missing-page', { headers: { accept: 'text/html' } });
    assert.equal(html404.status, 404);
    assert.match(html404.headers.get('content-type') || '', /text\/html/);
    assert.match(await html404.text(), /Page not found/);

    const json404 = await fetch(s.base + '/definitely-missing-page', { headers: { accept: 'application/json' } });
    assert.equal(json404.status, 404);
    assert.deepEqual(await json404.json(), { error: 'not_found' });
  } finally {
    await s.stop();
  }
});

test('mock social draft fallback, credits+mock summary, KB skip without key, /book grammar, and mixed Chief quick-answers', async () => {
  const s = await startServer({ RATE_LIMIT: 'off', AI_PROVIDER: 'mock', AI_MOCK: 'on', AI_CREDITS: 'on' });
  try {
    const su = await s.api('/api/auth/signup', { email: 'qa-reg@example.com', name: 'QA Owner', password: PW });
    const tok = su.d.token;
    await s.api('/api/clinic/profile', { biz: 'Lotus Smile', city: 'Hyderabad', services: 'Cleaning 1000', prices: '1000', audience: 'Families', offer: 'Free consult' }, tok);
    await s.api('/api/clinic/role', { role: 'dental' }, tok);

    const clinicState = await s.api('/api/clinic', undefined, tok);
    assert.equal(clinicState.status, 200);
    assert.equal(clinicState.d.aiKey.source, 'credits');

    const draft = await s.api('/api/clinic/social/draft', { topic: 'Dental hygiene tips', platforms: ['instagram'] }, tok);
    assert.equal(draft.status, 200, JSON.stringify(draft.d));
    assert.ok(draft.d.post || draft.d.draft || draft.d.clinic);

    // Booking page grammar: dental -> "Book an appointment"
    const formUrl = clinicState.d.formUrl || clinicState.d.bookingUrl || '';
    const formToken = formUrl.split('/book/').pop();
    if (formToken) {
      const bk = await fetch(s.base + '/book/' + formToken);
      assert.equal(bk.status, 200);
      assert.match(await bk.text(), /<h1>Book an appointment<\/h1>/);
    }

    // Multi-part factual prompt to Chief returns all matching sections instead of stopping at the first
    await s.api('/api/clinic/enquiries', { name: 'Riya', phone: '9848011122', channel: 'Phone', message: 'Cleaning slot?' }, tok);
    const chief = await s.api('/api/workplace/chat', { message: 'What are my bookings today, pending approvals, and open enquiries?' }, tok);
    assert.equal(chief.status, 200, JSON.stringify(chief.d));
    const ans = chief.d.answer || '';
    assert.match(ans, /booked for today|Today:/i);
    assert.match(ans, /approval/i);
    assert.match(ans, /open enquir/i);
  } finally {
    await s.stop();
  }
});
