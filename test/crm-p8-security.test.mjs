// CRM P8: access rules on every route (signed out, read key, write key, other workspace), input fuzzing never
// gives a 500, and rate limits.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startCrm, crmDbUp } from './crm-helpers.mjs';
import { routeTable } from '../lib/crm/index.js';
const skip = (await crmDbUp()) ? false : 'no CRM test database';
const RANK = { read: 1, write: 2, admin: 3 };

test('authz on every route, cross-workspace isolation, fuzzing', { skip, timeout: 240000 }, async () => {
  const s = await startCrm();
  try {
    const routes = (await routeTable()).filter((r) => !r.public);
    assert.ok(routes.length >= 80, 'route table loaded: ' + routes.length);
    const A = await s.signup('sec-a@example.com'), B = await s.signup('sec-b@example.com'), C = await s.signup('sec-c@example.com');
    const MARK = 'TenantAOnlyMarker';
    // workspace A objects
    const bid0 = (await s.call('POST', '/businesses', { name: MARK + ' Clinic', handles: [{ kind: 'email', value: 'a@tenanta.example' }, { kind: 'instagram', value: '@tenanta' }, { kind: 'whatsapp', value: '9848055555' }] }, A)).d.id;
    await s.call('POST', `/businesses/${bid0}/contacts`, { name: MARK + ' Dr' }, A);
    const biz = (await s.call('GET', '/businesses/' + bid0, undefined, A)).d;
    const ids = { businesses: biz.id, handles: biz.handles[0].id, contacts: biz.contacts[0].id, opportunities: biz.opportunity.id };
    ids.fields = (await s.call('POST', '/fields', { key: 'secret_field', label: MARK }, A)).d.id;
    ids.pipelines = (await s.call('GET', '/pipelines', undefined, A)).d[0].id;
    ids['smart-lists'] = (await s.call('POST', '/smart-lists', { name: MARK, filters: { q: 'x' } }, A)).d.id;
    ids.tasks = (await s.call('POST', '/tasks', { business_id: biz.id, title: MARK }, A)).d.id;
    ids.drafts = (await s.call('POST', '/drafts', { business_id: biz.id, channel: 'email', subject: MARK, body: MARK }, A)).d.id;
    ids.sequences = (await s.call('GET', '/sequences', undefined, A)).d[0].id;
    ids.threads = (await s.call('POST', '/messages', { business_id: biz.id, channel: 'instagram', body: MARK, external_id: 'sec1' }, A)).d.thread_id;
    ids.calendars = (await s.call('POST', '/calendars', { slug: 'sec-cal', name: MARK, days: [0, 1, 2, 3, 4, 5, 6], min_notice_h: 0 }, A)).d.id;
    const date = new Date(Date.now() + 2 * 864e5 + 330 * 6e4).toISOString().slice(0, 10);
    const slot = (await s.call('GET', `/public/book/sec-cal?date=${date}`)).d.slots[0].start;
    ids.bookings = (await s.call('POST', '/public/book/sec-cal', { start: slot, name: MARK, email: 'bk@tenanta.example' })).d.booking_id;
    ids.forms = (await s.call('POST', '/forms', { slug: 'sec-form', name: MARK, fields: [{ key: 'name' }, { key: 'email' }] }, A)).d.id;
    ids.webhooks = (await s.call('POST', '/webhooks', { url: 'http://127.0.0.1:9/x', events: ['test'] }, A)).d.id;
    ids.keys = (await s.call('POST', '/keys', { name: 'k', scope: 'read' }, A)).d.id;
    const keyOf = async (scope) => (await s.call('POST', '/keys', { name: scope, scope }, A)).d.key;
    const K = { read: await keyOf('read'), write: await keyOf('write'), admin: await keyOf('admin') };
    const fill = (r, idv) => { const seg = r.path.split('/')[1]; return r.path.replace(':p', r.keys[0] === 'email' ? 'sec-a@example.com' : String(idv ?? ids[seg] ?? 1)); };
    const bodyFor = { POST: {}, PATCH: {}, PUT: {} };
    const problems = [];
    for (const r of routes) {
      const p = fill(r), body = bodyFor[r.method];
      // 1. signed out
      const out = await s.call(r.method, p, body);
      if (out.status !== 401) problems.push(`${r.method} ${r.path} signed out -> ${out.status}`);
      // 2. bad key
      const bad = await s.call(r.method, p, body, 'crmk_deadbeef_nope');
      if (bad.status !== 401) problems.push(`${r.method} ${r.path} bad key -> ${bad.status}`);
      // 3. keys below the needed scope, and keys on session-only routes
      for (const sc of ['read', 'write', 'admin']) {
        const should403 = r.session || RANK[sc] < RANK[r.scope];
        if (!should403) continue;
        const res = await s.call(r.method, p, body, K[sc]);
        if (res.status !== 403) problems.push(`${r.method} ${r.path} ${sc} key -> ${res.status}`);
      }
      // 4. another workspace's owner using workspace A's ids: never a success that touches or shows A's data
      if (r.keys.length || r.method !== 'GET') {
        const res = await s.call(r.method, p, r.method === 'GET' || r.method === 'DELETE' ? undefined : { business_id: biz.id, from_id: biz.id, sequence_id: ids.sequences, stage_id: 1, title: 'x', body: 'x', name: 'x', decision: 'approve', add: ['x'], kind: 'note', value: 'x', channel: 'email', type: 'note' }, B);
        const leaked = JSON.stringify(res.d || '').includes(MARK);
        if (leaked) problems.push(`${r.method} ${r.path} cross-workspace leaked A data (${res.status})`);
        if (r.keys.length && r.keys[0] !== 'email' && res.status >= 200 && res.status < 300 && !/submissions|deliveries/.test(r.path)) problems.push(`${r.method} ${r.path} cross-workspace -> ${res.status}`);
      }
    }
    assert.deepEqual(problems, []);
    console.log(`authz: ${routes.length} routes checked`);
    // A's data is intact after B's attempts
    const after = (await s.call('GET', '/businesses/' + biz.id, undefined, A)).d;
    assert.equal(after.name, MARK + ' Clinic'); assert.equal(after.handles.length, 3); assert.deepEqual(after.tags, []);
    assert.equal((await s.call('GET', '/drafts', undefined, A)).d[0].status, 'pending');
    assert.equal((await s.call('GET', '/members', undefined, A)).d.length, 1);
    // read key can read, write key can write, admin key can do admin but not session-only routes
    assert.equal((await s.call('GET', '/businesses', undefined, K.read)).status, 200);
    assert.equal((await s.call('POST', '/businesses', { name: 'By key' }, K.write)).status, 200);
    assert.equal((await s.call('POST', '/fields', { key: 'k2' }, K.admin)).status, 200);
    assert.equal((await s.call('POST', '/keys', { name: 'x' }, K.admin)).status, 403);
    // revoked key stops working
    const kid = (await s.call('GET', '/keys', undefined, A)).d.find((k) => k.name === 'read').id;
    await s.call('DELETE', '/keys/' + kid, undefined, A);
    assert.equal((await s.call('GET', '/businesses', undefined, K.read)).status, 401);
    // 5. fuzzing: odd bodies, odd ids, odd query strings: always 4xx, never 500 (workspace C)
    const weird = [[], 'null', '"str"', '{bad json', { name: { $ne: 1 } }, { name: 'x'.repeat(100000) }, { id: "1; drop table business;--", name: "' or 1=1 --", business_id: '1 or 1=1', limit: -5, at: 'not a date', due_at: '2026-99-99', handles: 'x', tags: [{}], filters: [], stages: 'x', steps: [{}], messages: [{}], caps: { instagram: -1 }, events: ['*', 1], fields: [{ key: '__proto__' }], start: 'x', url: 'file:///etc/passwd', business_id: 9e99 }, { business_id: -1, channel: 'carrier-pigeon', type: 'hack', decision: 'maybe', kind: 'x', scope: 'root', validity: 'x', provider: 'x' }];
    const oddIds = ['abc', '-1', '99999999999999999999', '1.5', '%27%20or%201%3D1'];
    const five = []; let fuzzed = 0;
    for (const r of routes) {
      const targets = r.keys.length ? oddIds.map((x) => fill(r, x)) : [fill(r)];
      for (const p of targets) {
        const qs = r.method === 'GET' ? '?limit=abc&offset=-1&days=9999&view=zzz&type=zzz&sort=zzz&status=zzz&q=%27&city=' + encodeURIComponent("'; select 1;--") + '&warmed_days=x&created_after=x&date=2026-13-45&now=garbage' : '';
        if (r.method === 'GET' || r.method === 'DELETE') { const res = await s.call(r.method, p + qs, undefined, C); fuzzed++; if (res.status >= 500) five.push(`${r.method} ${p}${qs ? ' (odd query)' : ''} -> ${res.status} ${JSON.stringify(res.d)}`); continue; }
        for (const w of weird) { const res = await s.call(r.method, p, w, C); fuzzed++; if (res.status >= 500) five.push(`${r.method} ${p} ${JSON.stringify(w).slice(0, 60)} -> ${res.status} ${JSON.stringify(res.d)}`); }
      }
    }
    assert.deepEqual(five, []);
    console.log(`fuzz: ${fuzzed} requests, 0 server errors`); assert.ok(fuzzed > 500);
    // public routes fuzzed too
    for (const w of weird) for (const p of ['/public/book/sec-cal', '/public/forms/sec-form', '/public/book/nope']) { const res = await s.call('POST', p, w); assert.ok(res.status < 500, `${p} ${JSON.stringify(w).slice(0, 50)} -> ${res.status}`); }
    // errors never echo stack traces or SQL
    const e = await s.call('GET', '/businesses?created_after=zzz', undefined, A); assert.ok(e.status === 400 && !/select|stack|at /i.test(e.d.message), JSON.stringify(e.d));
  } finally { await s.stop(); }
});

test('rate limits per principal and per IP on public routes', { skip, timeout: 60000 }, async () => {
  const s = await startCrm({ CRM_RATE_LIMIT: '5', CRM_PUBLIC_RATE_LIMIT: '3' });
  try {
    const A = await s.signup('rl@example.com');
    const codes = []; for (let i = 0; i < 7; i++) codes.push((await s.call('GET', '/caps', undefined, A)).status);
    assert.deepEqual(codes, [200, 200, 200, 200, 200, 429, 429]);
    const r = await s.call('GET', '/caps', undefined, A); assert.equal(r.d.error, 'rate_limited'); assert.ok(r.d.retryAfter > 0);
    const pub = []; for (let i = 0; i < 5; i++) pub.push((await s.call('GET', '/public/forms/none')).status);
    assert.deepEqual(pub, [404, 404, 404, 429, 429]);
  } finally { await s.stop(); }
});
