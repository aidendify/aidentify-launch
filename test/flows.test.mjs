// End-to-end flows against a real server with mocked outside services (no real AI spend, nothing really sent).
import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.mjs';
import { mockLLM, fakeSMTP } from './mocks.mjs';

const OWNER = 'owner@agency.test', PW = 'Correct-Horse-42!';
const AGENTS = [
  { id: 1, name: 'Social Manager', kind: 'custom', d: 'Writes and schedules social posts.', status: 'active', group: 'Marketing' },
  { id: 2, name: 'Copywriter', kind: 'custom', d: 'Writes email and ad copy.', status: 'active', group: 'Marketing' },
  { id: 3, name: 'Analyst', kind: 'custom', d: 'Reports on campaign numbers.', status: 'active', group: 'Marketing' },
];
const PLAN = { tasks: [
  { title: 'Draft launch copy', body: 'Three subject lines', assignee_id: 2, after: null, research: false },
  { title: 'Schedule posts', body: 'LinkedIn + X', assignee_id: 1, after: 0, research: false },
  { title: 'Report results', body: 'Open rates', assignee_id: 3, after: 1, research: false },
  { title: 'Unknown member', body: 'Should fall back to the lead', assignee_id: 99, after: 2, research: false },
] };

function script(r) {
  if (/Reply with JSON only/.test(r.user + r.system)) return { text: JSON.stringify(PLAN) };
  if (/^You are Copywriter/m.test(r.system)) return { text: 'COPY FROM COPYWRITER' };
  const once = (tool) => (r.lastIsTool ? { text: 'Done, waiting for approval.' } : { tool });
  if (r.user.includes('[[post]]')) return { text: 'tools: ' + r.tools.join(',') };
  if (r.user.includes('[[email]]')) return once({ name: 'send_email', args: { to: 'client@example.com', subject: 'Campaign recap', body: 'Here is the recap.' } });
  if (r.user.includes('[[delegate]]') && r.tools.includes('ask_agent')) return r.lastIsTool ? { text: 'Copywriter answered.' } : { tool: { name: 'ask_agent', args: { agent_id: 2, task: 'Write a subject line' } } };
  return { text: 'OK.' };
}

let llm, smtp, srv, token;
test.before(async () => {
  [llm, smtp] = await Promise.all([mockLLM(script), fakeSMTP()]);
  srv = await startServer({ AI_PROVIDER: 'ollama', OLLAMA_BASE_URL: llm.url, OLLAMA_MODEL: 'mock',
    SMTP_HOST: '127.0.0.1', SMTP_PORT: String(smtp.port), SMTP_SECURE: 'false', SMTP_IGNORE_TLS: 'true' },
  { seed: { ['as_data:' + OWNER]: { rev: 1, agents: AGENTS } } });
});
test.after(async () => { await srv?.stop(); await Promise.all([llm?.close(), smtp?.close()]); });

test('sign-up and login', async () => {
  const weak = await srv.api('/api/auth/signup', { email: OWNER, name: 'Owner', password: 'password1' });
  assert.equal(weak.status, 400);
  const s = await srv.api('/api/auth/signup', { email: OWNER, name: 'Owner', password: PW });
  assert.equal(s.status, 200); assert.ok(s.d.token);
  assert.equal((await srv.api('/api/auth/signup', { email: OWNER, name: 'Owner', password: PW })).status, 409);
  assert.equal((await srv.api('/api/auth/login', { email: OWNER, password: 'wrong-password-1' })).status, 401);
  const l = await srv.api('/api/auth/login', { email: OWNER, password: PW });
  assert.equal(l.status, 200); token = l.d.token;
  const me = await srv.api('/api/auth/me', undefined, token);
  assert.equal(me.status, 200); assert.equal(me.d.user.email, OWNER);
});

