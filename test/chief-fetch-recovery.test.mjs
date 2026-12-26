// Chief reply recovery: a phone can drop the long POST /api/workplace/chat connection while the server
// finishes. The server keeps the reply (or error) on the run record, and the page recovers it by run_id.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { startServer } from './helpers.mjs';
import { startRun, getRun, saveRunResult, saveRunError } from '../lib/activity.js';

const mem = () => { const m = new Map(); return { m, get: async (k) => m.has(k) ? { v: m.get(k) } : null, put: async (k, v) => { m.set(k, v); } }; };

function loadFrontend() {
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const a = html.indexOf('/* CHIEF_RECOVERY_START */'), b = html.indexOf('/* CHIEF_RECOVERY_END */');
  assert.ok(a > 0 && b > a, 'recovery helper is in index.html');
  const ctx = { setTimeout, clearTimeout, TypeError, Error, encodeURIComponent, Promise };
  vm.createContext(ctx);
  vm.runInContext(html.slice(a, b) + '\nthis.wpIsNetworkDrop = wpIsNetworkDrop; this.wpRecoverRun = wpRecoverRun;', ctx);
  return ctx;
}

test('server keeps the finished /api/workplace/chat reply on the run, and /api/agents/run returns it', { timeout: 60000 }, async () => {
  const s = await startServer({ RATE_LIMIT: 'off', AI_PROVIDER: 'mock', AI_MOCK: 'on' });
  try {
    const A = (await s.api('/api/auth/signup', { email: 'rec@example.com', name: 'Rec', password: 'Rec-pass-123!' })).d.token;
    const B = (await s.api('/api/auth/signup', { email: 'rec2@example.com', name: 'Rec2', password: 'Rec-pass-123!' })).d.token;
    const c = await s.api('/api/workplace/chat', { message: 'hello there', run_id: 'recover-run-01' }, A);
    assert.equal(c.status, 200, JSON.stringify(c.d));
    const run = (await s.api('/api/agents/run?id=recover-run-01', undefined, A)).d.run;
    assert.ok(run, 'run exists');
    assert.equal(run.status, 'done');
    assert.ok(run.result && typeof run.result === 'object', 'result saved');
    assert.equal(run.result.answer, c.d.answer);
    assert.deepEqual(run.result.sources, c.d.sources);
    assert.equal(run.result.mode, c.d.mode);
    assert.ok(Array.isArray(run.steps), 'steps still present for existing callers');
    assert.equal((await s.api('/api/agents/run?id=recover-run-01', undefined, B)).d.run, null, 'other customer cannot read it');
  } finally { await s.stop(); }
});

test('server records a failed /api/workplace/chat on the run so a polling page stops waiting', { timeout: 60000 }, async () => {
  const s = await startServer({ RATE_LIMIT: 'off', AI_PROVIDER: 'mock', AI_MOCK: 'on' });
  try {
    const A = (await s.api('/api/auth/signup', { email: 'recerr@example.com', name: 'Rec', password: 'Rec-pass-123!' })).d.token;
    const c = await s.api('/api/workplace/chat', { message: 'hello', run_id: 'recover-err-01', agent_id: 987654 }, A);
    assert.equal(c.status, 404, JSON.stringify(c.d));
    const run = (await s.api('/api/agents/run?id=recover-err-01', undefined, A)).d.run;
    assert.ok(run, 'error run exists');
    assert.equal(run.status, 'error');
    assert.equal(run.error, c.d.message);
    assert.equal(run.errorCode, 'no_agent');
    assert.equal(run.result, undefined);
  } finally { await s.stop(); }
});

test('a late live-step write does not erase a saved reply', async () => {
  const st = mem(); let t = Date.now(); const now = () => t;
  const r = startRun(st, 'a@x.co', { rid: 'late12345', agent: null, now });
  await r.done('ok', [{ k: 'x', t: 'step' }], []);
  await saveRunResult(st, 'a@x.co', 'late12345', { answer: 'saved', sources: [], mode: 'agent' });
  t += 500; r.step({ k: 'late', t: 'late step' });
  await new Promise((z) => setTimeout(z, 20));
  const got = await getRun(st, 'a@x.co', 'late12345', t);
  assert.equal(got.status, 'done');
  assert.equal(got.result.answer, 'saved');
  await saveRunError(st, 'a@x.co', 'err123456', { message: 'Took too long', code: 'ai_timeout', status: 504 });
  const e = await getRun(st, 'a@x.co', 'err123456');
  assert.equal(e.status, 'error'); assert.equal(e.error, 'Took too long'); assert.equal(e.errorCode, 'ai_timeout'); assert.equal(e.errorStatus, 504);
});

