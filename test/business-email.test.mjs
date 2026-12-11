// MAIL-1: email from any business mailbox by SMTP (Zoho, GoDaddy, Hostinger, Microsoft 365, a company server…).
// In-process: a fake mail server on 127.0.0.1 (allowed only with SMTP_ALLOW_PRIVATE=on), nothing leaves the machine.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { fakeSMTP } from './mocks.mjs';
import { guessMailServer, providerFromMx, imapFor } from '../lib/mail-presets.js';
import { connectorRoutes, privateIp } from '../lib/connectors.js';
import { sendEmail, mailSenderId, mailFromKey } from '../lib/mailer.js';

class HttpError extends Error { constructor(status, code, message) { super(message); this.status = status; this.code = code; } }
const memStore = () => { const m = new Map(); return { get: async (k) => (m.has(k) ? { k, v: m.get(k) } : null), put: async (k, v) => { if (v == null) m.delete(k); else m.set(k, v); }, listPrefix: async (p) => [...m.entries()].filter(([k]) => k.startsWith(p)).map(([k, v]) => ({ k, v })), raw: m }; };
const secret = async () => 'test-secret';
const OWNER = 'owner@acme.example';
let smtp;
const saveEnv = {};
const setEnv = (k, v) => { if (!(k in saveEnv)) saveEnv[k] = process.env[k]; if (v === undefined) delete process.env[k]; else process.env[k] = v; };
const connect = (st, fields) => connectorRoutes({ method: 'POST', pathname: '/api/connectors/key', query: new URLSearchParams(), headers: {}, st, secret, who: { email: OWNER }, HttpError, json: () => ({ c: 'smtp', fields }) });

before(async () => { smtp = await fakeSMTP(); setEnv('SMTP_ALLOW_PRIVATE', 'on'); setEnv('SMTP_IGNORE_TLS', 'true'); setEnv('SMTP_SECURE', 'false'); });
after(async () => { for (const [k, v] of Object.entries(saveEnv)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } await smtp.close(); });

test('the mail server is known from the address, or from the domain\'s MX record for a business domain', async () => {
  assert.equal((await guessMailServer('me@gmail.com')).host, 'smtp.gmail.com');
  const zoho = await guessMailServer('sales@acme.in', { resolveMx: async () => [{ exchange: 'mx.zoho.in', priority: 10 }] });
  assert.deepEqual([zoho.provider, zoho.host, zoho.port], ['zoho_in', 'smtp.zoho.in', 465]);
  const ms = await guessMailServer('hi@contoso.example', { resolveMx: async () => [{ exchange: 'contoso-example.mail.protection.outlook.com.' }] });
  assert.deepEqual([ms.provider, ms.host, ms.port], ['microsoft', 'smtp.office365.com', 587]);
  assert.equal((await guessMailServer('x@own.example', { resolveMx: async () => [{ exchange: 'mail.own.example' }] })).provider, '', 'an unknown provider is typed by the owner');
  assert.equal((await guessMailServer('x@nomx.example', { resolveMx: async () => { throw new Error('ENOTFOUND'); } })).provider, '');
  assert.equal(providerFromMx(['smtp.secureserver.net']), 'godaddy');
  assert.equal(imapFor('smtp.zoho.com'), 'imap.zoho.com');
});

test('private and loopback addresses are recognised (the form must not reach internal machines)', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.0.5', '172.20.1.1', '169.254.1.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1', '100.64.0.1']) assert.equal(privateIp(ip), true, ip);
  for (const ip of ['8.8.8.8', '172.32.0.1', '2607:f8b0::1']) assert.equal(privateIp(ip), false, ip);
});

test('without the test switch, an internal address or an unusual port is refused before any connection', async () => {
  setEnv('SMTP_ALLOW_PRIVATE', undefined);
  try {
    const st = memStore();
    await assert.rejects(connect(st, { user: 'sales@acme.example', pass: 'pw', host: '127.0.0.1', port: String(smtp.port) }), (e) => e.code === 'bad_host');
    await assert.rejects(connect(st, { user: 'sales@acme.example', pass: 'pw', host: 'smtp.zoho.com', port: '2525' }), (e) => e.code === 'bad_port');
    await assert.rejects(connect(st, { user: 'not-an-email', pass: 'pw', host: 'smtp.zoho.com', port: '465' }), (e) => e.code === 'bad_email');
    assert.equal(st.raw.size, 0, 'nothing saved');
  } finally { setEnv('SMTP_ALLOW_PRIVATE', 'on'); }
});

