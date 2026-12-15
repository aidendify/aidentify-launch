// Dec 15 clinic test: the reset link must open the neutral AIdentify page (/start), not an industry page like /Aesthetic.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers.mjs';

test('the password-reset email link opens the neutral /start page, not an industry workspace', () => {
  const src = fs.readFileSync(path.join(ROOT, 'lib/pwreset.js'), 'utf8');
  assert.match(src, /appUrl\(headers\) \+ '\/start#as_reset=' \+ token/);
  assert.doesNotMatch(src, /\/Aesthetic#as_reset/);
  // the page that receives it reads the token from the hash and shows the reset form
  const page = fs.readFileSync(path.join(ROOT, 'clinic.html'), 'utf8');
  assert.match(page, /hash\.get\('as_reset'\)\) \{ resetTok = hash\.get\('as_reset'\); mode = 'reset'/);
});
