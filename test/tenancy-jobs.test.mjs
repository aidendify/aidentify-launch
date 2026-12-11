// TEN-1.3: background work lists what is due across accounts (system scope), then runs each account's work in that
// account's own tenant scope. A recording store logs the scope of every read and write; every operation on an
// account's row must have run as exactly that account.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { systemStore, ownerOf } from '../lib/tenancy.js';

process.env.OUTREACH_BOUNCE_SCAN = 'off';
const A = 'alice@biz.test', B = 'bob@shop.test';

function recordingStore(seed) {
  const m = new Map(Object.entries(seed).map(([k, v]) => [k, { k, v: typeof v === 'string' ? v : JSON.stringify(v), at: 1 }]));
  const log = [];
  const ops = (ctx) => {
    const note = (op, k) => log.push({ op, k, scope: ctx ? ctx.scope : 'none', email: ctx && ctx.email });
    return {
      kind: 'file',
      async get(k) { note('get', k); return m.get(k) || null; },
      async put(k, v, at) { note('put', k); if (v == null) m.delete(k); else m.set(k, { k, v, at }); },
      async del(k) { note('del', k); m.delete(k); },
      async getMany(keys) { keys.forEach((k) => note('get', k)); return keys.map((k) => m.get(k)).filter(Boolean); },
      async delMany(keys) { keys.forEach((k) => note('del', k)); keys.forEach((k) => m.delete(k)); },
      async listPrefix(p) { note('list', p); return [...m.values()].filter((r) => r.k.startsWith(p)); },
      async update(k, fn) { note('put', k); const next = await fn(m.get(k)?.v ?? null); if (next !== undefined) m.set(k, { k, v: next, at: 2 }); return next; },
      async all() { note('all', '*'); return [...m.values()]; },
      async lock() { return async () => {}; },
    };
  };
  return { ...ops(null), bindable: true, bind: (ctx) => ops(ctx), log, m };
}

// every read or write of an account's row ran as that account; and each account's work really ran
function assertPerTenant(log, accounts) {
  const tenantOps = log.filter((x) => x.op !== 'list' && x.op !== 'all' && !ownerOf(x.k).system);
  for (const x of tenantOps) {
    const owner = ownerOf(x.k).owner;
    assert.equal(x.scope, 'tenant', `${x.op} ${x.k} ran in ${x.scope} scope, not as its account`);
    assert.equal(x.email, owner, `${x.op} ${x.k} ran as ${x.email}`);
  }
  for (const e of accounts) assert.ok(tenantOps.some((x) => x.email === e), 'work ran for ' + e);
}

test('workflows: each account\'s due work runs as that account', async () => {
  const { runDueWorkflows } = await import('../lib/workflows.js');
  const rec = recordingStore({ ['as_wf:' + A]: [], ['as_wf:' + B]: [] });
  await runDueWorkflows({ st: systemStore(rec, 'test'), now: Date.now() });
  assertPerTenant(rec.log, [A, B]);
});

test('weekly review (Chief of Staff): each customer is reviewed in its own scope', async () => {
  const { runDueCos } = await import('../lib/cos.js');
  const rec = recordingStore({ as_users: { [A]: { role: 'customer' }, [B]: { role: 'customer' } } });
  await runDueCos({ st: systemStore(rec, 'test'), now: Date.now() });
  assertPerTenant(rec.log, [A, B]);
});

test('outreach: a running campaign is handled as its own account', async () => {
  const { outreachTick } = await import('../lib/outreach.js');
  const camp = (id) => ({ id, status: 'running', rows: [], createdAt: 1, audit: [] });
  const rec = recordingStore({ ['as_outc:' + A + ':c1']: camp('c1'), ['as_outc:' + B + ':c2']: camp('c2') });
  await outreachTick({ st: systemStore(rec, 'test'), secret: 'x'.repeat(32), now: Date.now() });
  assertPerTenant(rec.log, [A, B]);
});

test('boards: interrupted tasks are reset per account', async () => {
  const { resetInterrupted } = await import('../lib/groups.js');
  const task = { id: 't1', status: 'running', gid: 'g', at: 1 };
  const rec = recordingStore({ ['as_board:' + A]: [task], ['as_board:' + B]: [task] });
  await resetInterrupted(systemStore(rec, 'test'));
  assertPerTenant(rec.log, [A, B]);
  assert.equal(JSON.parse(rec.m.get('as_board:' + A).v)[0].status, 'todo');
});
