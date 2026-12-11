// LSR-1.3: index.html wiring for the Lead sourcing tab and the Lead Sourcing agent type (the click-through is test/e2e/lead-sourcing.browser.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const h = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');

test('the tab is registered, shown in the sidebar and routed', () => {
  assert.ok(h.includes("['Agent catalog','list'],['Lead sourcing','target'],"), 'tab sits right after Agent catalog');
  assert.ok(h.includes("const SIDE_KEEP=['Dashboard','My Workplace','Agent catalog','Lead sourcing',"), 'in the sidebar');
  assert.ok(h.includes("else if(tab==='Lead sourcing')h=lsrcHtml();"), 'rendered');
  for (const a of ['lsrcGo', 'lsrcAll', 'lsrcAdd', 'lsrcDismiss', 'lsrcCsv']) assert.ok(h.includes(`else if(act==='${a}')`), 'click action ' + a);
  assert.ok(h.includes("t.splice(6,0,['Requests','tag'])"), 'Requests keeps its place after the new tab');
});
test('the Lead Sourcing agent type is known everywhere an agent type is listed', () => {
  assert.ok(h.includes('KINFO.leadsourcing={'), 'description');
  assert.ok(/EXTRA_AGENTS=\[[^\]]*kind:'leadsourcing'/s.test(h), 'built-in agents');
  assert.ok(h.includes("{kind:'leadsourcing',name:'Lead Sourcing Agent',d:KINFO.leadsourcing.desc}"), 'Plugins / Agent catalog list');
  assert.ok(h.includes("WP_CAT={leadsourcing:'Sales'"), 'category');
  assert.ok(h.includes("['leadsourcing','Lead sourcing (find potential clients)']"), 'agent type picker');
  assert.ok(h.includes("a&&a.kind==='leadsourcing'?go('Lead sourcing')"), 'Run opens the tab');
});
test('the tab shows server-side limits as given, escapes what it prints, and opens links safely', () => {
  const tab = h.slice(h.indexOf('function lsrcHtml()'), h.indexOf('async function lsrcGo()'));
  for (const need of ['q.perSearch', 'q.perDay.used', 'q.message', 'resetsOn']) assert.ok(tab.includes(need), 'shows ' + need);
  assert.ok(!/\$\{l\.(name|email|phone|website|source)\}/.test(tab), 'lead fields are never printed without esc()');
  assert.ok(tab.includes('rel="noopener noreferrer"') && tab.includes('lsrcUrl('), 'links are http(s) only and noopener');
  assert.ok(tab.includes('DPDP') && tab.includes('opt-out'), 'the legal notice is on the page');
});
