// WAQR-1: an unhandled promise rejection (the WhatsApp library starts some work it never catches) must not stop the server.
// Every test runs a real child process, so it proves what Node does, not what we think it does. No WhatsApp is involved.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const guardUrl = pathToFileURL(path.join(root, 'lib', 'crash-guard.js')).href;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'crash-guard-'));

function run(name, body, { guard = true } = {}) {
  const file = path.join(tmp, name + '.mjs');
  fs.writeFileSync(file, (guard ? `import ${JSON.stringify(guardUrl)};\n` : '') + body);
  const r = spawnSync(process.execPath, [file], { encoding: 'utf8', timeout: 20000 });
  return { code: r.status, out: r.stdout || '', err: r.stderr || '' };
}
const lines = (s, re) => s.split(/\r?\n/).filter((l) => re.test(l));
const waitThenAlive = 'await new Promise((r) => setTimeout(r, 400)); console.log("alive");\n';

test('baseline: without the guard an unhandled rejection kills the process (today\'s crash)', () => {
  const r = run('base', `Promise.reject(Object.assign(new Error('bad-request'), { isBoom: true, data: 400 }));\n` + waitThenAlive, { guard: false });
  assert.notEqual(r.code, 0);
  assert.ok(!/alive/.test(r.out));
});

test('with the guard the process survives and logs one line', () => {
  const r = run('guarded', `Promise.reject(Object.assign(new Error('bad-request'), { isBoom: true, data: 400 }));\n` + waitThenAlive);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /alive/);
  assert.equal(lines(r.err, /Unhandled rejection/).length, 1, r.err);
  assert.match(r.err, /bad-request/);
});

test('the Baileys pattern (fire-and-forget inside a mutex) is survived and tagged', () => {
  // The stack has to look like the library's: a frame under node_modules/@whiskeysockets/baileys.
  const r = run('baileys', `
    const fake = new Error('bad-request');
    fake.data = 400;
    fake.stack = 'Error: bad-request\\n    at assertNodeErrorFree (file:///x/node_modules/@whiskeysockets/baileys/lib/WABinary/generic-utils.js:46:15)';
    const mutex = async (fn) => fn();
    mutex(async () => { await Promise.resolve(); throw fake; }); // nobody awaits or catches it
  ` + waitThenAlive);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /alive/);
  assert.match(r.err, /Unhandled rejection \(WhatsApp \/ Baileys\): bad-request \(code 400\)/);
});

test('a rejection that is not from Baileys is logged as a plain one, with where it came from', () => {
  const r = run('plain', `async function boom() { throw new Error('disk on fire'); }\nboom();\n` + waitThenAlive);
  assert.equal(r.code, 0, r.err);
  const l = lines(r.err, /Unhandled rejection/);
  assert.equal(l.length, 1);
  assert.ok(!/Baileys/.test(l[0]));
  assert.match(l[0], /disk on fire/);
  assert.match(l[0], /at /, 'the first stack frame is kept so a real bug can be found');
});

test('a rejection with no Error object (a string, undefined) does not break the guard', () => {
  const r = run('odd', `Promise.reject('just text'); Promise.reject(undefined); Promise.reject({ a: 1 });\n` + waitThenAlive);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /alive/);
  assert.equal(lines(r.err, /Unhandled rejection/).length, 3, r.err);
});

test('a burst of 100 rejections: survives, at most 20 detail lines and one summary', () => {
  const r = run('burst', `for (let i = 0; i < 100; i++) Promise.reject(new Error('burst ' + i));\n` + waitThenAlive);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /alive/);
  assert.equal(lines(r.err, /Unhandled rejection:/).length, 20, 'exactly the limit');
  const s = lines(r.err, /Unhandled rejections: \d+ more not shown/);
  assert.equal(s.length, 1, r.err);
  assert.match(s[0], /: 80 more/);
});

test('no secrets in the log line', () => {
  const r = run('secret', `
    Promise.reject(new Error('call failed Bearer abc123.def-456_x for sk-live1234567890abcdef and https://api.telegram.org/bot123456:ABCdef_ghi/send'));
  ` + waitThenAlive);
  assert.equal(r.code, 0, r.err);
  assert.ok(!/abc123\.def/.test(r.err), r.err);
  assert.ok(!/sk-live1234567890/.test(r.err), r.err);
  assert.ok(!/123456:ABCdef/.test(r.err), r.err);
  assert.match(r.err, /Bearer \[redacted\]/);
  assert.match(r.err, /sk-\[redacted\]/);
});

test('importing it twice installs one handler (no duplicate lines)', () => {
  const r = run('twice', `await import(${JSON.stringify(guardUrl + '?again=1')});\nPromise.reject(new Error('once'));\n` + waitThenAlive);
  assert.equal(r.code, 0, r.err);
  assert.equal(lines(r.err, /Unhandled rejection/).length, 1, r.err);
});

test('it does not hide a real uncaught exception: that still ends the process', () => {
  const r = run('uncaught', `setTimeout(() => { throw new Error('truly uncaught'); }, 10);\n` + waitThenAlive);
  assert.notEqual(r.code, 0);
  assert.ok(!/alive/.test(r.out));
});

test('wiring: server.js loads the guard before anything that could start a socket', () => {
  const src = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  const g = src.indexOf("import './lib/crash-guard.js'");
  assert.ok(g > 0, 'server.js imports the guard');
  for (const later of ["from './lib/obs.js'", "from './lib/llm.js'", "from './lib/clinic-packs.js'"]) {
    assert.ok(src.indexOf(later) > g, 'guard comes before ' + later);
  }
});
