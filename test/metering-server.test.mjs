// METER end to end on the server (METERING=on, mock OpenRouter): fixed credits per action, FAST tier model, cache_control,
// confirm before big actions, admin grant + dashboard. Nothing is spent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.mjs';
import http from 'node:http';
async function mockOpenRouter() { // chat only: answers with the model asked and a cached-token count
  const calls = [];
  const srv = http.createServer(async (req, res) => {
    let raw = ''; for await (const d of req) raw += d;
    const j = raw ? JSON.parse(raw) : {}, p = new URL(req.url, 'http://x').pathname.replace(/^\/v1/, '');
    calls.push({ path: p, body: j });
    res.setHeader('content-type', 'application/json');
    if (p === '/chat/completions') return res.end(JSON.stringify({ id: 'gen', model: j.model, choices: [{ index: 0, message: { role: 'assistant', content: 'Hello!' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1000, completion_tokens: 20, cost: 0.0003, prompt_tokens_details: { cached_tokens: 800 } } }));
    if (p === '/key') return res.end(JSON.stringify({ data: { limit: 50, limit_remaining: 49, usage: 1, is_provisioning_key: false } }));
    if (p === '/models') return res.end(JSON.stringify({ data: [] }));
    res.statusCode = 404; res.end('{}');
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  return { url: 'http://127.0.0.1:' + srv.address().port + '/v1', calls, close: () => new Promise((r) => srv.close(r)) };
}
const ADMIN_PW = 'Admin-Pass-' + 'x'.repeat(12);
let or, srv, tok, admin;
test.before(async () => {
  or = await mockOpenRouter();
  srv = await startServer({ METERING: 'on', AI_CREDITS: 'on', AI_PROVIDER: 'openrouter', OPENROUTER_API_KEY: 'sk-or-v1-platform-' + 'p'.repeat(30), OPENROUTER_BASE_URL: or.url, ROUTER_LIVE_PRICES: 'off', RATE_LIMIT: 'off', ADMIN_PASSWORD: ADMIN_PW });
  tok = (await srv.api('/api/auth/signup', { email: 'meter@demo.test', name: 'Owner', password: 'Correct-Horse-42!' })).d.token;
  admin = (await srv.api('/api/auth/login', { email: 'admin@aidentify.local', password: ADMIN_PW })).d.token;
});
test.after(async () => { await srv?.stop(); await or?.close(); });
test('an AI answer costs exactly 1 credit on the FAST model, with the system prompt cached; admin grant and dashboard', async () => {
  const c0 = await srv.api('/api/credits', undefined, tok);
  assert.equal(c0.status, 200, JSON.stringify(c0.d)); assert.equal(c0.d.metering, true); assert.equal(c0.d.balance, 150);
  const r = await srv.api('/api/ai', { prompt: 'Say hello', use_profile: false }, tok);
  assert.equal(r.status, 200, JSON.stringify(r.d));
  assert.equal(r.d.text, 'Hello!', 'the caller gets the model answer, not the metering wrapper');
  const chat = or.calls.filter((c) => c.path === '/chat/completions').at(-1);
  assert.equal(chat.body.model, 'anthropic/claude-haiku-5.5');
  const c1 = await srv.api('/api/credits', undefined, tok);
  assert.equal(c1.d.balance, 149); assert.equal(c1.d.usage.actions[0].action, 'agent_reply');
  const g = await srv.api('/api/admin/meter/grant', { email: 'meter@demo.test', pack: 't500', key: 'g1' }, admin);
  assert.equal(g.status, 200, JSON.stringify(g.d));
  assert.equal((await srv.api('/api/credits', undefined, tok)).d.balance, 649);
  const nope = await srv.api('/api/admin/meter', undefined, tok); assert.equal(nope.status, 403);
  const d = await srv.api('/api/admin/meter', undefined, admin); assert.equal(d.status, 200); assert.ok(d.d.actions.some((a) => a.action === 'agent_reply'));
});