test('connectors: saved credential is encrypted and masked; Buffer is gone', async () => {
  assert.equal((await srv.api('/api/connectors/key', { c: 'buffer', fields: { key: 'buf_test_key_123456' } }, token)).status, 400, 'Buffer is no longer a connector');
  const PASS = 'abcdabcdabcdabcd';
  const g = await srv.api('/api/connectors/key', { c: 'gmail', fields: { user: 'sender@agency.test', pass: PASS } }, token);
  assert.equal(g.status, 200, JSON.stringify(g.d));
  const list = await srv.api('/api/connectors', undefined, token);
  assert.ok(!JSON.stringify(list.d).includes(PASS), 'the secret never comes back');
  assert.ok(!JSON.stringify(list.d).includes('"buffer"'), 'Buffer is not listed');
  const fs = await import('node:fs'); const path = await import('node:path');
  await new Promise((x) => setTimeout(x, 300));
  const raw = fs.readFileSync(path.join(srv.dir, 'data', 'kv.json'), 'utf8');
  assert.ok(raw.includes('as_conn:' + OWNER)); assert.ok(!raw.includes(PASS), 'stored sealed, not in plain text');
});

const chat = (message, agent_id = 1) => srv.api('/api/workplace/chat', { message, ...(agent_id == null ? {} : { agent_id }) }, token);
const pending = async (aid) => (await srv.api('/api/agents/state?aid=' + aid, undefined, token)).d.approvals;

test('social posting no longer goes through Buffer: no Buffer tools are offered', async () => {
  const r = await chat('[[post]] share the guide');
  assert.equal(r.status, 200, JSON.stringify(r.d));
  assert.ok(!/\bsocial_post\b|social_accounts/.test(r.d.answer), r.d.answer); // Buffer's tools; publish_social_post is the app's own
  assert.equal((r.d.approvals || []).length, 0);
});

test('approval-first: email waits; reject stops; approve sends', async () => {
  const c1 = await chat('[[email]] send the recap');
  const a1 = c1.d.approvals[0]; assert.equal(a1.kind, 'email'); assert.equal(smtp.mails.length, 0);
  await srv.api('/api/agents/approval', { id: a1.id, decision: 'reject' }, token); assert.equal(smtp.mails.length, 0);
  const a2 = (await chat('[[email]] send it now')).d.approvals[0];
  const ok = await srv.api('/api/agents/approval', { id: a2.id, decision: 'approve' }, token);
  assert.equal(ok.d.approval.status, 'done', JSON.stringify(ok.d));
  assert.equal(smtp.mails.length, 1); assert.deepEqual(smtp.mails[0].to, ['client@example.com']);
  assert.match(smtp.mails[0].data, /Campaign recap/);
});

test('Chief of Staff delegates to the right agent (mocked LLM)', async () => {
  const r = await chat('[[delegate]] get me a subject line', null);
  assert.equal(r.status, 200, JSON.stringify(r.d));
  // the scope rule (CHIEF-1.1) is the first block of every prompt, so look for the agent's own line, not the start of the prompt
  assert.ok(llm.calls.some((c) => /^You are Copywriter/m.test(c.system)), 'the Copywriter agent was run');
  assert.ok(!llm.calls.some((c) => /^You are Analyst/m.test(c.system)), 'not the wrong agent');
});

test('group lead plans a goal into board tasks assigned to the right members', async () => {
  const g = await srv.api('/api/groups', undefined, token);
  const grp = g.d.groups.find((x) => x.name === 'Marketing'); assert.ok(grp);
  const r = await srv.api('/api/groups/goal', { gid: grp.id, goal: 'Launch the spring email campaign' }, token);
  assert.equal(r.status, 200, JSON.stringify(r.d));
  assert.deepEqual(r.d.tasks.map((t) => t.aid), [2, 1, 3, grp.lead]);
  assert.equal(r.d.tasks[1].after, r.d.tasks[0].id); assert.equal(r.d.tasks[2].after, r.d.tasks[1].id);
  const board = (await srv.api('/api/groups', undefined, token)).d.board;
  assert.ok(board.some((t) => t.id === r.d.parent.id && /Goal:/.test(t.title)));
});

test('real AI providers were never called', () => {
  assert.ok(llm.calls.length > 0);
  assert.doesNotMatch(srv.log(), /openrouter\.ai|api\.anthropic/i);
});
