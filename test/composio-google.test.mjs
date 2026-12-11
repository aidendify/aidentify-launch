// CMP-1: with a server Composio key a user never signs in to Composio; after a Google sign-in the workplace offers one click each
// for Gmail, Calendar and Drive. A fake Composio API (same paths as test/composio-opendot.test.mjs) stands in for the real one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import { startServer } from './helpers.mjs';
import { composioUser } from '../lib/composio.js';

const PW = 'Clinic-pass-123!';

function fakeComposio() {
  const log = { links: [] };
  let n = 0;
  const srv = http.createServer(async (req, res) => {
    let body = ''; for await (const c of req) body += c; const b = body ? JSON.parse(body) : {};
    const p = new URL(req.url, 'http://localhost').pathname.replace(/^\/api\/v3\.1/, '');
    const send = (code, j) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(j)); };
    if (req.headers['x-api-key'] !== 'test-composio-key') return send(401, { error: { message: 'bad key' } });
    if (p === '/auth_configs' && req.method === 'POST') return send(200, { auth_config: { id: 'ac_' + b.toolkit.slug } });
    if (p === '/connected_accounts/link') { const id = 'ca_' + (++n); log.links.push(b); return send(200, { redirect_url: 'https://connect.example/' + id, connected_account_id: id }); }
    send(404, { error: { message: 'not found ' + p } });
  });
  return { srv, log };
}

test('server key: a user who never signed in to Composio can connect Gmail, Calendar and Drive as their own Composio user', async () => {
  const { srv, log } = fakeComposio();
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const s = await startServer({ RATE_LIMIT: 'off', COMPOSIO_API_KEY: 'test-composio-key', COMPOSIO_BASE_URL: 'http://127.0.0.1:' + srv.address().port + '/api/v3.1', APP_URL: 'https://aaas.example' });
  try {
    const tok = (await s.api('/api/auth/signup', { email: 'g@example.com', name: 'G', password: PW })).d.token;
    const info = await s.api('/api/connectors', undefined, tok);
    assert.equal(info.d.composio, true, 'the page is told the server has a Composio key');
    assert.equal(info.d.account, false, 'so personal Composio accounts are not used');
    assert.equal((await s.api('/api/connectors/account', undefined, tok)).status, 409, 'there is no "sign in to Composio" step');
    for (const c of ['gmail', 'gcal', 'gdrive']) {
      const r = await s.api('/api/connectors/start', { c }, tok);
      assert.equal(r.status, 200, c + ': ' + JSON.stringify(r.d));
    }
    assert.equal(log.links.length, 3, 'one Composio link per Google app');
    for (const l of log.links) assert.equal(l.user_id, composioUser('g@example.com'), 'each link belongs to this user\'s own hashed Composio id');
    assert.ok(!JSON.stringify(log.links).includes('g@example.com'), 'the email itself is never sent to Composio');
  } finally { await s.stop(); await new Promise((r) => srv.close(r)); }
});

test('no key: connecting still asks for the personal Composio sign-in (unchanged)', async () => {
  const s = await startServer({ RATE_LIMIT: 'off' });
  try {
    const tok = (await s.api('/api/auth/signup', { email: 'n@example.com', name: 'N', password: PW })).d.token;
    const info = await s.api('/api/connectors', undefined, tok);
    assert.equal(info.d.composio, false);
    const r = await s.api('/api/connectors/start', { c: 'gmail' }, tok);
    assert.equal(r.status, 409); assert.equal(r.d.error, 'composio_signin');
  } finally { await s.stop(); }
});

test('index.html: the Google apps card is shown only to Google users, in key mode, until dismissed, and is click-driven', () => {
  const h = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const card = h.slice(h.indexOf('function wpGoogleCard()'), h.indexOf('const wpGoogleRepaint'));
  for (const need of ['wpCnSrv.composio', 'user.google', "LS.get(wpGKey())==='1'", "WP_GOOGLE.filter(([k])=>!wpHasConn(k))"]) assert.ok(card.includes(need), 'card checks ' + need);
  assert.ok(h.includes("['gmail','Gmail'],['gcal','Calendar'],['gdrive','Drive']"), 'the three Google apps');
  assert.ok(h.includes("else if(act==='wpGoogleGo'){LS.set(wpGKey(),'o');wpCnAdd(t.dataset.k)}"), 'each button connects through the existing click-driven wpCnAdd');
  assert.ok(h.includes("else if(act==='wpGoogleNo'){LS.set(wpGKey(),'1');"), 'Not now is remembered in this browser');
  assert.ok(h.includes("SYNC.api('/api/connectors/prompt',{id:'google'})"), 'and saved on the account, so it does not return on another device');
  assert.ok(h.includes('<div id="wpGoogleStrip" style="display:contents">${wpGoogleCard()}</div>'), 'the card is on the workplace welcome');
  assert.ok(h.includes('wpGoogleRepaint();') && h.indexOf('wpGoogleRepaint();') < h.indexOf('function wpCnRow'), 'it repaints after every connector refresh');
  assert.ok(!card.includes('window.open') && !card.includes('/api/connectors/start'), 'the card itself opens nothing and calls nothing');
});

test('index.html: starting a connection from a card (no connector drawer open) does not throw and still shows a failure', () => {
  const h = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const open = h.slice(h.indexOf('function wpCnOpen(id)'), h.indexOf('function wpCnOpen(id)') + 400);
  assert.ok(open.includes("if(!$('#wpCnOv')){const e0=wpCnMsg[id];if(e0&&e0.err)say(e0.t);return}"), 'wpCnOpen returns early, with a toast for errors, when no drawer is open');
});