test('frontend tells a dropped connection apart from a server error or a cancel', () => {
  const { wpIsNetworkDrop } = loadFrontend();
  assert.equal(wpIsNetworkDrop(new TypeError('Failed to fetch')), true);
  assert.equal(wpIsNetworkDrop(new TypeError('Load failed')), true);
  assert.equal(wpIsNetworkDrop(new TypeError('NetworkError when attempting to fetch resource.')), true);
  assert.equal(wpIsNetworkDrop({ status: 504, code: 'ai_timeout', message: 'The agent took too long' }), false);
  assert.equal(wpIsNetworkDrop({ status: 429, message: 'Too many' }), false);
  const ab = new Error('The operation was aborted'); ab.name = 'AbortError';
  assert.equal(wpIsNetworkDrop(ab), false);
});

test('frontend recovers the saved reply after TypeError("Failed to fetch") and keeps showing live steps', async () => {
  const { wpRecoverRun } = loadFrontend();
  const saved = { answer: 'Recovered answer', sources: [{ title: 'S' }], mode: 'agent', steps: [{ k: 'a', t: 'done' }] };
  let n = 0; const seen = [];
  const api = async (p) => {
    assert.match(p, /^\/api\/agents\/run\?id=rid-recover-1$/);
    n++;
    if (n < 3) return { run: { id: 'rid-recover-1', status: 'running', steps: [{ k: 'plan', t: 'Reading' }] } };
    return { run: { id: 'rid-recover-1', status: 'done', steps: [], result: saved } };
  };
  const out = await wpRecoverRun('rid-recover-1', { api, interval: 5, doc: null, win: null, onSteps: (r) => seen.push(r.status) });
  assert.equal(out, saved);
  assert.deepEqual(seen, ['running', 'running']);
});

test('frontend shows the server error saved on the run', async () => {
  const { wpRecoverRun } = loadFrontend();
  const api = async () => ({ run: { status: 'error', error: 'The agent took too long on this one. Please try again, or split it into smaller steps.', errorCode: 'ai_timeout', errorStatus: 504 } });
  await assert.rejects(wpRecoverRun('rid-err-1', { api, interval: 5, doc: null, win: null }), (e) => {
    assert.match(e.message, /took too long/); assert.equal(e.code, 'ai_timeout'); assert.equal(e.status, 504); return true;
  });
});

test('frontend gives up cleanly when the run never reached the server', async () => {
  const { wpRecoverRun } = loadFrontend();
  let calls = 0;
  const api = async () => { calls++; return { run: null }; };
  const t0 = Date.now();
  await assert.rejects(wpRecoverRun('rid-missing', { api, interval: 5, missingMs: 60, doc: null, win: null, online: () => true }), (e) => e.code === 'run_missing' && /try again/i.test(e.message));
  assert.ok(calls >= 2);
  assert.ok(Date.now() - t0 < 5000);
});

test('frontend stops after the overall recovery limit while the run is still going', async () => {
  const { wpRecoverRun } = loadFrontend();
  const api = async () => ({ run: { status: 'running', steps: [] } });
  await assert.rejects(wpRecoverRun('rid-slow', { api, interval: 5, maxMs: 50, doc: null, win: null }), (e) => e.code === 'recover_timeout');
});

test('unlocking the phone (visibilitychange) polls again straight away', async () => {
  const { wpRecoverRun } = loadFrontend();
  const listeners = {};
  const doc = { visibilityState: 'hidden', addEventListener: (k, f) => { listeners[k] = f; }, removeEventListener: (k) => { delete listeners[k]; } };
  let n = 0;
  const api = async () => { n++; return n >= 2 ? { run: { status: 'done', result: { answer: 'ok' } } } : { run: { status: 'running' } }; };
  const p = wpRecoverRun('rid-vis', { api, interval: 60000, doc, win: null });
  await new Promise((z) => setTimeout(z, 30));
  assert.equal(n, 1);
  doc.visibilityState = 'visible'; listeners.visibilitychange();
  const out = await p;
  assert.equal(out.answer, 'ok');
  assert.equal(listeners.visibilitychange, undefined, 'listener removed');
});

test('the chat send path uses recovery only for network drops and renders the recovered reply normally', () => {
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /try\{r=await SYNC\.api\('\/api\/workplace\/chat',\{run_id:rid/);
  assert.match(html, /if\(ctl\.signal\.aborted\|\|!wpIsNetworkDrop\(e\)\)throw e;/);
  assert.match(html, /r=await wpRecoverRun\(rid,/);
  const i = html.indexOf('r=await wpRecoverRun(rid,'), j = html.indexOf('if(r&&r.dataRev!=null)', i);
  assert.ok(i > 0 && j > i, 'recovered reply flows into the normal success rendering');
});
