// Small local load test: 10,000 businesses + 40,000 activities in a throwaway schema, then timed API calls.
// Usage: npm run crm:load   (needs the local test database; never touches the real CRM schema)
import { startCrm, CRM_TEST_DB } from '../test/crm-helpers.mjs';
import pg from 'pg';
const N = Number(process.env.N || 10000), REQ = Number(process.env.REQ || 60), CONC = Number(process.env.CONC || 10);
const s = await startCrm({ CRM_RATE_LIMIT: '0' });
try {
  const A = await s.signup('load@example.com');
  await s.call('GET', '/me', undefined, A);
  const db = new pg.Client({ connectionString: CRM_TEST_DB }); await db.connect(); await db.query(`set search_path to ${s.schema}`);
  const t0 = Date.now();
  const ws = (await db.query('select id from workspace limit 1')).rows[0].id;
  const st = (await db.query("select s.id, s.pipeline_id from stage s order by position")).rows;
  await db.query(`insert into business (workspace_id, name, category, city, priority, source)
    select $1, 'Load biz ' || g, (array['Clinics / Dental','Clinics / Skin','Coaches','Salons','Gyms'])[1 + g % 5], (array['Hyderabad','Bengaluru','Pune','Chennai'])[1 + g % 4], (array['High','Medium','Low'])[1 + g % 3], 'load'
    from generate_series(1, $2) g`, [ws, N]);
  await db.query(`insert into handle (workspace_id, business_id, kind, value, norm) select $1, id, 'instagram', '@load' || id, 'load' || id from business where source = 'load'`, [ws]);
  await db.query(`insert into opportunity (workspace_id, business_id, pipeline_id, stage_id) select $1, b.id, $2, ($3::bigint[])[1 + b.id % 9] from business b where b.source = 'load'`, [ws, st[0].pipeline_id, st.map((x) => x.id)]);
  await db.query(`insert into activity (workspace_id, business_id, type, channel, direction, body, at)
    select $1, b.id, (array['warm','dm_first','email_sent','dm_reply'])[1 + k], (array['instagram','instagram','email','instagram'])[1 + k], (array['out','out','out','in'])[1 + k], 'load', now() - ((b.id % 20) || ' days')::interval
    from business b, generate_series(0, 3) k where b.source = 'load' and (k < 3 or b.id % 7 = 0)`, [ws]);
  await db.query('analyze');
  const counts = (await db.query("select (select count(*) from business)::int b, (select count(*) from activity)::int a")).rows[0];
  console.log(`seeded ${counts.b} businesses, ${counts.a} activities in ${Date.now() - t0} ms`);
  await db.end();
  const sl = (await s.call('GET', '/smart-lists', undefined, A)).d[0].id;
  const cases = [['list', '/businesses?limit=50'], ['list filtered', '/businesses?limit=50&category=clinic&city=hyderabad&not_contacted=1'], ['search', '/businesses?q=biz%2077'], ['smart list', `/smart-lists/${sl}/items`], ['smart list counts', '/smart-lists'], ['board', '/board'], ['dashboard', '/dashboard'], ['brief', '/brief'], ['queue dm', '/queue?type=dm&channel=instagram'], ['timeline', '/businesses/5000/timeline']];
  const rows = [];
  for (const [name, path] of cases) {
    const times = []; let fails = 0, next = 0;
    await Promise.all(Array.from({ length: CONC }, async () => { while (next < REQ) { next++; const t = performance.now(); const r = await s.call('GET', path, undefined, A); times.push(performance.now() - t); if (r.status !== 200) fails++; } }));
    times.sort((a, b) => a - b); const pc = (p) => Math.round(times[Math.min(times.length - 1, Math.floor(times.length * p))]);
    rows.push({ name, p50: pc(0.5), p95: pc(0.95), max: Math.round(times[times.length - 1]), fails });
  }
  console.table(rows);
  const slow = rows.filter((r) => r.p95 > 300 || r.fails);
  console.log(slow.length ? 'OVER BUDGET: ' + slow.map((r) => r.name).join(', ') : `all p95 under 300 ms at concurrency ${CONC}`);
  process.exitCode = slow.length ? 1 : 0;
} finally { await s.stop(); }
