// v2.19: the quick-start screen reads the city from the home-page idea; Hyderabad only when none is named.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { startServer } from './helpers.mjs';
import '../lib/onboarding-rules.js';

const R = globalThis.OBRules;
const PW = 'Tr1ckyHorse#Blue92';
const ENV = { RATE_LIMIT: 'off', AI_PROVIDER: 'mock', AI_MOCK: 'on', SAMPLE_DATA: 'off' };
async function req(s, method, p, body, token) {
  const r = await fetch(s.base + p, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, d: await r.json().catch(() => null) };
}

test('guessCity finds the city in an idea, maps old names, and returns empty when none', () => {
  assert.equal(R.guessCity('Smile Bright Dental, a dental clinic in Indiranagar, Bengaluru. I want more bookings'), 'Bengaluru');
  assert.equal(R.guessCity('A salon in Bangalore'), 'Bengaluru');
  assert.equal(R.guessCity('Gym in Navi Mumbai with 2 branches'), 'Navi Mumbai');
  assert.equal(R.guessCity('Real estate broker in gurgaon and Noida'), 'Gurugram');
  assert.equal(R.guessCity('Coach in PUNE.'), 'Pune');
  assert.equal(R.guessCity('A tuition centre for kids, want more parents to call'), '');
  assert.equal(R.guessCity('Mumbaikar bakery'), '');
  assert.equal(R.guessCity(''), '');
});

test('quick start sends the guessed city; the dashboard uses it, else asks for one (QA 8 Dec 2026, item 14)', async () => {
  const html = readFileSync(new URL('../clinic.html', import.meta.url), 'utf8');
  assert.match(html, /R\.guessCity\(prompt\)[\s\S]{0,200}body\.locations = \[city\]/); assert.match(html, /Add your city/);
  const s = await startServer(ENV);
  try {
    for (const [email, extra, want] of [['blr@example.com', { locations: [R.guessCity('a dental clinic in Indiranagar, Bengaluru')] }, 'Bengaluru'], ['none@example.com', {}, '']]) {
      const tok = (await req(s, 'POST', '/api/auth/signup', { email, name: 'Owner', password: PW })).d.token;
      assert.equal((await req(s, 'POST', '/api/clinic/profile', { biz: 'Smile Bright Dental', role: 'dental', ...extra }, tok)).status, 200);
      const st = (await req(s, 'POST', '/api/clinic/role', { role: 'dental' }, tok)).d;
      assert.equal(st.city, want);
    }
  } finally { await s.stop(); }
});
