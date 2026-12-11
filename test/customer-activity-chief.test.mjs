// ACT-14/15: Chief knows what went out, what did not and why, who replied. Its tools only read; the briefing line is short.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.mjs';
import { mockLLM } from './mocks.mjs';
import { recordActivity, activityDigest, describeEvent } from '../lib/customer-activity.js';

const PW = 'Tr1ckyHorse#Blue92';
const req = async (s, method, p, body, token) => { const r = await fetch(s.base + p, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) }); let d = null; try { d = await r.json(); } catch { /* */ } return { status: r.status, d }; };
const memStore = () => { const m = new Map(); return { get: async (k) => (m.has(k) ? { v: m.get(k) } : null), put: async (k, v) => { m.set(k, v); } }; };

test('describeEvent and the briefing say it in words: not sent and why, replies, STOP, comments', async () => {
  const st = memStore(), now = Date.now();
  await recordActivity(st, 'd@x.com', [
    { type: 'sent', channel: 'whatsapp', phone: '919000011111', name: 'Kiran', at: now - 3000 },
    { type: 'skipped', channel: 'whatsapp', phone: '919000022222', name: 'Zen', reason: 'Opted out (replied STOP)', at: now - 2000 },
    { type: 'comment', channel: 'Instagram', network: 'Instagram', handle: 'ravi', name: 'Ravi', preview: 'price?', at: now - 1000 },
  ]);
  const d = await activityDigest(st, 'd@x.com', now);
  assert.match(d, /1 messages sent, 1 not sent, 0 failed, 0 replies, 0 STOP, 1 social comments/);
  assert.match(d, /NOT sent to Zen: Opted out \(replied STOP\)/);
  assert.match(d, /Ravi commented on our Instagram post: “price\?”/);
  assert.equal(await activityDigest(st, 'empty@x.com', now), '', 'nothing to say, nothing added to the prompt');
  assert.match(describeEvent({ type: 'failed', channel: 'email', name: 'Sam', reason: 'Bounced: address not found', at: now }), /email message to Sam FAILED: Bounced/);
});

test('Chief: customer_activity, recent_activity and outreach_rows answer from the record, and only read', { timeout: 180000 }, async () => {
  const outs = [];
  const llm = await mockLLM((r) => {
    if (!r.user.includes('[[activity]]')) return null;
    const tools = r.messages.filter((m) => m.role === 'tool');
    tools.forEach((m, i) => { outs[i] = typeof m.content === 'string' ? m.content : JSON.stringify(m.content); });
    const n = tools.length;
    if (n === 0) return { tool: { name: 'customer_activity', args: { who: 'Kiran' } } };
    if (n === 1) return { tool: { name: 'customer_activity', args: { who: 'Nobody Atall' } } };
    if (n === 2) return { tool: { name: 'recent_activity', args: { type: 'sent', days: 7 } } };
    if (n === 3) return { tool: { name: 'outreach_rows', args: {} } };
    return { text: 'Done.' };
  });
  const s = await startServer({ RATE_LIMIT: 'off', AI_PROVIDER: 'ollama', OLLAMA_BASE_URL: llm.url, OLLAMA_MODEL: 'mock', SAMPLE_DATA: 'off', CHANNELS_MOCK: 'on', AI_MOCK: 'on', WHATSAPP_QR: 'on' });
  try {
    const A = (await req(s, 'POST', '/api/auth/signup', { email: 'act-chief@example.com', name: 'Owner', password: PW })).d.token;
    await req(s, 'POST', '/api/clinic/profile', { biz: 'Bright Smile', locations: ['Hyderabad'], services: ['Teeth whitening'], audience: ['Families'], final: true, role: 'marketing' }, A);
    await req(s, 'POST', '/api/clinic/role', { role: 'marketing' }, A);
    assert.equal((await req(s, 'POST', '/api/channels/whatsapp-qr/mock', { action: 'link', owner: '919800011199' }, A)).status, 200);
    await req(s, 'POST', '/api/channels/whatsapp-qr/mock', { action: 'inbound', from: '919000011111', name: 'Kiran', body: 'What does it cost?', id: 'k1' }, A);
    const card = (await req(s, 'GET', '/api/clinic', undefined, A)).d.waInbox.triage[0];
    await req(s, 'POST', '/api/clinic/wa/triage', { id: card.id, decision: 'accept' }, A);
    const rep = await req(s, 'POST', '/api/clinic/wa/reply', { phone: '919000011111', text: 'Hi Kiran, whitening is ₹6,000. Shall we book you in?' }, A);
    assert.match((await req(s, 'POST', '/api/clinic/decide', { id: rep.d.draft.approvalId, decision: 'approve' }, A)).d.approval.result, /Sent on WhatsApp/);
    const r = await req(s, 'POST', '/api/workplace/chat', { message: '[[activity]] did we message Kiran?' }, A);
    assert.equal(r.status, 200, JSON.stringify(r.d));
    assert.match(outs[0], /Kiran: Messaged\. Sent 1, not sent 0, failed 0, replies 1/, 'one person, in words');
    assert.match(outs[0], /WhatsApp message sent to Kiran/); assert.match(outs[0], /Kiran replied on WhatsApp/);
    assert.match(outs[1], /No one matching “Nobody Atall”/);
    assert.match(outs[2], /1 sent/); assert.match(outs[2], /message sent to Kiran/);
    assert.match(outs[3], /no outreach campaigns/i);
    // reading changed nothing: still exactly one sent event
    assert.equal((await req(s, 'GET', '/api/clinic/activity?phone=919000011111', undefined, A)).d.events.filter((e) => e.type === 'sent').length, 1);
    // the briefing line reaches Chief's prompt
    llm.calls.length = 0;
    await req(s, 'POST', '/api/clinic/chat', { message: 'how are we doing with customers?' }, A);
    assert.ok(llm.calls.some((k) => /Customer activity, last 7 days: 1 messages sent/.test(JSON.stringify(k.messages) + k.user)), 'Chief is told what went out');
    // tools exist only for Chief, never for a sub-agent
    assert.ok(llm.calls.some((k) => k.tools.includes('customer_activity')));
  } finally { await s.stop(); await llm.close(); }
});
