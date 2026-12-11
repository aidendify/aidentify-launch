// INBOX-7: the Inbox tab inside CRM. Static checks always run; the browser check runs when a Chrome/Chromium is found
// (BROWSER_EXECUTABLE, or a default install) and otherwise skips, like test/signin-page.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { ROOT, startServer } from './helpers.mjs';

const html = fs.readFileSync(path.join(ROOT, 'clinic.html'), 'utf8');
const EXE = [process.env.BROWSER_EXECUTABLE, '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome', 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/chromium'].find((p) => p && fs.existsSync(p));
let pw = null; try { pw = await import('playwright'); } catch { /* not installed */ }
const PW = 'Tr1ckyHorse#Blue92';
const req = async (s, method, p, body, token) => { const r = await fetch(s.base + p, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) }); let d = null; try { d = await r.json(); } catch { /* not json */ } return { status: r.status, d }; };

test('the page still parses and the Inbox tab is wired: tab, filters, actions, nav badge, no industry branching', () => {
  for (const code of [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1])) if (!/^\s*import\s/m.test(code)) assert.doesNotThrow(() => new vm.Script(code));
  assert.match(html, /let tabs = \{ front: 'enquiries', settings: 'business', crm: 'contacts' \}/);
  assert.match(html, /tabBar\('crm', \[\['contacts', 'Contacts'\], \['inbox', 'Inbox', ixWaiting\(\) \|\| ''\]\]\)/);
  for (const a of ['inbox-open', 'inbox-filter', 'inbox-intent', 'inbox-close', 'inbox-draft', 'inbox-sla']) assert.ok(html.includes(`name === '${a}'`), a);
  for (const p of ['/api/clinic/inbox/close', '/api/clinic/inbox/draft', '/api/clinic/inbox/settings']) assert.ok(html.includes(p), p);
  const code = html.slice(html.indexOf('// ---- INBOX-7'), html.indexOf('function crmContacts'));
  assert.doesNotMatch(code, /role\s*===|state\.role\b/, 'same layout for every industry: no branching on the industry');
  assert.ok(html.includes("id === 'crm' && ixWaiting()"), 'the CRM nav item shows how many wait on the owner');
  // every piece of text that came from a customer is escaped
  for (const f of ['t.name', 't.lastText', 'm.text', 'a.text', 'wd.text', 'pd.text', 't.handle']) assert.match(code, new RegExp('esc\\(' + f.replace('.', '\\.') + "( \\|\\| '')?\\)"), f + ' is escaped');
});

