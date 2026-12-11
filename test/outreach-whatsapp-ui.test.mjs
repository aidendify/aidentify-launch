// OUT-2.3: the Outreach screen offers a channel choice, says what WhatsApp needs, and shows phone numbers for WhatsApp campaigns.
// Static checks on clinic.html: the page is one file, so a broken script would take the whole owner app down.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { ROOT } from './helpers.mjs';

const html = fs.readFileSync(path.join(ROOT, 'clinic.html'), 'utf8');

test('the inline scripts of clinic.html still parse', () => {
  const blocks = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  assert.ok(blocks.length > 0);
  for (const code of blocks) {
    if (/^\s*import\s/m.test(code)) continue; // module blocks are checked by the browser
    assert.doesNotThrow(() => new vm.Script(code), 'a script block has a syntax error');
  }
});

test('the wizard offers Email or WhatsApp first, and a different channel clears the file', () => {
  assert.match(html, /data-out-chan="\$\{v\}"/, 'one radio per channel');
  assert.match(html, /\['whatsapp', 'WhatsApp', 'from your linked WhatsApp number'\]/);
  assert.ok(html.includes("['email', 'Email', 'from your own mailbox (' + outBoxName() + ')']"), 'the email channel names the connected mailbox');
  assert.match(html, /if \(t\.matches\('\[data-out-chan\]'\)\) \{[\s\S]*?w\.csv = ''[\s\S]*?w\.preview = null/, 'a channel change clears the CSV and preview');
  assert.match(html, /WhatsApp is free but unofficial\./, 'the ban-risk warning shows next to the choice');
  assert.match(html, /Connect WhatsApp/, 'a not-linked WhatsApp gets a way to connect');
});

test('the channel is sent with every outreach request, and the server reads it', () => {
  assert.match(html, /api\('\/api\/outreach\/preview', \{ csv: w\.csv, channel: w\.channel \}\)/);
  assert.match(html, /goal: w\.goal, note: w\.note, channel: w\.channel/);
  assert.match(html, /goal: w\.goal, channel: w\.channel, subject: w\.subject/);
});

test('a WhatsApp campaign shows the phone column, the phone problem column and the STOP line; email keeps Email', () => {
  assert.match(html, /<th>\$\{d\.channel === 'whatsapp' \? 'WhatsApp number' : 'Email'\}<\/th>/);
  assert.match(html, /esc\(d\.channel === 'whatsapp' \? r\.phone : r\.email\)/);
  assert.match(html, /Reply STOP to opt out” line is added automatically\./, 'the owner is told the STOP line is added');
  assert.match(html, /\$\{wa \? 'Phone' : 'Email'\} column/);
});

test('the WhatsApp message is limited to 1000 characters in the wizard and the editor, and has no subject field', () => {
  assert.match(html, /maxlength="\$\{wa \? 1000 : 5000\}"/);
  assert.match(html, /maxlength="\$\{d\.channel === 'whatsapp' \? 1000 : 5000\}"/);
  assert.match(html, /\$\{wa \? '' : `<label>Subject/);
  assert.match(html, /\$\{d\.channel === 'whatsapp' \? '' : `<label>Subject/);
});

test('the review panel names WhatsApp and the cap for it, and the Gmail notice does not show for WhatsApp campaigns', () => {
  assert.match(html, /WhatsApp message\$\{k\.pending === 1 \? '' : 's'\} will go out one at a time/);
  assert.match(html, /!\(OUT\.d && OUT\.d\.channel === 'whatsapp'\)/);
});
