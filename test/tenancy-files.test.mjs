// TEN-1.6: files outside the database are kept per account too: agent project folders and object-store (S3) keys.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'aaas-files-'));
process.env.AIDENTIFY_DATA_DIR = DATA; // never the real data/ folder
const { factoryTools } = await import('../lib/factory.js');
const { tenantKey } = await import('../lib/tenancy.js');
const { s3Key } = await import('../lib/media.js');
const A = 'alice@biz.test', B = 'bob@shop.test';

const tools = (email) => Object.fromEntries(factoryTools({ agent: { id: 1, tools: ['sandbox'] }, st: null, email, approvals: [], steps: [], uid: () => 'x' }).map((t) => [t.name, t]));

test('two accounts using the same project name never share files', async () => {
  try {
    await tools(A).write_file.run({ project: 'site', path: 'index.html', content: 'A-ONLY' });
    await tools(B).write_file.run({ project: 'site', path: 'index.html', content: 'B-ONLY' });
    assert.equal(await tools(A).read_file.run({ project: 'site', path: 'index.html' }), 'A-ONLY');
    assert.equal(await tools(B).read_file.run({ project: 'site', path: 'index.html' }), 'B-ONLY');
    const a = path.join(DATA, 'projects', tenantKey(A), 'site', 'index.html');
    assert.equal(fs.readFileSync(a, 'utf8'), 'A-ONLY', 'stored under the account key, inside the configured data folder');
    assert.ok(!fs.readdirSync(path.join(DATA, 'projects')).some((n) => n.includes('@')), 'folder names never show the email');
    await assert.rejects(tools('').write_file.run({ project: 'site', path: 'x.txt', content: 'x' }), /account/, 'no account, no folder');
  } finally { fs.rmSync(DATA, { recursive: true, force: true }); }
});

test('account keys are stable, distinct and not the email; S3 keys carry them', () => {
  assert.equal(tenantKey('Alice@Biz.test'), tenantKey(A), 'case does not matter');
  assert.notEqual(tenantKey(A), tenantKey(B));
  assert.match(tenantKey(A), /^[0-9a-f]{20}$/);
  assert.equal(s3Key('f'.repeat(32) + '.png', A), 'aaas-media/' + tenantKey(A) + '/' + 'f'.repeat(32) + '.png');
  assert.equal(s3Key('f'.repeat(32) + '.png', ''), 'aaas-media/shared/' + 'f'.repeat(32) + '.png', 'a picture with no account');
});
