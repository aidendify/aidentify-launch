// MAIL-3: outreach sends from whichever mailbox the owner connected (business email, Outlook, Gmail), and the owner
// picks "Send from" when there are several. Nothing leaves: mail goes to fakeSMTP on 127.0.0.1 (SMTP_ALLOW_PRIVATE=on).
import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.mjs';
import { fakeSMTP } from './mocks.mjs';

const PW = 'Correct-Horse-42!', CRON = 'cron-test-secret';
const TPL = { subject: 'Hello {{business_name}}', body: 'Hi {{business_name}} team,\n\nWe would like to introduce {{sender_name}} and what we can do for you.\n\nReply if you are interested.' };
const WA_BODY = 'Hello {{business_name}} team, we would love to help your business grow this month.';
let srv, smtp, tok, waTok;

const tick = async () => { const r = await fetch(srv.base + '/api/cron/tick', { method: 'POST', headers: { authorization: 'Bearer ' + CRON } }); return { status: r.status, d: await r.json().catch(() => null) }; };
const ok = (r) => { assert.equal(r.status, 200, JSON.stringify(r.d)); return r.d; };
const status = async (t = tok) => ok(await srv.api('/api/outreach/status', undefined, t));

test.before(async () => {
  smtp = await fakeSMTP();
  srv = await startServer({ SMTP_HOST: '127.0.0.1', SMTP_PORT: String(smtp.port), SMTP_SECURE: 'false', SMTP_IGNORE_TLS: 'true', SMTP_ALLOW_PRIVATE: 'on',
    AI_PROVIDER: 'mock', AI_MOCK: 'on', CHANNELS_MOCK: 'on', CRON_SECRET: CRON, OUTREACH_DNS_STUB: '{}', OUTREACH_GAP_MS: '0', OUTREACH_BOUNCE_SCAN: 'off', OUTREACH_PER_TICK: '50', OUTREACH_PER_HOUR: '1000', OUTREACH_PER_DAY: '1000', RATE_LIMIT: 'off' });
  tok = (await srv.api('/api/auth/signup', { email: 'owner@acme.example', name: 'Owner', password: PW })).d.token;
  waTok = (await srv.api('/api/auth/signup', { email: 'wa-only@acme.example', name: 'Owner', password: PW })).d.token;
});
test.after(async () => { await srv?.stop(); await smtp?.close(); });

test('without any mailbox, outreach asks for an email account (not only Gmail)', async () => {
  const s = await status();
  assert.equal(s.mailbox, null);
  const c = ok(await srv.api('/api/outreach/campaigns', { name: 'No box', goal: 'demo', csv: 'Company,Email\nAcme,sales@buyer.example', ...TPL }, tok));
  const r = await srv.api(`/api/outreach/campaigns/${c.id}/submit`, {}, tok);
  assert.equal(r.status, 400);
  assert.match(r.d.message, /Connect an email account first/);
  assert.match(r.d.message, /Outlook/);
  await srv.api(`/api/outreach/campaigns/${c.id}/delete`, {}, tok);
});

test('a business mailbox alone runs a campaign: approval names it, and every email goes out from that address', async () => {
  ok(await srv.api('/api/connectors/key', { c: 'smtp', fields: { user: 'sales@acme.example', pass: 'pw-123', host: '127.0.0.1', port: String(smtp.port) } }, tok));
  const s = await status();
  assert.deepEqual(s.mailbox, { id: 'smtp', name: 'Business email', acct: 'sales@acme.example' });
  const c = ok(await srv.api('/api/outreach/campaigns', { name: 'Biz push', goal: 'demo', csv: 'Company,Email\nOne Ltd,one@buyer.example\nTwo Ltd,two@buyer.example', ...TPL }, tok));
  const ap = ok(await srv.api(`/api/outreach/campaigns/${c.id}/submit`, {}, tok)).approval;
  assert.match(ap.summary, /from sales@acme\.example/);
  ok(await srv.api('/api/agents/approval', { id: ap.id, decision: 'approve' }, tok));
  const before = smtp.mails.length;
  const t = await tick(); assert.equal(t.status, 200, JSON.stringify(t.d));
  const sent = smtp.mails.slice(before);
  assert.equal(sent.length, 2);
  for (const m of sent) assert.match(m.from, /sales@acme\.example/);
  assert.deepEqual(sent.map((m) => m.to[0]).sort(), ['one@buyer.example', 'two@buyer.example']);
});

