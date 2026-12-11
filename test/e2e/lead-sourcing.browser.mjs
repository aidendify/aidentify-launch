// Browser check of the Lead sourcing tab (LSR-1.3). Not part of `npm test`: needs Playwright and an installed Edge (channel: msedge).
//   node test/e2e/lead-sourcing.browser.mjs
// Real server, real page. The web is replaced by LEADSRC_STUB (honoured only with the mock AI): three fixed business sites. Exit code 1 on any FAIL.
import { pathToFileURL, fileURLToPath } from 'node:url';
import path from 'node:path';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const U = (p) => pathToFileURL(path.join(ROOT, p)).href;
const { startServer } = await import(U('test/helpers.mjs'));
const { chromium } = await import(U('node_modules/playwright/index.mjs'));

const site = (name, tel, mail) => `<html><head><title>${name}</title></head><body>${tel ? `<a href="tel:${tel}">call</a>` : ''}${mail ? `<a href="mailto:${mail}">mail</a>` : ''}</body></html>`;
const PAGES = {
  'https://alpha.test/': site('Alpha Dental', '+919811100001', 'hello@alpha.test'),
  'https://beta.test/': site('Beta Dental', '+919811100002', ''),
  'https://gamma.test/': site('Gamma Dental', '', 'gamma@gamma.test'),
};
const STUB = JSON.stringify({ results: Object.keys(PAGES).map((url) => ({ url, title: url })), pages: PAGES });
const shots = process.env.CLAUDE_JOB_DIR ? process.env.CLAUDE_JOB_DIR + '/tmp' : '.';
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };

