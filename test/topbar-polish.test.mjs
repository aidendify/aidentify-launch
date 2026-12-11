// UI-2.1: in Bot Mode the Dashboard and theme controls float over the workplace top bar. The top bar must
// reserve room for them (so the bell and avatar are not hidden), the search box must shrink instead of overlapping,
// and the two controls must be the same height. Static checks on the two pages, like the other owner-app tests.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers.mjs';

const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const index = read('index.html');
const clinic = read('clinic.html');

test('workplace top bar reserves room for the Bot Mode controls', () => {
  assert.match(index, /body\.bot-mode \.topbar\{padding-right:\d+px\}/, 'a Bot Mode padding rule on the top bar');
  assert.match(index, /\.search\{[^}]*flex:0 1 300px;min-width:150px/, 'the search box shrinks rather than forcing 300px');
});

test('Bot Mode controls are the same height: Dashboard pill (on) and theme toggle', () => {
  assert.match(clinic, /\.bot-sw\.on \{ min-height:36px;/);
  assert.match(clinic, /\.theme-sw \{ width:36px; height:36px;/);
});
