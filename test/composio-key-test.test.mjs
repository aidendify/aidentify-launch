// CONN-3.2: the Settings "Test key" checks the same Composio address the app calls, and a refused key says how to fix it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { composioBase } from '../lib/composio.js';
import { ROOT } from './helpers.mjs';

test('the Settings key test and every Composio call share one base address', () => {
  const prev = process.env.COMPOSIO_BASE_URL;
  try {
    delete process.env.COMPOSIO_BASE_URL;
    assert.equal(composioBase(), 'https://backend.composio.dev/api/v3.1');
    process.env.COMPOSIO_BASE_URL = 'https://fake.example/api/v3.1/';
    assert.equal(composioBase(), 'https://fake.example/api/v3.1', 'a trailing slash is removed');
  } finally { if (prev === undefined) delete process.env.COMPOSIO_BASE_URL; else process.env.COMPOSIO_BASE_URL = prev; }
});

test('settings: the Composio test uses composioBase(), not its own hard-coded path', () => {
  const src = fs.readFileSync(path.join(ROOT, 'lib', 'settings-api.js'), 'utf8');
  assert.match(src, /composioBase\(\) \+ '\/auth_configs\?limit=1'/);
  assert.doesNotMatch(src, /\/api\/v3\/auth_configs/, 'the old v3 path is gone');
  assert.match(src, /dashboard\.composio\.dev into COMPOSIO_API_KEY/, 'a refused key says where to get a new one');
});