test('with two mailboxes, "Send from" picks which one sends; an unconnected choice is refused', async () => {
  ok(await srv.api('/api/connectors/key', { c: 'gmail', fields: { user: 'me@gmail.com', pass: 'abcdabcdabcdabcd' } }, tok));
  let s = await status();
  assert.deepEqual(s.mailboxes.map((m) => m.id).sort(), ['gmail', 'smtp']);
  assert.equal(s.mailbox.id, 'smtp', 'the business mailbox the owner connected stays the choice');
  const r = ok(await srv.api('/api/outreach/mail-from', { id: 'gmail' }, tok));
  assert.equal(r.mailbox.acct, 'me@gmail.com');
  s = await status(); assert.equal(s.mailbox.id, 'gmail');
  const c = ok(await srv.api('/api/outreach/campaigns', { name: 'Gmail push', goal: 'demo', csv: 'Company,Email\nThree Ltd,three@buyer.example', ...TPL }, tok));
  const ap = ok(await srv.api(`/api/outreach/campaigns/${c.id}/submit`, {}, tok)).approval;
  assert.match(ap.summary, /from me@gmail\.com/);
  ok(await srv.api('/api/agents/approval', { id: ap.id, decision: 'approve' }, tok));
  const before = smtp.mails.length;
  await tick();
  assert.match(smtp.mails.slice(before)[0].from, /me@gmail\.com/);
  const bad = await srv.api('/api/outreach/mail-from', { id: 'outlook' }, tok);
  assert.equal(bad.status, 400);
  assert.match(bad.d.message, /not connected/);
});

test('a paused WhatsApp campaign resumes without any email account connected', async () => {
  ok(await srv.api('/api/channels/whatsapp-qr/mock', { action: 'link', owner: '9198765 43210' }, waTok));
  const c = ok(await srv.api('/api/outreach/campaigns', { name: 'WA push', goal: 'demo', channel: 'whatsapp', body: WA_BODY, csv: 'Business,Phone\nAcme,98765 11111\nBeta,98765 22222' }, waTok));
  const ap = ok(await srv.api(`/api/outreach/campaigns/${c.id}/submit`, {}, waTok)).approval;
  ok(await srv.api('/api/agents/approval', { id: ap.id, decision: 'approve' }, waTok));
  ok(await srv.api(`/api/outreach/campaigns/${c.id}/pause`, {}, waTok));
  const r = await srv.api(`/api/outreach/campaigns/${c.id}/resume`, {}, waTok);
  assert.equal(r.status, 200, JSON.stringify(r.d));
  assert.equal(r.d.status, 'running');
});

test('the Outreach screen names the mailbox and offers "Send from"', async () => {
  const fs = await import('node:fs'), path = await import('node:path'), vm = await import('node:vm');
  const { ROOT } = await import('./helpers.mjs');
  const html = fs.readFileSync(path.join(ROOT, 'clinic.html'), 'utf8');
  assert.match(html, /No email account is connected/);
  assert.match(html, /data-out-mailfrom/);
  assert.match(html, /api\('\/api\/outreach\/mail-from'/);
  assert.doesNotMatch(html, /will go out from your Gmail/);
  for (const m of html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)) assert.doesNotThrow(() => new vm.Script(m[1]));
});

test('an approved campaign keeps the mailbox it was approved for, even after another mailbox is connected and chosen', async () => {
  const t3 = (await srv.api('/api/auth/signup', { email: 'gm-owner@acme.example', name: 'Owner', password: PW })).d.token;
  ok(await srv.api('/api/connectors/key', { c: 'gmail', fields: { user: 'gm-owner@gmail.com', pass: 'abcdabcdabcdabcd' } }, t3));
  const c = ok(await srv.api('/api/outreach/campaigns', { name: 'Gmail only', goal: 'demo', csv: 'Company,Email\nFour Ltd,four@buyer.example\nFive Ltd,five@buyer.example', ...TPL }, t3));
  const ap = ok(await srv.api(`/api/outreach/campaigns/${c.id}/submit`, {}, t3)).approval;
  assert.match(ap.summary, /from gm-owner@gmail\.com/);
  ok(await srv.api('/api/agents/approval', { id: ap.id, decision: 'approve' }, t3));
  // after approval the owner connects a business mailbox (which becomes the choice for new sends)
  ok(await srv.api('/api/connectors/key', { c: 'smtp', fields: { user: 'sales@gm-owner.example', pass: 'pw', host: '127.0.0.1', port: String(smtp.port) } }, t3));
  assert.equal((await status(t3)).mailbox.id, 'smtp');
  const before = smtp.mails.length;
  await tick();
  const sent = smtp.mails.slice(before).filter((m) => /buyer\.example/.test(m.to[0]) && /four|five/.test(m.to[0]));
  assert.equal(sent.length, 2);
  for (const m of sent) assert.match(m.from, /gm-owner@gmail\.com/, 'still from the approved Gmail');
});
