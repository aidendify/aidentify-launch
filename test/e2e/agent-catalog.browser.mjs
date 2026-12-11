// Browser check of the Agent catalog (CAT-1). Not part of `npm test`: needs Playwright and an installed Edge (channel: msedge).
//   node test/e2e/agent-catalog.browser.mjs
// Starts its own server with a temp data dir, then drives the real Chief workplace (/app): create an agent, find it in the catalog by
// clicking through the user menu, delete it (it stays), reload, add it back, remove it, add a built-in, and check Chief's reuse
// (bpDesign is replaced by a counter: an exact saved name = 0 design calls). Exit code 1 on any FAIL.
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const U = (p) => pathToFileURL(path.join(ROOT, p)).href;
const { startServer } = await import(U('test/helpers.mjs'));
const { chromium } = await import(U('node_modules/playwright/index.mjs'));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-catalog-shots-')); // screenshots go here
console.log('screenshots:', dir);

const srv = await startServer({ RATE_LIMIT: 'off' });
const errors = [];
let browser;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
try {
  const s = await srv.api('/api/auth/signup', { email: 'owner@mybiz.test', name: 'Owner', password: 'Correct-Horse-42!' });
  const token = s.d.token;
  await fetch(srv.base + '/api/kv', { method: 'PUT', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token }, body: JSON.stringify({ k: 'as_data:owner@mybiz.test', v: JSON.stringify({ agents: [], feed: [], tasks: [], nid: 4, wp: { convs: [], cur: null, profile: { business: 'Acme Plumbing' } } }) }) });
  browser = await chromium.launch({ channel: 'msedge' });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  page.on('dialog', (d) => d.accept());
  page.on('response', (r) => { if (r.status() >= 400) console.log('HTTP', r.status(), r.url()); });
  await page.addInitScript((a) => { localStorage.setItem('as_tok', a.t); localStorage.setItem('as_session', a.e); }, { t: token, e: 'owner@mybiz.test' });
  await page.goto(srv.base + '/app');
  await page.waitForFunction(() => typeof user !== 'undefined' && user && typeof AgentCatalog !== 'undefined', null, { timeout: 20000 });
  await page.waitForTimeout(1500);
  const tabs = await page.evaluate(() => tabsFor().map((t) => t[0]));
  ok(tabs.indexOf('Agent catalog') === tabs.indexOf('Agents') + 1, 'tab sits right after Agents: ' + tabs.slice(0, 6).join(' | '));
  const side = await page.evaluate(() => sideTabs().map((t) => t[0]));
  ok(side.includes('Agent catalog'), 'tab is in the sidebar: ' + side.join(' | '));


  // a customer has no sidebar: reach the tab by clicking through My Workplace's user menu, the way a person does
  await page.evaluate(() => go('My Workplace'));
  await page.waitForSelector('.wp-user');
  await page.click('.wp-user');
  await page.click('[data-act="wpUmGo"][data-go="Agent catalog"]');
  await page.waitForSelector('text=Every agent you create is saved here');
  ok(await page.evaluate(() => tab === 'Agent catalog'), 'reached the Agent catalog by clicking My Workplace > user menu > Agent catalog');
  await page.evaluate(() => go('Agent catalog'));
  await page.waitForSelector('text=Agents you create appear here');
  await page.screenshot({ path: dir + '/cat-1-empty.png' });
  ok(true, 'empty state shown');

  // create an agent through the real form
  await page.evaluate(() => go('Agents'));
  await page.click('#otherView [data-act="newAgent"]');
  await page.fill('#mf input[name="n"]', 'Invoice Chaser Agent');
  await page.fill('#mf textarea[name="d"]', 'Reminds customers about unpaid invoices');
  await page.click('#mf .acts .btn.dk');
  await page.waitForTimeout(800);
  await page.evaluate(() => go('Agent catalog'));
  await page.waitForSelector('li:has-text("Invoice Chaser Agent")');
  let row = await page.textContent('li:has-text("Invoice Chaser Agent")');
  ok(/On your team/.test(row), 'new agent appears as On your team: ' + row.replace(/\s+/g, ' ').slice(0, 140));
  await page.screenshot({ path: dir + '/cat-2-on-team.png' });

  // delete it from the Agents tab; the dialog says the design stays
  await page.evaluate(() => go('Agents'));
  await page.click('#otherView [data-menu]');
  await page.click('#otherView [data-act="del"]');
  const dlg = await page.textContent('#cfm');
  ok(/Its design stays in your Agent catalog/.test(dlg), 'delete dialog says the design stays');
  await page.click('#cfmOk');
  await page.waitForTimeout(500);
  ok(await page.evaluate(() => agents.every((a) => a.name !== 'Invoice Chaser Agent')), 'agent is gone from the team');
  await page.evaluate(() => go('Agent catalog'));
  row = await page.textContent('li:has-text("Invoice Chaser Agent")');
  ok(/Not on your team/.test(row) && /Add to my team/.test(row) && /Remove from catalog/.test(row), 'deleted agent stays as Not on your team with Add / Remove');
  await page.screenshot({ path: dir + '/cat-3-saved.png' });

  // survives a reload (saved on the server)
  await page.reload();
  await page.waitForFunction(() => typeof user !== 'undefined' && user && typeof AgentCatalog !== 'undefined');
  await page.waitForTimeout(1500);
  ok(await page.evaluate(() => catalog.some((t) => t.name === 'Invoice Chaser Agent')), 'template survives a reload');

  // add it back (no AI design step), then check the count and reuse counter
  await page.evaluate(() => go('Agent catalog'));
  await page.click('li:has-text("Invoice Chaser Agent") [data-act="catAdd"]');
  await page.waitForTimeout(800);
  const back = await page.evaluate(() => { const a = agents.find((x) => x.name === 'Invoice Chaser Agent'); return a && { catId: a.catId, kb: (a.kb || []).length, custom: a.custom, uses: catalog.find((t) => t.id === a.catId).uses }; });
  ok(back && back.custom && back.catId && back.uses === 1, 'Add to my team brings it back, marked reused once: ' + JSON.stringify(back));
  row = await page.textContent('li:has-text("Invoice Chaser Agent")');
  ok(/On your team/.test(row) && /reused 1/.test(row) && !/Remove from catalog/.test(row), 'row shows On your team, reused 1x, no Remove button');

  // remove a saved one: delete again, then Remove from catalog
  await page.evaluate(() => { const a = agents.find((x) => x.name === 'Invoice Chaser Agent'); agents = agents.filter((x) => x !== a); saveData(); go('Agent catalog'); });
  await page.click('li:has-text("Invoice Chaser Agent") [data-act="catRm"]');
  await page.click('#cfmOk');
  await page.waitForTimeout(500);
  ok(await page.evaluate(() => !catalog.some((t) => t.name === 'Invoice Chaser Agent')), 'Remove from catalog removes the template');

  // a built-in type
  const before = await page.evaluate(() => agents.length);
  await page.click('[data-act="catBuiltin"] >> nth=0');
  await page.waitForTimeout(500);
  ok(await page.evaluate((n) => agents.length === n + 1, before), 'a built-in type is added to the team');
  await page.screenshot({ path: dir + '/cat-4-builtin.png' });
  const html = await page.content();
  ok(!/undefined|\[object/.test(await page.textContent('#otherView')), 'no "undefined" or [object] text in the tab');
  // ---- Chief reuse ----
  const r = await page.evaluate(async () => {
    const out = {}; let designs = 0;
    window.bpDesign = async () => { designs++; return { bp: { app: 'Designed app', entities: [{ key: 'item', name: 'Item', plural: 'Items', title: ['title'], statuses: ['Open'], fields: [{ k: 'title', label: 'Title', type: 'text', req: true }] }], rules: [] }, docs: [['Playbook', 'x'.repeat(40)]], name: 'Designed Agent', label: 'L', d: 'Designed', kind: 'app' }; };
    const bp = { app: 'Invoices', entities: [{ key: 'invoice', name: 'Invoice', plural: 'Invoices', title: ['client'], statuses: ['Open', 'Paid'], fields: [{ k: 'client', label: 'Client', type: 'text', req: true }] }], rules: [{ title: 'Chase', text: 'Remind after 7 days.' }] };
    const t = AgentCatalog.templateFrom({ name: 'Invoice Chaser Agent', label: 'Money', kind: 'app', d: 'Reminds customers about unpaid invoices', bp }, 'chief');
    catalog = [t, AgentCatalog.templateFrom({ name: 'Booking Helper', kind: 'research', d: 'Handles bookings' }, 'you')];
    const REQ = 'Chase every unpaid invoice weekly and keep a record of the replies from each client.';
    // 1. exact name in the catalog: reused, no design step
    const x1 = chiefCreate({ name: 'Invoice Chaser', requirements: REQ });
    const a1 = agents.find((a) => a.catId === t.id);
    out.reuse = { designs, card: x1.t, pending: !!x1.pending, err: x1.err || '', agent: a1 && { name: a1.name, kb: a1.kb.length, hasBp: !!(a1.bp && a1.bp.entities.length), db: Object.keys(a1.db || {}).length, recs: (a1.recs || []).length }, uses: catalog.find((c) => c.id === t.id).uses };
    // 2. the same name again: already on the team
    out.again = chiefCreate({ name: 'Invoice Chaser', requirements: REQ }).err;
    // 3. a name that is not in the catalog: designed once
    const x3 = chiefCreate({ name: 'Wedding Planner Agent', requirements: REQ });
    await new Promise((r) => setTimeout(r, 600));
    out.freshSource = (catalog.find((c) => c.name === 'Wedding Planner Agent') || {}).source;
    out.fresh = { designs, pending: !!x3.pending, made: agents.some((a) => a.name === 'Wedding Planner Agent') };
    // 4. Chief.use_catalog: a vague name finds the saved one; a built-in works; an unknown one says so
    const u1 = chiefUse({ agent: 'booking' }), u2 = chiefUse({ agent: 'Nudge Agent' }), u3 = chiefUse({ agent: 'Space Rocket' }), u4 = chiefUse({ agent: 'Booking Helper' });
    out.use = { u1: u1.t || u1.err, u2: u2.t || u2.err, u3: u3.err, u4: u4.err, designs };
    // 5. the prompt lists the catalog and the action; only what is NOT on the team is offered
    catalog = catalog.concat([AgentCatalog.templateFrom({ name: 'Supplier Tracker', kind: 'app', d: 'Tracks supplier orders', bp }, 'you')]);
    const p = appSpecAll();
    out.prompt = { hasAction: p.includes('Chief.use_catalog'), hasHeader: p.includes('AGENT CATALOG'), offersSaved: p.includes('Supplier Tracker: Tracks supplier orders'), hidesOnTeam: !/Saved:[^.]*Invoice Chaser/.test(p), checkFirst: p.indexOf('BEFORE creating an agent') < p.indexOf('Create a new agent only when') };
    // 6. the action goes through appRun like Chief's real replies
    const res = appRun(null, [{ op: 'Chief.use_catalog', args: { agent: 'Supplier Tracker' } }]);
    out.run = res[0].t || res[0].err;
    return out;
  });
  console.log(JSON.stringify(r, null, 1));
  ok(r.reuse.designs === 0 && !r.reuse.pending && /Added from your Agent catalog/.test(r.reuse.card), 'exact name: reused with zero design calls');
  ok(r.reuse.agent && r.reuse.agent.hasBp && r.reuse.agent.kb === 0 && r.reuse.agent.db === 0 && r.reuse.agent.recs === 0 && r.reuse.uses === 1, 'reused agent has the saved design, no knowledge, no records; template counted once');
  ok(/already exists/.test(r.again), 'asking again is refused: ' + r.again);
  ok(r.fresh.designs === 1 && r.fresh.pending && r.fresh.made, 'a name not in the catalog is designed (1 call)');
  ok(r.freshSource === 'chief', 'an agent Chief designed is saved as Built by Chief: ' + r.freshSource);
  ok(/Added from your Agent catalog: Booking Helper/.test(r.use.u1), 'use_catalog finds a saved template from a vague name');
  ok(/Added built-in agent: Nudge Agent/.test(r.use.u2), 'use_catalog adds a built-in type');
  ok(/Nothing called/.test(r.use.u3) && /already on your team/.test(r.use.u4) && r.use.designs === 1, 'unknown name refused, repeat refused, still only 1 design call');
  ok(Object.values(r.prompt).every(Boolean), 'prompt lists the catalog, the action, only off-team entries, and says to check first');
  ok(/Added from your Agent catalog: Supplier Tracker/.test(r.run), 'the action runs through appRun');
  await page.evaluate(() => go('Agent catalog'));
  await page.screenshot({ path: dir + '/cat-5-after-chief.png' });
} catch (e) {
  console.log('ERROR', e.message); process.exitCode = 1;
} finally {
  console.log('PAGE ERRORS:', errors.length ? errors.join('\n') : 'none');
  if (browser) await browser.close();
  await srv.stop();
}
