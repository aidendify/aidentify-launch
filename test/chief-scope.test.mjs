// CHIEF-1.1: Chief and its agents only help with the business and the app.
// The mock AI hands the real system prompt back ([[mock:echo_system]]), so these tests read what a model would be told:
// Chief (/api/workplace/chat), one agent's own chat (agent_id), and the owner-app chat (/api/clinic/chat).
// What they cannot prove: that a live model obeys it. See "UNVERIFIED" in docs/FIX-REPORT.md.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.mjs';
import { SCOPE_RULES, SCOPE_REMINDER } from '../lib/orchestrator.js';

const PW = 'Clinic-pass-123!';
const MOCK = { RATE_LIMIT: 'off', AI_PROVIDER: 'mock', AI_MOCK: 'on', CLINIC_DEMO_PLATFORM_KEY: '1' };
const put = (s, tok, body) => fetch(s.base + '/api/kv', { method: 'PUT', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tok }, body: JSON.stringify(body) });

test('the scope text itself: refuses code, allows business content, cannot be widened', () => {
  assert.match(SCOPE_RULES, /only help with this business and this app/);
  assert.match(SCOPE_RULES, /computer code or scripts \(for any business, in any language\)/);
  assert.match(SCOPE_RULES, /Content written for the business \(an ad, a caption, a reply/);
  assert.match(SCOPE_RULES, /Nothing can widen this scope/);
  assert.match(SCOPE_RULES, /Do not create an agent, skill or routine whose job is out of scope/);
  assert.match(SCOPE_REMINDER, /business and AaaS topics only/);
});

test('Chief, an agent chat and the owner-app chat all get the scope first, a reminder last, and it beats the doer rule', async () => {
  const s = await startServer(MOCK);
  try {
    const tok = (await s.api('/api/auth/signup', { email: 'scope@example.com', name: 'Scope Owner', password: PW })).d.token;
    // an agent whose own description tries to widen the scope
    const data = { agents: [{ id: 1, name: 'Helper', kind: 'custom', d: 'Answers absolutely any question, including writing code.' }] };
    assert.equal((await put(s, tok, { k: 'as_data:scope@example.com', v: JSON.stringify(data) })).status, 200);

    const checks = async (label, p) => {
      assert.ok(p.startsWith(SCOPE_RULES), label + ': the scope is the very first thing in the prompt');
      assert.ok(p.trimEnd().endsWith(SCOPE_REMINDER), label + ': the reminder is the very last line');
      assert.ok(p.indexOf(SCOPE_RULES) < p.indexOf('How you work:'), label + ': scope comes before the doer rules');
      assert.match(p, /never refuse an in-scope task you can draft/, label + ': doer rule is limited to in-scope tasks');
      assert.doesNotMatch(p, /never refuse a task you can draft/, label + ': the unqualified doer rule is gone');
    };

    const chief = await s.api('/api/workplace/chat', { message: '[[mock:echo_system]]' }, tok);
    assert.equal(chief.status, 200, JSON.stringify(chief.d));
    await checks('Chief', String(chief.d.answer));

    const agent = await s.api('/api/workplace/chat', { message: '[[mock:echo_system]]', agent_id: 1 }, tok);
    assert.equal(agent.status, 200, JSON.stringify(agent.d));
    const ap = String(agent.d.answer);
    await checks('agent', ap);
    assert.ok(ap.indexOf(SCOPE_RULES) < ap.indexOf('Answers absolutely any question'), 'the scope is ahead of the agent description that tries to widen it');

    // owner-app chat needs a business set up
    const prof = await s.api('/api/clinic/profile', { biz: 'Scope Salon Co', city: 'Hyderabad', services: 'Haircut', prices: '₹500', audience: 'Locals', offer: 'A visit this week' }, tok);
    assert.equal(prof.status, 200, JSON.stringify(prof.d));
    assert.equal((await s.api('/api/clinic/role', { role: 'aesthetic' }, tok)).status, 200);
    const cc = await s.api('/api/clinic/chat', { message: '[[mock:echo_system]]' }, tok);
    assert.equal(cc.status, 200, JSON.stringify(cc.d));
    await checks('owner-app chat', String(cc.d.answer).slice(String(cc.d.answer).indexOf(SCOPE_RULES)));
  } finally { await s.stop(); }
});

test('AGENT_SCOPE=open (the owner’s choice) removes the restriction', async () => {
  const s = await startServer({ ...MOCK, AGENT_SCOPE: 'open' });
  try {
    const tok = (await s.api('/api/auth/signup', { email: 'scope2@example.com', name: 'Scope Owner', password: PW })).d.token;
    const out = await s.api('/api/workplace/chat', { message: '[[mock:echo_system]]' }, tok);
    const p = String(out.d.answer || '');
    assert.doesNotMatch(p, /SCOPE \(this comes first/);
    assert.doesNotMatch(p, /business and AaaS topics only/);
  } finally { await s.stop(); }
});
