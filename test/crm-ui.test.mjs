// CRM UI end to end in a real browser (system Chrome via Playwright): sign in, every tab renders,
// drag a card on the board, log a touch, approve a draft. Skips when no Chrome or no CRM test database.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { startCrm, crmDbUp } from './crm-helpers.mjs';
const CHROME = ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) => fs.existsSync(p));
let pw = null; try { pw = await import('playwright'); } catch { /* not installed */ }
const skip = !CHROME || !pw ? 'no Chrome or Playwright' : (await crmDbUp()) ? false : 'no CRM test database';

test('CRM UI: sign in, tabs, board drag, record, approvals', { skip, timeout: 120000 }, async () => {
  const s = await startCrm();
  const browser = await pw.chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] });
  try {
    const A = await s.signup('ui@example.com');
    const b = (await s.call('POST', '/businesses', { name: 'Board Clinic', category: 'Clinics / Dental', city: 'Hyderabad', handles: [{ kind: 'email', value: 'x@boardclinic.example' }, { kind: 'whatsapp', value: '9848044444' }] }, A)).d.id;
    await s.call('POST', '/drafts', { business_id: b, channel: 'email', subject: 'Hello', body: 'How do you handle enquiries after closing?' }, A);
    const page = await browser.newPage(); const errors = []; page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(s.base + '/crm');
    await page.fill('#le', 'ui@example.com'); await page.fill('#lp', 'Crm-test-pass-123!'); await page.click('#lb');
    await page.waitForSelector('header >> text=AIdentify CRM');
    for (const [tab, text] of [['dashboard', 'Touches per day'], ['businesses', 'Board Clinic'], ['board', 'Board Clinic'], ['inbox', 'Conversations'], ['approvals', 'Waiting for approval (1)'], ['tasks', 'No tasks'], ['sequences', 'Email: Day 0, 3, 7'], ['bookings', 'Booking pages'], ['settings', 'Daily caps']]) {
      await page.goto(s.base + '/crm#' + tab); await page.waitForSelector(`text=${text}`, { timeout: 8000 });
    }
    assert.equal(await page.locator('text=/Claude|Anthropic|OpenAI|GPT|Gemini/').count(), 0);
    // board drag: New -> Replied
    await page.goto(s.base + '/crm#board'); await page.waitForSelector('.bc');
    await page.dragAndDrop('.bc[data-id="' + b + '"]', '.col:has(h4:has-text("Replied"))');
    await page.waitForSelector('.col:has(h4:has-text("Replied")) .bc[data-id="' + b + '"]');
    assert.equal((await s.call('GET', '/businesses/' + b, undefined, A)).d.opportunity.stage, 'Replied');
    // record: log a note, see it in the timeline
    await page.goto(s.base + '/crm#business/' + b); await page.waitForSelector('text=Log a touch');
    await page.selectOption('#at', 'note'); await page.selectOption('#ac', 'phone'); await page.fill('#ab', 'Called, asked to send details'); await page.click('#al');
    await page.waitForSelector('.tl >> text=Called, asked to send details');
    assert.ok(await page.locator('text=New → Replied').count());
    // approvals: approve and send (sink transport)
    await page.goto(s.base + '/crm#approvals'); await page.waitForSelector('button.ap'); await page.click('button.ap');
    await page.waitForSelector('text=Waiting for approval (0)');
    assert.ok((await s.call('GET', `/businesses/${b}/timeline`, undefined, A)).d.activities.some((a) => a.type === 'email_sent'));
    // smart list filter
    await page.goto(s.base + '/crm#businesses'); await page.fill('[data-f="city"]', 'hyderabad'); await page.click('#go'); await page.waitForSelector('text=1 businesses');
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await s.stop(); }
});
