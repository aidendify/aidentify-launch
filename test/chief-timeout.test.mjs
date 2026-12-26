// Chief timeout: hosted defaults sit under the 300 s Vercel maxDuration, and a tool loop that is
// running out of time wraps up with what it already found instead of failing the whole turn with 504.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runWithTools } from '../lib/llm.js';
import { obsScope } from '../lib/obs.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const tools = [{ name: 'lookup', description: 'Look something up', schema: { type: 'object', properties: { q: { type: 'string' } } } }];
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function budget(extra) {
  const env = { ...process.env, ...extra };
  if (!('VERCEL' in extra)) delete env.VERCEL;
  for (const k of ['LLM_TIMEOUT_MS', 'LLM_DEADLINE_MS', 'LLM_WRAP_RESERVE_MS']) if (env[k] === '') delete env[k];
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', "const m = await import('./lib/llm.js'); console.log(JSON.stringify(m.timeBudget()));"], { cwd: ROOT, env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout.trim().split('\n').pop());
}

test('hosted timeout defaults sit under maxDuration 300, and env overrides still win', () => {
  const vercel = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8'));
  assert.equal(vercel.functions['api/index.js'].maxDuration, 300);
  assert.match(fs.readFileSync(path.join(ROOT, 'api/index.js'), 'utf8'), /maxDuration:\s*300/);
  const hosted = budget({ VERCEL: '1', LLM_TIMEOUT_MS: '', LLM_DEADLINE_MS: '' });
  assert.equal(hosted.hosted, true);
  assert.equal(hosted.timeoutMs, 90000);
  assert.equal(hosted.deadlineMs, 240000);
  assert.equal(hosted.wrapReserveMs, 20000);
  assert.ok(hosted.deadlineMs < 300000);
  const local = budget({ LLM_TIMEOUT_MS: '', LLM_DEADLINE_MS: '' });
  assert.equal(local.hosted, false);
  assert.equal(local.timeoutMs, 180000);
  assert.equal(local.deadlineMs, 0);
  const over = budget({ VERCEL: '1', LLM_TIMEOUT_MS: '12000', LLM_DEADLINE_MS: '34000', LLM_WRAP_RESERVE_MS: '7000' });
  assert.equal(over.timeoutMs, 12000);
  assert.equal(over.deadlineMs, 34000);
  assert.equal(over.wrapReserveMs, 7000);
});

test('a tool loop that reaches the deadline reserve wraps up instead of timing out', async () => {
  process.env.OPENROUTER_API_KEY = 'or-test';
  process.env.LLM_DEADLINE_MS = '8000';
  process.env.LLM_WRAP_RESERVE_MS = '5000';
  process.env.LLM_TIMEOUT_MS = '20000';
  const calls = [];
  globalThis.fetch = async (url, opt) => {
    const body = JSON.parse(opt.body);
    const toolFree = !body.tools;
    const sawWrap = (body.messages || []).some((m) => String(m.content || '').includes('Time budget is nearly up'));
    calls.push({ toolFree, sawWrap, tools: !!body.tools });
    if (toolFree) return json({ choices: [{ message: { role: 'assistant', content: 'Here is what I found so far. Next step: narrow the search.' } }] });
    return json({ choices: [{ message: { role: 'assistant', content: '', tool_calls: [{ id: 'c' + calls.length, type: 'function', function: { name: 'lookup', arguments: '{"q":"app"}' } }] } }] });
  };
  let execs = 0;
  const exec = async () => { execs++; await new Promise((r) => setTimeout(r, 3500)); return 'found the pricing page'; };
  const out = await obsScope(() => runWithTools({ system: 's', history: [{ role: 'user', text: 'research the app' }], tools, exec, maxSteps: 6 }));
  assert.equal(execs, 1, 'stops before another tool round');
  assert.equal(out.wrapped, true);
  assert.equal(out.partial, true);
  assert.match(out.text, /what I found so far/);
  assert.equal(calls.filter((c) => c.tools).length, 1);
  assert.equal(calls.at(-1).toolFree, true);
  assert.equal(calls.at(-1).sawWrap, true);
});

test('a fast turn that finishes before the reserve is unchanged', async () => {
  process.env.OPENROUTER_API_KEY = 'or-test';
  process.env.LLM_DEADLINE_MS = '240000';
  process.env.LLM_WRAP_RESERVE_MS = '20000';
  const calls = [];
  globalThis.fetch = async (url, opt) => {
    const body = JSON.parse(opt.body);
    const afterTools = (body.messages || []).some((m) => m.role === 'tool');
    calls.push({ tools: !!body.tools, wrap: JSON.stringify(body.messages).includes('Time budget is nearly up') });
    if (!body.tools || afterTools) return json({ choices: [{ message: { role: 'assistant', content: 'Quick answer' } }] });
    return json({ choices: [{ message: { role: 'assistant', content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'lookup', arguments: '{}' } }] } }] });
  };
  const direct = await obsScope(() => runWithTools({ system: 's', history: [{ role: 'user', text: 'hello' }], tools, exec: async () => 'x' }));
  assert.equal(direct.text, 'Quick answer');
  assert.equal(direct.wrapped, undefined);
  const one = await obsScope(() => runWithTools({ system: 's', history: [{ role: 'user', text: 'look it up' }], tools, exec: async () => 'found it' }));
  assert.equal(one.text, 'Quick answer');
  assert.equal(one.partial, undefined);
  assert.ok(calls.every((c) => !c.wrap));
});

test('if the wrap-up call itself runs out of time, completed tool results are returned', async () => {
  process.env.OPENROUTER_API_KEY = 'or-test';
  process.env.LLM_DEADLINE_MS = '6000';
  process.env.LLM_WRAP_RESERVE_MS = '4500';
  process.env.LLM_TIMEOUT_MS = '20000';
  globalThis.fetch = async (url, opt) => {
    const body = JSON.parse(opt.body);
    if (!body.tools) {
      const err = new Error('aborted');
      err.name = 'TimeoutError';
      throw err;
    }
    return json({ choices: [{ message: { role: 'assistant', content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'lookup', arguments: '{}' } }] } }] });
  };
  const exec = async () => { await new Promise((r) => setTimeout(r, 2000)); return 'catalog has three plans'; };
  const out = await obsScope(() => runWithTools({ system: 's', history: [{ role: 'user', text: 'research' }], tools, exec, maxSteps: 6 }));
  assert.equal(out.partial, true);
  assert.match(out.text, /catalog has three plans/);
  assert.match(out.text, /ran out of time/);
});

test('a timeout before any tool has run is still a 504', async () => {
  process.env.OPENROUTER_API_KEY = 'or-test';
  process.env.LLM_DEADLINE_MS = '1500';
  process.env.LLM_TIMEOUT_MS = '5000';
  globalThis.fetch = async () => { const err = new Error('slow'); err.name = 'TimeoutError'; throw err; };
  await assert.rejects(
    obsScope(() => runWithTools({ system: 's', history: [{ role: 'user', text: 'hello' }], tools, exec: async () => 'x' })),
    (e) => e.code === 'ai_timeout' && e.status === 504,
  );
});