const srv = await startServer({ RATE_LIMIT: 'off', AI_PROVIDER: 'mock', AI_MOCK: 'on', LEADSRC_STUB: STUB, LEADSRC_MONTHLY: '3', LEADSRC_PER_DAY: '5' });
const errors = []; let browser;
try {
  const token = (await srv.api('/api/auth/signup', { email: 'ls@mybiz.test', name: 'Lee', password: 'Correct-Horse-42!' })).d.token;
  await fetch(srv.base + '/api/kv', { method: 'PUT', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token }, body: JSON.stringify({ k: 'as_data:ls@mybiz.test', v: JSON.stringify({ agents: [], feed: [], tasks: [], nid: 4, wp: { convs: [], cur: null, profile: { business: 'Acme Dental Supplies' } } }) }) });
  browser = await chromium.launch({ channel: 'msedge' });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon.ico/.test(m.location().url || '')) errors.push('console: ' + m.text() + ' @ ' + (m.location() && m.location().url)); });
  page.on('response', (r) => { if (r.status() >= 400) console.log('HTTP', r.status(), r.url()); });
  await page.addInitScript((a) => { localStorage.setItem('as_tok', a.t); localStorage.setItem('as_session', a.e); }, { t: token, e: 'ls@mybiz.test' });
  await page.goto(srv.base + '/app');
  await page.waitForFunction(() => typeof user !== 'undefined' && user && typeof lsrcHtml === 'function', null, { timeout: 20000 });
  await page.waitForTimeout(1200);

  const tabs = await page.evaluate(() => tabsFor().map((t) => t[0]));
  ok(tabs.indexOf('Lead sourcing') === tabs.indexOf('Agent catalog') + 1, 'tab sits right after Agent catalog: ' + tabs.slice(0, 6).join(' | '));
  ok((await page.evaluate(() => sideTabs().map((t) => t[0]))).includes('Lead sourcing'), 'tab is in the sidebar');

  await page.evaluate(() => go('Lead sourcing'));
  await page.waitForSelector('text=No leads yet');
  let body = await page.textContent('#otherView');
  ok(/0 of 3 leads used this month/.test(body) && /Up to 25 leads per search/.test(body) && /0 of 5 searches today/.test(body), 'empty state shows the meter and the limits: ' + body.replace(/\s+/g, ' ').slice(0, 200));
  await page.screenshot({ path: shots + '/ls-1-empty.png' });

  // too short a request is refused in the page, not sent
  await page.click('[data-act="lsrcGo"]');
  ok(!(await page.evaluate(() => lsrc.running)) && !(await page.evaluate(() => lsrc.jobs.length)), 'an empty request does not start a search');

  await page.fill('#lsWhat', 'dental clinics'); await page.fill('#lsWhere', 'Pune'); await page.selectOption('#lsLimit', '25');
  await page.click('[data-act="lsrcGo"]');
  await page.waitForSelector('#otherView tbody tr', { timeout: 20000 });
  await page.waitForFunction(() => !lsrc.running);
  const rows = await page.$$eval('#otherView tbody tr', (r) => r.map((x) => x.innerText.replace(/\s+/g, ' ').trim()));
  ok(rows.length === 3, 'three leads found: ' + JSON.stringify(rows));
  ok(rows.some((r) => /Alpha Dental/.test(r) && /hello@alpha\.test/.test(r) && /\+919811100001/.test(r)), 'a row shows name, email and phone');
  ok(rows.some((r) => /Beta Dental/.test(r) && /none found/.test(r)), 'a missing detail says "none found"');
  const src = await page.$$eval('#otherView tbody a[href^="https://alpha.test"]', (a) => a.map((x) => [x.getAttribute('href'), x.getAttribute('rel'), x.getAttribute('target')]));
  ok(src.length === 2 && src.every((x) => x[1] === 'noopener noreferrer' && x[2] === '_blank'), 'website and source links open safely in a new tab');
  body = await page.textContent('#otherView');
  ok(/3 of 3 leads used this month/.test(body) && /Monthly lead limit reached \(3\)/.test(body), 'meter moved to 3 of 3 and the limit message shows');
  ok(await page.isDisabled('[data-act="lsrcGo"]'), 'Find leads is disabled once the monthly limit is used');
  await page.screenshot({ path: shots + '/ls-2-results.png' });

  // select two, add to the CRM
  await page.check('#otherView [data-lsid] >> nth=0'); await page.check('#otherView [data-lsid] >> nth=1');
  await page.click('[data-act="lsrcAdd"]');
  await page.waitForFunction(() => lsrc.leads.filter((l) => l.added).length === 2, null, { timeout: 15000 });
  await page.waitForTimeout(400);
  ok((await page.$$eval('#otherView .pill', (p) => p.filter((x) => /In CRM/.test(x.textContent)).length)) === 2, 'two rows show In CRM');
  const crm = await srv.api('/api/leads?source=Cold%20outreach', undefined, token);
  ok(crm.d.leads.length === 2 && crm.d.leads.every((l) => l.consent === 'Unknown' && (l.tags || []).includes('sourced')), 'the CRM has them as cold outreach, consent Unknown, tagged sourced');

  // dismiss the third
  await page.check('#otherView [data-lsid]');
  await page.click('[data-act="lsrcDismiss"]');
  await page.waitForFunction(() => lsrc.leads.length === 2, null, { timeout: 15000 });
  ok(true, 'a dismissed lead leaves the list');

  // CSV
  const dl = page.waitForEvent('download');
  await page.click('[data-act="lsrcCsv"]');
  const d = await dl; ok(d.suggestedFilename() === 'sourced-leads.csv', 'Download CSV saves sourced-leads.csv');
  await page.screenshot({ path: shots + '/ls-3-added.png' });

  // survives a reload (it is stored on the server)
  await page.reload();
  await page.waitForFunction(() => typeof user !== 'undefined' && user && typeof lsrcHtml === 'function');
  await page.evaluate(() => go('Lead sourcing'));
  await page.waitForSelector('#otherView tbody tr', { timeout: 15000 });
  ok((await page.$$('#otherView tbody tr')).length === 2, 'the leads are still there after a reload');

  // the built-in agent type: in the Agent catalog, and Run opens this tab
  await page.evaluate(() => go('Agent catalog'));
  await page.waitForSelector('li:has-text("Lead Sourcing Agent")');
  await page.click('li:has-text("Lead Sourcing Agent") [data-act="catBuiltin"]');
  await page.waitForFunction(() => agents.some((a) => a.kind === 'leadsourcing'));
  await page.evaluate(() => go('Agents'));
  const lid = await page.evaluate(() => agents.find((x) => x.kind === 'leadsourcing').id);
  await page.click('#otherView [data-act="runFor"][data-id="' + lid + '"]');
  await page.waitForFunction(() => tab === 'Lead sourcing');
  ok(true, 'Lead Sourcing Agent can be added from the catalog, and its Run button opens the tab');
  ok(!/undefined|\[object/.test(await page.textContent('#otherView')), 'no "undefined" or [object] text in the tab');
} catch (e) { console.log('ERROR', e.message); process.exitCode = 1; }
finally {
  console.log('PAGE ERRORS:', errors.length ? errors.join('\n') : 'none');
  if (browser) await browser.close();
  await srv.stop();
}