test('a wrong password is refused with a plain message and nothing is saved', async () => {
  const st = memStore();
  smtp.state.failAuth = true;
  try { await assert.rejects(connect(st, { user: 'sales@acme.example', pass: 'wrong', host: '127.0.0.1', port: String(smtp.port) }), (e) => e.code === 'bad_login' && /rejected this email and password/.test(e.message)); }
  finally { smtp.state.failAuth = false; }
  assert.equal(st.raw.size, 0);
});

test('a business mailbox is saved sealed, and emails go out from that address through its own server', async () => {
  const st = memStore();
  assert.deepEqual(await connect(st, { user: 'Sales@Acme.example', pass: 's3cret-pass', host: '127.0.0.1', port: String(smtp.port) }), { ok: true });
  const row = JSON.parse(st.raw.get('as_conn:' + OWNER)).smtp;
  assert.equal(row.acct, 'sales@acme.example');
  assert.equal(row.via, 'smtp');
  assert.ok(!JSON.stringify(row).includes('s3cret-pass'), 'the password is stored sealed');
  assert.equal(await mailSenderId(st, OWNER), 'smtp');
  const before = smtp.mails.length;
  const r = await sendEmail({ st, email: OWNER, secret, to: 'lead@buyer.example', subject: 'Hello', body: 'A short hello.', ownOnly: true });
  assert.match(r.via, /sales@acme\.example/);
  assert.equal(smtp.mails.length, before + 1);
  const m = smtp.mails.at(-1);
  assert.match(m.from, /sales@acme\.example/);
  assert.deepEqual(m.to, ['lead@buyer.example']);
});

test('with Gmail and a business mailbox both connected, the owner\'s "Send from" choice decides', async () => {
  const st = memStore();
  await connect(st, { user: 'sales@acme.example', pass: 'pw', host: '127.0.0.1', port: String(smtp.port) });
  assert.equal(st.raw.get(mailFromKey(OWNER)), 'smtp', 'connecting a business mailbox chooses it');
  const all = JSON.parse(st.raw.get('as_conn:' + OWNER)); all.gmail = { at: 1, acct: 'me@gmail.com', via: 'smtp', t: 'x' };
  st.raw.set('as_conn:' + OWNER, JSON.stringify(all));
  assert.equal(await mailSenderId(st, OWNER), 'smtp', 'default: the business mailbox');
  await st.put(mailFromKey(OWNER), 'gmail');
  assert.equal(await mailSenderId(st, OWNER), 'gmail');
  await st.put(mailFromKey(OWNER), 'outlook');
  assert.equal(await mailSenderId(st, OWNER), 'gmail', 'a choice that is not connected falls back to the default order (Gmail first)');
  await st.put(mailFromKey(OWNER), null);
  assert.equal(await mailSenderId(st, OWNER), 'gmail', 'with no choice an existing Gmail keeps sending');
});

test('the connections list shows the business address but never the password or server login', async () => {
  const st = memStore();
  await connect(st, { user: 'sales@acme.example', pass: 'top-secret-pw', host: '127.0.0.1', port: String(smtp.port) });
  const r = await connectorRoutes({ method: 'GET', pathname: '/api/connectors', query: new URLSearchParams(), headers: {}, st, secret, who: { email: OWNER }, HttpError, json: () => ({}) });
  const it = r.items.find((x) => x.id === 'smtp');
  assert.equal(it.acct, 'sales@acme.example');
  assert.ok(!JSON.stringify(r).includes('top-secret-pw'));
});

test('Settings › Integrations has a business email form that finds the server, and the page scripts parse', async () => {
  const fs = await import('node:fs'), path = await import('node:path'), vm = await import('node:vm');
  const { ROOT } = await import('./helpers.mjs');
  const html = fs.readFileSync(path.join(ROOT, 'clinic.html'), 'utf8');
  assert.match(html, /data-act="smtp-connect"/);
  assert.match(html, /data-act="smtp-guess"/);
  assert.match(html, /api\('\/api\/connectors\/mail-server'/);
  assert.match(html, /api\('\/api\/connectors\/key', \{ c: 'smtp'/);
  assert.match(html, /\$\{smtpCard\(items\)\}/);
  for (const m of html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)) assert.doesNotThrow(() => new vm.Script(m[1]));
});
