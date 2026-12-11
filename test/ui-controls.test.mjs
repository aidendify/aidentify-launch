// UI-7: the owner app's controls never float over content. Bot Mode + theme sit in each page's title row (normal flow),
// Chief is a sidebar button on desktop (phones keep the floating button), and the Bot Mode header reserves room for its
// overlay. Static checks always run; the browser check runs when a Chrome/Chromium is found (BROWSER_EXECUTABLE or a
// default install) and otherwise skips, like test/inbox-ui.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { ROOT, startServer } from './helpers.mjs';

const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const clinic = read('clinic.html');
const index = read('index.html');
const EXE = [process.env.BROWSER_EXECUTABLE, '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome', 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/chromium'].find((p) => p && fs.existsSync(p));
let pw = null; try { pw = await import('playwright'); } catch { /* not installed */ }
const PW = 'Tr1ckyHorse#Blue92';

const overlap = (a, b) => Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));

test('UI-7: controls live in the title row and the sidebar, not on top of the page', () => {
  for (const code of [...clinic.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1])) if (!/^\s*import\s/m.test(code)) assert.doesNotThrow(() => new vm.Script(code));
  // the app view: page title row carries Bot Mode + theme; nothing fixed is emitted after </main>
  assert.ok(/function withTools\(html\) \{[\s\S]{0,400}class="page-head"/.test(clinic), 'missing: ' + /function withTools\(html\) \{[\s\S]{0,400}class="page-head"/.source);
  assert.ok(/<main class="main" data-screen="\$\{esc\(screen\)\}">\$\{creditsBar\(\)\}\$\{withTools\(page\(\)\)\}<\/main><\/div>\$\{drawerHtml\(\)\}/.test(clinic), 'missing: ' + /<main class="main" data-screen="\$\{esc\(screen\)\}">\$\{creditsBar\(\)\}\$\{withTools\(page\(\)\)\}<\/main><\/div>\$\{drawerHtml\(\)\}/.source);
  assert.ok(/body = `<div class="bot-on">\$\{chiefPage\(\)\.replace\('<header>', '<header>' \+ botSwitch\(true\)\)\}<\/div>`/.test(clinic), 'full-page Chief: controls inside its header');
  assert.ok(/\.bot-controls\.inline \{ position:static;/.test(clinic), 'missing: ' + /\.bot-controls\.inline \{ position:static;/.source);
  // Chief: a sidebar button on desktop, the floating pill only on phones
  const side = clinic.slice(clinic.indexOf('function side()'), clinic.indexOf('</aside>', clinic.indexOf('function side()')));
  assert.ok(/class="side-chief[^"]*" type="button" data-act="chief-mini"/.test(side), 'missing: ' + /class="side-chief[^"]*" type="button" data-act="chief-mini"/.source);
  assert.ok(/@media \(min-width:801px\) \{ \.chat-fab\.bot \{ display:none; \}/.test(clinic), 'missing: ' + /@media \(min-width:801px\) \{ \.chat-fab\.bot \{ display:none; \}/.source);
  assert.ok(/@media \(max-width:800px\) \{[^}]*\.side-chief \{ display:none; \}/.test(clinic), 'missing: ' + /@media \(max-width:800px\) \{[^}]*\.side-chief \{ display:none; \}/.source);
  // Bot Mode: the workplace header leaves room for the Dashboard pill + theme button (about 176px)
  const pad = Number((index.match(/body\.bot-mode \.wp-hd\{padding-right:(\d+)px\}/) || [])[1]);
  assert.ok(pad >= 180, 'Bot Mode header reserves ' + pad + 'px');
});

test('UI-7 in a real browser: nothing covers the content, Chief opens from the sidebar, Bot Mode header is clear', { skip: (!EXE || !pw) && 'no browser', timeout: 180000 }, async () => {
  const s = await startServer({ RATE_LIMIT: 'off', AI_PROVIDER: 'mock', AI_MOCK: 'on' });
  const browser = await pw.chromium.launch({ executablePath: EXE });
  const post = async (p, body, token) => (await fetch(s.base + p, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(body) })).json();
  try {
    const mail = 'ui7@example.com';
    const A = (await post('/api/auth/signup', { email: mail, name: 'Owner', password: PW })).token;
    await post('/api/clinic/profile', { biz: 'Smile Dental', locations: ['Hyderabad'], services: ['Check-up'], audience: ['Families nearby'], final: true }, A);
    await post('/api/clinic/role', { role: 'dental' }, A);
    const open = async (width, height) => {
      const ctx = await browser.newContext({ viewport: { width, height } });
      await ctx.addInitScript(([tok, m]) => { try { localStorage.setItem('aaas_clinic_token', tok); localStorage.setItem('aaas_tour:' + m, 'done'); localStorage.setItem('as_theme', 'light'); sessionStorage.setItem('aaas_view', 'dash'); } catch (e) { /* ignore */ } }, [A, mail]);
      const page = await ctx.newPage(), errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(s.base + '/clinic');
      const skip = page.locator('[data-act=ch-skip]');
      await skip.waitFor({ timeout: 6000 }).then(() => skip.click()).catch(() => { /* not shown */ });
      return { ctx, page, errors };
    };

    // desktop
    const { ctx, page, errors } = await open(1360, 860);
    const tools = page.locator('.main .page-head .bot-controls');
    await tools.waitFor();
    assert.equal(await page.locator('.bot-controls').count(), 1, 'one set of controls, in the title row');
    assert.equal(await tools.evaluate((el) => getComputedStyle(el).position), 'static');
    const tb = await tools.boundingBox();
    for (const sel of ['.main h1', '.main .sub', '.main .card', '.main .tile', '.main .kpis']) {
      for (const el of await page.locator(sel).all()) {
        const b = await el.boundingBox(); if (!b) continue;
        assert.equal(overlap(tb, b), 0, `controls overlap ${sel}`);
      }
    }
    assert.equal(await page.locator('.chat-fab.bot').isVisible(), false, 'no floating Chief button on desktop');
    const chief = page.locator('.side .side-chief');
    assert.ok(await chief.isVisible(), 'Chief is in the sidebar');
    await chief.click();
    await page.locator('#chiefMini:not([hidden])').waitFor();
    assert.equal(await page.locator('.side .side-chief').getAttribute('aria-expanded'), 'true');
    await page.locator('.side .side-chief').click();
    await page.locator('#chiefMini').waitFor({ state: 'hidden' });

    // Bot Mode: the Dashboard pill + theme button do not cover the workplace header's own buttons
    await page.locator('.page-head [data-act=bot-mode]').click();
    const frame = page.frameLocator('#botFrame');
    const ptabs = frame.locator('.wp-hd .wp-ptabs').first();
    await ptabs.waitFor({ timeout: 20000 });
    await page.evaluate(() => document.fonts.ready);
    const ob = await page.locator('.bot-controls.bot-mode').boundingBox();
    for (const el of await frame.locator('.wp-hd .wp-ptabs, .wp-hd .wp-hda').all()) {
      const b = await el.boundingBox(); if (!b || !b.width) continue;
      assert.equal(overlap(ob, b), 0, 'Bot Mode controls cover the workplace header buttons');
    }
    assert.deepEqual(errors, []);
    await ctx.close();

    // phone: the sidebar folds into a top strip, so Chief stays a floating button there
    const m = await open(390, 844);
    await m.page.locator('.main .page-head').waitFor();
    assert.ok(await m.page.locator('.chat-fab.bot').isVisible(), 'floating Chief on phones');
    assert.equal(await m.page.locator('.side .side-chief').isVisible(), false);
    const wide = await m.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(wide <= 1, 'no sideways scroll on a phone (' + wide + 'px)');
    assert.deepEqual(m.errors, []);
    await m.ctx.close();
  } finally { await browser.close(); await s.stop(); }
});
