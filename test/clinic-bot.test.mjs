// Bot Mode reuses the existing workplace chat. The demo-key continue exists only when CLINIC_DEMO_PLATFORM_KEY=1.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, startServer } from './helpers.mjs';
import { buildSeed, chiefBrief } from '../lib/clinic.js';

const PW = 'Clinic-pass-123!';
const read = (name) => fs.readFileSync(path.join(ROOT, name), 'utf8');

test('chat is the default and Bot Mode opens the main workplace', () => {
  const clinic = read('clinic.html');
  assert.match(clinic, /const label = botMode \? 'Dashboard' : 'Bot Mode'/);
  assert.match(clinic, /aria-label="\$\{label\}" title="\$\{label\}"/);
  assert.doesNotMatch(clinic, />Advanced</);
  assert.match(clinic, /setView\('bot'\)/);
  assert.match(clinic, /f\.id = 'botFrame'/); // v2.8: one persistent frame outside #root, so a re-render never reloads Bot Mode
  assert.doesNotMatch(clinic, /<iframe class="bot-frame"/);
  assert.match(clinic, /'\/app\?bot=1#as_auth='/);
  assert.match(clinic, /data-act="bot-mode"/);
  assert.match(clinic, /class="bot-controls\$\{botMode \? ' bot-mode' : ''\}\$\{inline \? ' inline' : ''\}"/); // UI-7: inline = in the page title row
  assert.match(clinic, /\.bot-controls\.bot-mode \{ gap:12px; \}/);
  assert.match(clinic, /\.bot-sw\.on \{ min-height:36px; gap:6px; padding:5px 9px;/);
  assert.match(clinic, /\.bot-sw\.on i \{ width:14px; height:14px;/);
  assert.match(clinic, /data-act="theme-toggle" aria-label="Switch to \$\{light \? 'dark' : 'light'\} theme"/);
  assert.match(clinic, /localStorage\.setItem\('as_theme', next\)/);
  assert.match(clinic, /document\.documentElement\.dataset\.theme = next/);
  assert.match(clinic, /window\.addEventListener\('storage', \(e\) => \{\s*if \(e\.key !== 'as_theme'\) return;/);
  assert.doesNotMatch(clinic, /homePath\(\) \+ '#/);
  assert.match(clinic, /sessionStorage.setItem\('aaas_view'/);
  assert.match(clinic, /data-act="go" data-screen="dash"/);
  assert.match(clinic, /aaas_advanced:/);
  assert.match(clinic, /aaas_bot_mode:/);
  assert.match(clinic, /setView\('chat'\)/);
  assert.match(clinic, /setView\('advanced'\)/);
  assert.match(clinic, /data-act="chief-mini"/);
  assert.match(clinic, /class="robot"/);
  assert.match(clinic, /'\/app\?bot=1&mini=1#'/);
  assert.match(clinic, /data-mini="new" title="New chat" aria-label="New chat"/);
  assert.match(clinic, /action: 'new-chat'/);
  const workplace = read('index.html');
  assert.match(workplace, /body\.bot-mini \.wp-side/);
  assert.match(workplace, /body\.bot-mode \.wp\{grid-template-columns:292px minmax\(0,1fr\)\}/);
  assert.match(workplace, /<button type="button" data-act="wpNew">\$\{ic\('plus',17\)\}<span>New chat<\/span><\/button>/);
  assert.match(workplace, /data-act="wpHistory" aria-controls="wpBotHistory" aria-expanded="true"/);
  assert.match(workplace, /data-act="wpApps">\$\{ic\('grid',17\)\}<span>Apps<\/span>/);
  assert.match(workplace, /data-act="wpSchedule">\$\{ic\('calendar',17\)\}<span>Scheduler<\/span>/);
  assert.match(workplace, /else if\(act==='wpSchedule'\)\{askTask\(true,null,''\)\}/);
  assert.match(workplace, /\$\{botMode\?'':wpAgentsHtml\(q\)\}/);
  assert.match(workplace, /id="wpBotHistory"/);
  assert.match(workplace, /body\.bot-mode \.wp\.side-open \.wp-side\{transform:none\}/);
  assert.match(workplace, /classList\.toggle\('bot-mode',!!botMode\)/);
  assert.match(workplace, /const theme=\(\)=>ST\.get\('as_theme'\)\|\|'light'/);
  assert.match(workplace, /window\.addEventListener\('storage',e=>\{if\(e\.key==='as_theme'\)applyTheme\(\)\}\)/);
  assert.match(workplace, /e\.source!==parent[^;]*e\.data\.action!=='new-chat'\)return;wpStartNewChat\(\)/);
  assert.match(clinic, /aria-label="Chief"/);
  assert.match(clinic, /data-act="decide"/);
  assert.match(clinic, /href="\/clinic-theme.css"/);
  assert.match(read('clinic-theme.css'), /--primary:/);
  assert.match(read('clinic-theme.css'), /:root\[data-theme="light"\]/);
  assert.match(read('clinic-theme.css'), /Inter/);
  assert.match(clinic, /Nothing is sent until you approve/);
});

test('the Chief opener uses today’s leads, approvals and payments', () => {
  const now = Date.parse('2026-10-28T06:30:00.000Z');
  const brief = chiefBrief(buildSeed('dental', now), now);
  assert.equal(brief.name, 'Chief');
  assert.match(brief.opener, /open enquiries/);
  assert.match(brief.opener, /waiting for approval/);
  assert.match(brief.opener, /unpaid/);
  assert.match(brief.opener, /booked today/);
  assert.match(brief.opener, /Nothing is sent until you approve/);
  assert.ok(brief.pending > 0);
});

test('owners are never shown a key box or a demo-key button (the platform supplies the AI)', () => {
  const src = read('clinic.html');
  assert.doesNotMatch(src, /setup-demo-key|data-act="setup-key"|data-act="ai-key"|aiKeyFields|Use your own AI key/);
  assert.doesNotMatch(src, /data-act="setup-key-skip"/);
});

test('setup can finish on the demo key only when the flag is set', async () => {
  const off = await startServer({ RATE_LIMIT: 'off', AI_PROVIDER: 'mock', AI_MOCK: 'on' });
  try {
    const signed = await off.api('/api/auth/signup', { email: 'demo-key-off@example.com', name: 'Off Owner', password: PW });
    const token = signed.d.token;
    await off.api('/api/clinic/profile', { biz: 'Off Studio', city: 'Pune', services: 'Calls', prices: '₹1000', audience: 'Owners', offer: 'Thursday' }, token);
    const role = await off.api('/api/clinic/role', { role: 'coach' }, token);
    assert.equal(role.status, 200, JSON.stringify(role.d));
    assert.notEqual(role.d.aiKey.source, 'demo');
    // ONB-7.1: no key screen. With no real AI on the server the first drafts come from templates, so setup never dead-ends.
    const finished = await off.api('/api/clinic/setup/finish', { tone: 'Short', phone: '919812340099', ack: true, demoKey: true }, token);
    assert.equal(finished.status, 200, JSON.stringify(finished.d));
    assert.equal(finished.d.drafts.length, 3);
  } finally { await off.stop(); }

  const on = await startServer({ RATE_LIMIT: 'off', AI_PROVIDER: 'mock', AI_MOCK: 'on', CLINIC_DEMO_PLATFORM_KEY: '1', CLINIC_DEMO: '1' });
  try {
    const signed = await on.api('/api/auth/signup', { email: 'demo-key-on@example.com', name: 'On Owner', password: PW });
    const token = signed.d.token;
    await on.api('/api/clinic/profile', { biz: 'On Studio', city: 'Pune', services: 'Calls', prices: '₹1000', audience: 'Owners', offer: 'Thursday' }, token);
    const role = await on.api('/api/clinic/role', { role: 'coach' }, token);
    assert.equal(role.d.aiKey.source, 'demo');
    assert.equal(role.d.aiKey.label, 'Demo key, demo only');
    // the owner no longer has to confirm anything about a key: finish works with or without the demo flag
    assert.equal(role.d.aiKey.source, 'demo');
    const done = await on.api('/api/clinic/setup/finish', { tone: 'Short and warm', phone: '919812340099', ack: true, demoKey: true }, token);
    assert.equal(done.status, 200, JSON.stringify(done.d));
    assert.equal(done.d.drafts.length, 3);
    assert.ok(done.d.drafts.every((d) => d.status === 'pending'));
    const key = await on.api('/api/ai/key', undefined, token);
    assert.equal(key.d.byok, null);
    const home = await on.api('/api/clinic', undefined, token);
    assert.equal(home.d.account, 'demo-key-on@example.com');
    assert.equal(home.d.agents.length, 6);
  } finally { await on.stop(); }
});
