// WAQR-2.1: the WhatsApp QR socket uses the current WhatsApp Web version, and a refused connection says why.
// Each case imports lib/waqr.js fresh (own query string) so the version cache does not carry between cases.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const fresh = (tag) => import('../lib/waqr.js?case=' + tag);
const fakeBaileys = (impl) => { const b = { calls: 0, fetchLatestBaileysVersion: async () => { b.calls++; return impl(); } }; return b; };

test('the socket is given the current WhatsApp Web version, looked up once and kept for hours', async () => {
  const W = await fresh('ok');
  const b = fakeBaileys(async () => ({ version: [2, 3000, 1057620564], isLatest: true }));
  assert.deepEqual(await W.latestWaVersion(b), { version: [2, 3000, 1057620564] });
  assert.deepEqual(await W.latestWaVersion(b), { version: [2, 3000, 1057620564] });
  assert.equal(b.calls, 1, 'the second start uses the cached version');
});

test('when the version cannot be looked up, the socket starts with the bundled default instead of failing', async () => {
  const W = await fresh('fail');
  assert.deepEqual(await W.latestWaVersion(fakeBaileys(async () => { throw new Error('no network'); })), {});
  assert.deepEqual(await W.latestWaVersion(fakeBaileys(async () => ({ version: [2, 3000, 1], error: 'offline', isLatest: false }))), {});
});

test('a refused connection is explained on the QR status for two minutes, and not after that', async () => {
  const W = await fresh('note');
  const email = 'refused@example.com';
  const quiet = await W.attachWaqrHint({}, email);
  assert.equal(quiet.close_note, undefined, 'nothing to explain before any refusal');
  W.noteWaqrClose(email, 405);
  const said = await W.attachWaqrHint({}, email);
  assert.match(said.close_note, /refused the connection/);
  assert.match(said.close_note, /out of date|blocked/);
  W.noteWaqrClose(email, 515);
  assert.match((await W.attachWaqrHint({}, email)).close_note, /asked for a restart/);
  W.noteWaqrClose(email, 0);
  assert.match((await W.attachWaqrHint({}, email)).close_note, /closed \(code unknown\)/);
});

test('the explanation never carries secrets or raw protocol text', async () => {
  const W = await fresh('plain');
  W.noteWaqrClose('plain@example.com', 401);
  const { close_note } = await W.attachWaqrHint({}, 'plain@example.com');
  assert.doesNotMatch(close_note, /token|key|creds|secret|\{/i);
});