test('the Inbox tab in a real browser: list, an escaped customer message, approve sends once, Contacts still works', { skip: (!EXE || !pw) && 'no browser', timeout: 180000 }, async () => {
  const s = await startServer({ RATE_LIMIT: 'off', CHANNELS_MOCK: 'on', WHATSAPP_QR: 'on', SAMPLE_DATA: 'off', AI_PROVIDER: 'mock', AI_MOCK: 'on' });
  const browser = await pw.chromium.launch({ executablePath: EXE });
  try {
    const A = (await req(s, 'POST', '/api/auth/signup', { email: 'inbox-ui@example.com', name: 'Owner', password: PW })).d.token;
    await req(s, 'POST', '/api/clinic/profile', { biz: 'Pixel Growth', locations: ['Hyderabad'], services: ['SEO'], audience: ['Local business owners'], final: true }, A);
    assert.equal((await req(s, 'POST', '/api/clinic/role', { role: 'marketing' }, A)).status, 200);
    await req(s, 'POST', '/api/ai/key', { provider: 'openrouter', key: 'sk-or-mock-key-000000000000', model: '' }, A);
    assert.equal((await req(s, 'POST', '/api/clinic/catalogue/import', { csv: 'SEO audit, Search, 8000' }, A)).status, 200);
    await req(s, 'POST', '/api/channels/whatsapp-qr/mock', { action: 'link', owner: '919800011199' }, A);
    for (const [nm, ph] of [['Asha Rao', '+91 98765 11111'], ['Kiran', '+91 98765 22222']]) await req(s, 'POST', '/api/clinic/enquiries', { name: nm, phone: ph, channel: 'Instagram', message: 'hello' }, A);
    const inbound = (from, body, id, name) => req(s, 'POST', '/api/channels/whatsapp-qr/mock', { action: 'inbound', from, name, body, id }, A);
    await inbound('919876511111', 'How much is the SEO audit?', 'u1', 'Asha Rao');
    await inbound('919876522222', '<img src=x onerror="window.__xss=1"> what is the price?', 'u2', 'Kiran');
    const ctx = await browser.newContext();
    // the first-run product tour and the "Meet Chief" tip (both marked done per account) would cover the page;
    // since UI-7 the tip sits beside the sidebar Chief button, over the page title and its tabs
    await ctx.addInitScript(([tok, mail]) => { try { localStorage.setItem('aaas_clinic_token', tok); localStorage.setItem('aaas_tour:' + mail, 'done'); localStorage.setItem('aaas_chief_tip:' + mail, 'done'); sessionStorage.setItem('aaas_view', 'crm'); } catch (e) { /* ignore */ } }, [A, 'inbox-ui@example.com']);
    const page = await ctx.newPage(), errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(s.base + '/clinic');
    // the first-run "connect your channels" step is skipped the way a user would
    const skip = page.locator('[data-act=ch-skip]');
    await skip.waitFor({ timeout: 8000 }).then(() => skip.click()).catch(() => { /* not shown */ });
    // the Contacts tab is still the default and still works
    await page.getByRole('tab', { name: /^Contacts/ }).waitFor();
    assert.ok(await page.locator('[data-crm-q]').count(), 'the contact search is still there');
    await page.getByRole('tab', { name: /^Inbox/ }).click();
    await page.locator('.ix-row').first().waitFor();
    assert.equal(await page.locator('.ix-row').count(), 2, 'both conversations wait on the owner');
    assert.match(await page.locator('.ix').innerText(), /Asked the price/);
    // a customer's markup is shown as text and never runs
    await page.locator('.ix-row', { hasText: 'Kiran' }).click();
    assert.match(await page.locator('.ix-msgs').innerText(), /<img src=x onerror="window\.__xss=1">/);
    assert.equal(await page.evaluate(() => window.__xss), undefined, 'no script from a customer message');
    // Asha: the answer from the approved price, queued reply, approve
    await page.locator('.ix-row', { hasText: 'Asha Rao' }).click();
    assert.match(await page.locator('.callout').innerText(), /Answer from your approved information/);
    if (process.env.INBOX_SHOT) await page.screenshot({ path: process.env.INBOX_SHOT, fullPage: true }); // optional, for a human to look at
    const box = page.locator('textarea[name=body]');
    assert.match(await box.inputValue(), /SEO audit \(Search\): ₹8,000/);
    assert.equal((await req(s, 'GET', '/api/clinic', undefined, A)).d.inbox.threads.find((t) => t.key === 'wa:9876511111').messages.filter((m) => m.dir === 'out').length, 0, 'nothing is sent before approval');
    await page.getByRole('button', { name: 'Approve and send on WhatsApp' }).click();
    await page.getByRole('tab', { name: /^Waiting on them/ }).click();
    await page.locator('.ix-row', { hasText: 'Asha Rao' }).waitFor();
    const after = (await req(s, 'GET', '/api/clinic', undefined, A)).d.inbox;
    assert.equal(after.threads.find((t) => t.key === 'wa:9876511111').messages.filter((m) => m.dir === 'out').length, 1, 'approving sent it once');
    assert.ok(after.audit.some((a) => a.action === 'approve' && a.who === 'owner'));
    // Kiran: no queued reply yet is not the case (price ask) — close the conversation from the page
    await page.getByRole('tab', { name: /^Waiting on you/ }).click();
    await page.locator('.ix-row', { hasText: 'Kiran' }).click();
    await page.getByRole('button', { name: 'Close conversation' }).click();
    await page.getByRole('tab', { name: /^Closed/ }).click();
    await page.locator('.ix-row', { hasText: 'Kiran' }).waitFor();
    // the limit setting round-trips
    await page.getByRole('tab', { name: /^All/ }).click();
    await page.locator('select[name=slaMinutes]').selectOption('120');
    await page.getByRole('button', { name: 'Save' }).click();
    await page.waitForFunction(() => document.querySelector('select[name=slaMinutes]') && document.querySelector('select[name=slaMinutes]').value === '120');
    assert.equal((await req(s, 'GET', '/api/clinic', undefined, A)).d.inbox.summary.slaMinutes, 120);
    // back to Contacts
    await page.getByRole('tab', { name: /^Contacts/ }).click();
    assert.ok(await page.locator('[data-crm-q]').count());
    assert.deepEqual(errors, [], 'no script errors on the page');
  } finally { await browser.close(); await s.stop(); }
});
