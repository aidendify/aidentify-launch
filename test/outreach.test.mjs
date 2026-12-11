// OUT-1: the outreach agent. CSV in, one approval, rows sent under a cap, every row sent / pending / invalid.
// Nothing really leaves: mail goes to fakeSMTP, DNS is stubbed (OUTREACH_DNS_STUB), the AI is mocked.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startServer } from './helpers.mjs';
import { mockLLM, fakeSMTP } from './mocks.mjs';

process.env.OUTREACH_DNS_STUB = JSON.stringify({ 'nomx.example': false });
const O = await import('../lib/outreach.js');

const PW = 'Correct-Horse-42!', CRON = 'cron-test-secret';
const CSV = [
  'Business Name,Email',
  'Acme Traders,sales@acme.example',
  'Bad Syntax Co,not-an-email',
  'Typo Ltd,owner@gmial.com',
  'No MX Ltd,hi@nomx.example',
  'Dup Acme,SALES@acme.example',
  'Bounce Bros,bounce@good.example',
  'Zen Spa,hello@zen.example',
].join('\n');
const TPL = { subject: 'Hello {{business_name}}', body: 'Hi {{business_name}} team,\n\nWe would like to introduce {{sender_name}} and what we can do for you.\n\nReply if you are interested.' };
const rowsCsv = (n, tag = 'r') => ['Company,Email', ...Array.from({ length: n }, (_, i) => `Firm ${tag}${i},p${i}@${tag}.example`)].join('\n');

// ------------------------------------------------------------------ pure functions
test('csv: needs an email column, names are optional, files over the limit are refused', () => {
  assert.throws(() => O.parseOutreachCsv('Name,Phone\nA,123'), /email column/);
  assert.throws(() => O.parseOutreachCsv(''), /Upload a CSV/);
  assert.throws(() => O.parseOutreachCsv('Email'), /header row and at least one/);
  const p = O.parseOutreachCsv('Company name,E-mail ID\n"Acme, Inc",a@b.example\n');
  assert.deepEqual(p.raw, [{ n: 2, name: 'Acme, Inc', email: 'a@b.example' }]);
  assert.equal(O.parseOutreachCsv('Email\nx@y.example').raw[0].name, '');
  assert.throws(() => O.parseOutreachCsv('Email\n' + Array.from({ length: 2001 }, (_, i) => `a${i}@x.example`).join('\n')), /Up to 2000/);
});

test('rows: syntax, typo domain, duplicate, no-MX domain and opt-out are marked invalid with a reason', async () => {
  const rows = await O.classifyRows(O.parseOutreachCsv(CSV + '\nSpam Guy,gone@zen2.example\nTwo,a@x.example;b@x.example').raw, { optout: new Set(['gone@zen2.example']) });
  const by = Object.fromEntries(rows.map((r) => [r.name, r]));
  assert.equal(by['Acme Traders'].status, 'pending');
  assert.match(by['Bad Syntax Co'].reason, /Not a valid email/);
  assert.match(by['Typo Ltd'].reason, /did you mean owner@gmail\.com/);
  assert.match(by['No MX Ltd'].reason, /cannot receive email/);
  assert.match(by['Dup Acme'].reason, /Duplicate of row 2/);
  assert.equal(by['Dup Acme'].email, 'sales@acme.example', 'e-mail is lower-cased');
  assert.equal(by['Bounce Bros'].status, 'pending');
  assert.match(by['Spam Guy'].reason, /Opted out/);
  assert.match(by.Two.reason, /More than one address/);
  assert.deepEqual(rows.map((r) => r.n), [2, 3, 4, 5, 6, 7, 8, 9, 10], 'row numbers match the spreadsheet');
});

test('template: unknown merge fields and [placeholders] are refused; values cannot inject header lines or tags', () => {
  assert.equal(O.templateProblem(TPL), '');
  assert.match(O.templateProblem({ ...TPL, body: TPL.body + ' {{phone}}' }), /Unknown merge field \{\{phone\}\}/);
  assert.match(O.templateProblem({ ...TPL, body: 'Hi [Name], this is long enough to pass the length check.' }), /placeholder/);
  assert.match(O.templateProblem({ subject: 'x', body: TPL.body }), /subject/);
  const m = O.renderEmail({ subject: 'Hi {{business_name}}', body: TPL.body }, { name: 'Evil\r\nBcc: x@y.z <b>', email: 'a@b.example' }, 'Me & Co');
  assert.ok(!/[\r\n]/.test(m.subject), 'no line break in the subject');
  assert.ok(!m.body.includes('<b>'), 'no tags');
  assert.match(m.body, /reply STOP/);
  assert.equal(O.renderEmail({ subject: 'Hi {{business_name}}', body: TPL.body }, { name: '', email: 'a@b.example' }, 'Me').subject, 'Hi there');
});

test('send errors: refused address is invalid, mailbox trouble pauses, anything else retries', () => {
  const k = (e) => O._t.classifySendError(e).kind;
  assert.equal(k(Object.assign(new Error('550 5.1.1 user unknown'), { responseCode: 550, command: 'RCPT TO', rejected: ['a@b.c'] })), 'invalid');
  assert.equal(k(Object.assign(new Error('Invalid login'), { code: 'EAUTH', responseCode: 535 })), 'pause');
  assert.equal(k(Object.assign(new Error('x'), { responseCode: 421 })), 'pause');
  assert.equal(k(Object.assign(new Error('socket'), { code: 'ECONNECTION' })), 'pause');
  assert.equal(k(new Error('Gmail isn’t connected.')), 'pause');
  assert.equal(k(new Error('weird')), 'retry');
});

// a tiny in-memory store with the same update() contract as the real ones
const memStore = (c) => { const m = new Map([['as_outc:o@x.test:abc', { k: 'as_outc:o@x.test:abc', v: JSON.stringify(c) }]]);
  return { listPrefix: async (p) => [...m.values()].filter((x) => x.k.startsWith(p)), get: async (k) => m.get(k) || null, update: async (k, fn) => { const cur = m.get(k); const next = fn(cur ? cur.v : null); if (next === undefined) return cur && cur.v; m.set(k, { k, v: next }); return next; } }; };
test('claim: a row is claimed once; a row stuck in "sending" is never picked again and shows as check-manually', async () => {
  const old = Date.now() - 3600e3;
  const st = memStore({ id: 'abc', status: 'running', subject: 's', body: 'b', goal: 'demo', rows: [{ n: 2, email: 'a@x', status: 'sending', claimedAt: old }, { n: 3, email: 'b@x', status: 'pending' }] });
  const c1 = await O._t.claimNext(st, 'o@x.test', 'abc', Date.now());
  assert.equal(c1.n, 3);
  assert.equal(await O._t.claimNext(st, 'o@x.test', 'abc', Date.now()), null, 'nothing else to claim: the stuck row is not resent');
  const c = JSON.parse((await st.get('as_outc:o@x.test:abc')).v);
  assert.equal(c.rows[0].status, 'sending');
  assert.equal(O._t.rowView(c.rows[0], Date.now()).check, true);
  assert.equal(O._t.countsOf(c).check, 1);
  // a late result for a row that was reset meanwhile is dropped
  assert.equal(await O._t.settle(st, 'o@x.test', 'abc', { n: 3, claimedAt: 1 }, (r) => { r.status = 'sent'; }), undefined);
  // pausing between claim and result is not undone by the result
  await O._t.updC(st, 'o@x.test', 'abc', (x) => { x.status = 'paused'; });
  await O._t.settle(st, 'o@x.test', 'abc', c1, (r) => { r.status = 'sent'; });
  assert.equal(JSON.parse((await st.get('as_outc:o@x.test:abc')).v).status, 'paused');
});

// ------------------------------------------------------------------ the server
let llm, smtp, srv, capSrv, capSmtp, tok, tok2;
const draftReply = (r) => r.user.includes('[[outreach]]') ? (r.lastIsTool ? { text: 'Reported.' } : { tool: { name: 'outreach_status', args: {} } }) : (r.user.includes('Write one short business email') ? (r.user.includes('bad-field') ? { text: '{"subject":"Hi {{evil}}","body":"Hello {{evil}} this is a long enough body text."}' } : { text: 'Sure: {"subject":"Quick hello {{business_name}}","body":"Hello {{business_name}} team, we are {{sender_name}} and would love to help your business grow. Reply to talk."}' }) : null);
const mailEnv = (s) => ({ SMTP_HOST: '127.0.0.1', SMTP_PORT: String(s.port), SMTP_SECURE: 'false', SMTP_IGNORE_TLS: 'true', CRON_SECRET: CRON, OUTREACH_BOUNCE_SCAN: 'off', OUTREACH_GAP_MS: '0', RATE_LIMIT: 'off' });
test.before(async () => {
  [llm, smtp, capSmtp] = await Promise.all([mockLLM(draftReply), fakeSMTP(), fakeSMTP()]);
  srv = await startServer({ ...mailEnv(smtp), AI_PROVIDER: 'ollama', OLLAMA_BASE_URL: llm.url, OLLAMA_MODEL: 'mock', OUTREACH_DNS_STUB: process.env.OUTREACH_DNS_STUB, OUTREACH_PER_HOUR: '1000', OUTREACH_PER_DAY: '1000' });
  capSrv = await startServer({ ...mailEnv(capSmtp), AI_PROVIDER: 'mock', AI_MOCK: 'on', OUTREACH_DNS_STUB: process.env.OUTREACH_DNS_STUB, OUTREACH_PER_HOUR: '3', OUTREACH_PER_TICK: '10', OUTREACH_PER_DAY: '1000' });
});
test.after(async () => { await Promise.all([srv?.stop(), capSrv?.stop(), llm?.close(), smtp?.close(), capSmtp?.close()]); });

const signup = async (s, email) => (await s.api('/api/auth/signup', { email, name: 'Owner', password: PW })).d.token;
const connect = async (s, token, user = 'sender@mybiz.test') => { const r = await s.api('/api/connectors/key', { c: 'gmail', fields: { user, pass: 'abcdabcdabcdabcd' } }, token); assert.equal(r.status, 200, JSON.stringify(r.d)); };
const tick = async (s, now) => { const r = await fetch(s.base + '/api/cron/tick', { method: 'POST', headers: { authorization: 'Bearer ' + CRON, ...(now ? { 'x-test-now': String(now) } : {}) } }); return { status: r.status, d: await r.json().catch(() => null) }; };
const make = async (s, token, csv, over = {}) => { const r = await s.api('/api/outreach/campaigns', { name: 'Spring push', goal: 'demo', csv, ...TPL, ...over }, token); assert.equal(r.status, 200, JSON.stringify(r.d)); return r.d; };
const submit = async (s, token, id) => { const r = await s.api(`/api/outreach/campaigns/${id}/submit`, {}, token); assert.equal(r.status, 200, JSON.stringify(r.d)); return r.d.approval; };
const approve = (s, token, apId) => s.api('/api/agents/approval', { id: apId, decision: 'approve' }, token);
const get = async (s, token, id, q = '') => (await s.api(`/api/outreach/campaigns/${id}${q}`, undefined, token)).d;
const start = async (s, token, csv, over) => { const c = await make(s, token, csv, over); const ap = await submit(s, token, c.id); const d = await approve(s, token, ap.id); assert.equal(d.status, 200, JSON.stringify(d.d)); assert.equal(d.d.approval.status, 'done', JSON.stringify(d.d)); return c.id; };

test('setup: sign up, Gmail not connected yet', async () => {
  tok = await signup(srv, 'owner@mybiz.test'); tok2 = await signup(srv, 'other@else.test');
  assert.ok(tok && tok2);
  assert.equal((await srv.api('/api/outreach/status', undefined, tok)).d.gmail, false);
  assert.equal((await srv.api('/api/outreach/campaigns', undefined)).status, 401, 'sign-in required');
});

test('submit needs a connected Gmail', async () => {
  const c = await make(srv, tok, CSV);
  const r = await srv.api(`/api/outreach/campaigns/${c.id}/submit`, {}, tok);
  assert.equal(r.status, 400); assert.match(r.d.message || r.d.error || JSON.stringify(r.d), /Connect an email account/);
  await srv.api(`/api/outreach/campaigns/${c.id}/delete`, {}, tok);
  await connect(srv, tok);
  assert.equal((await srv.api('/api/outreach/status', undefined, tok)).d.gmail, true);
});

test('preview: counts and reasons, nothing is saved', async () => {
  const r = await srv.api('/api/outreach/preview', { csv: CSV }, tok);
  assert.equal(r.status, 200, JSON.stringify(r.d));
  assert.deepEqual([r.d.total, r.d.valid, r.d.invalid], [7, 3, 4]);
  assert.equal(r.d.invalidRows.length, 4);
  assert.ok(r.d.invalidRows.every((x) => x.reason));
  assert.equal((await srv.api('/api/outreach/campaigns', undefined, tok)).d.campaigns.length, 0);
  assert.equal((await srv.api('/api/outreach/preview', { csv: 'Name\nA' }, tok)).status, 400);
});

test('draft: Chief writes the message; bad AI output falls back to the built-in wording', async () => {
  const a = await srv.api('/api/outreach/draft', { goal: 'demo' }, tok);
  assert.equal(a.d.source, 'chief'); assert.match(a.d.subject, /\{\{business_name\}\}/);
  assert.equal(O.templateProblem(a.d), '');
  const b = await srv.api('/api/outreach/draft', { goal: 'enquiry', note: 'bad-field' }, tok);
  assert.equal(b.d.source, 'template'); assert.equal(O.templateProblem(b.d), '');
});

test('create: server re-validates the template and the file', async () => {
  const bad = (over) => srv.api('/api/outreach/campaigns', { name: 'x1', goal: 'demo', csv: CSV, ...TPL, ...over }, tok);
  assert.equal((await bad({ body: TPL.body + ' {{phone}}' })).status, 400);
  assert.equal((await bad({ csv: 'Email\nnope\nnope2' })).status, 400);
  assert.equal((await bad({ name: '' })).status, 400);
});

let CID, APID;
test('nothing is sent before approval', async () => {
  const c = await make(srv, tok, CSV); CID = c.id;
  assert.equal(c.status, 'draft'); assert.deepEqual([c.counts.total, c.counts.pending, c.counts.invalid, c.counts.sent], [7, 3, 4, 0]);
  const ap = await submit(srv, tok, CID); APID = ap.id;
  assert.equal(ap.kind, 'outreach'); assert.equal(ap.samples.length, 3); assert.match(ap.samples[0].body, /Hi Acme Traders team/);
  assert.equal((await get(srv, tok, CID)).status, 'awaiting_approval');
  await tick(srv); await tick(srv);
  assert.equal(smtp.mails.length, 0, 'a campaign that is waiting for approval sends nothing');
  const list = (await srv.api('/api/agents/approvals?status=pending', undefined, tok)).d;
  assert.equal(list.items.find((a) => a.id === APID).campaignId, CID);
});

test('a campaign is never approved in a batch', async () => {
  const r = await srv.api('/api/agents/approvals/batch', { ids: [APID], decision: 'approve' }, tok);
  assert.equal(r.d.results[0].error, 'single_only');
  assert.equal((await get(srv, tok, CID)).status, 'awaiting_approval');
});

test('approve -> the agent sends; refused address becomes invalid; the three statuses add up', async () => {
  smtp.state.rejectRcpt = (a) => a.startsWith('bounce@');
  const d = await approve(srv, tok, APID);
  assert.equal(d.d.approval.status, 'done'); assert.match(d.d.approval.result, /3 emails/);
  assert.equal((await get(srv, tok, CID)).status, 'running');
  const t = await tick(srv); assert.equal(t.status, 200, JSON.stringify(t.d));
  const c = await get(srv, tok, CID);
  assert.equal(c.status, 'done');
  assert.deepEqual([c.counts.sent, c.counts.pending, c.counts.invalid], [2, 0, 5]);
  const by = Object.fromEntries(c.rows.map((r) => [r.name, r]));
  assert.equal(by['Acme Traders'].status, 'sent'); assert.ok(by['Acme Traders'].sentAt);
  assert.equal(by['Zen Spa'].status, 'sent');
  assert.equal(by['Bounce Bros'].status, 'invalid'); assert.match(by['Bounce Bros'].reason, /Rejected by the mail server/);
  assert.equal(smtp.mails.length, 2);
  const m = smtp.mails.find((x) => x.to.some((a) => a.includes('sales@acme.example')));
  assert.ok(m, 'went to the right address'); assert.match(m.data, /Hi Acme Traders team/); assert.match(m.data, /reply STOP/);
  assert.match(m.data, /Subject: Hello Acme Traders/);
  assert.ok(!/\{\{/.test(m.data), 'every merge field is filled');
  smtp.state.rejectRcpt = null;
  // status filters, search, export
  assert.equal((await get(srv, tok, CID, '?status=sent')).total, 2);
  assert.equal((await get(srv, tok, CID, '?status=invalid')).total, 5);
  assert.equal((await get(srv, tok, CID, '?q=zen')).total, 1);
  const ex = await fetch(srv.base + `/api/outreach/campaigns/${CID}/export`, { headers: { authorization: 'Bearer ' + tok } });
  const txt = await ex.text(); assert.equal(ex.status, 200); assert.match(txt, /row,business,email,status,reason,sent_at/); assert.match(txt, /Acme Traders,sales@acme\.example,sent/);
  // the approval is the audit trail
  const aud = (await get(srv, tok, CID)).audit.map((x) => x.ev); assert.ok(aud.includes('submitted') && aud.includes('approved') && aud.includes('finished'));
  // a second tick sends nothing more
  await tick(srv); assert.equal(smtp.mails.length, 2);
});

test('pause during a tick is not overwritten and no row is sent twice (two ticks at once)', async () => {
  const before = smtp.mails.length;
  const id = await start(srv, tok, rowsCsv(4, 'pz'));
  smtp.state.delay = 350;
  const running = tick(srv);
  await new Promise((r) => setTimeout(r, 150));
  const p = await srv.api(`/api/outreach/campaigns/${id}/pause`, {}, tok); assert.equal(p.d.status, 'paused');
  await running; smtp.state.delay = 0;
  const c = await get(srv, tok, id);
  assert.equal(c.status, 'paused', 'the result of the in-flight send did not flip it back to running');
  assert.deepEqual([c.counts.sent, c.counts.pending], [1, 3]);
  assert.equal(smtp.mails.length - before, 1);
  assert.equal((await srv.api(`/api/outreach/campaigns/${id}/resume`, {}, tok)).d.status, 'running');
  await Promise.all([tick(srv), tick(srv)]);
  const d = await get(srv, tok, id);
  assert.deepEqual([d.counts.sent, d.counts.pending], [4, 0]);
  const to = smtp.mails.slice(before).map((m) => m.to[0]);
  assert.equal(to.length, 4); assert.equal(new Set(to).size, 4, 'each recipient got exactly one email');
});

test('Gmail sign-in fails: the campaign pauses, rows stay pending, nothing is lost; resume continues', async () => {
  const id = await start(srv, tok, rowsCsv(3, 'au'));
  smtp.state.failAuth = true;
  await tick(srv);
  let c = await get(srv, tok, id);
  assert.equal(c.status, 'paused'); assert.match(c.pausedReason, /Reconnect your email/);
  assert.deepEqual([c.counts.sent, c.counts.pending, c.counts.invalid], [0, 3, 0]);
  smtp.state.failAuth = false;
  await srv.api(`/api/outreach/campaigns/${id}/resume`, {}, tok); await tick(srv);
  c = await get(srv, tok, id); assert.deepEqual([c.status, c.counts.sent], ['done', 3]);
});

test('editing the message after submit withdraws the approval; the old approval cannot start it', async () => {
  const c = await make(srv, tok, rowsCsv(2, 'ed')); const ap = await submit(srv, tok, c.id);
  const e = await srv.api(`/api/outreach/campaigns/${c.id}/template`, { subject: 'A new subject', body: TPL.body + ' P.S. we are open on weekends.' }, tok);
  assert.equal(e.status, 200); assert.equal(e.d.status, 'draft');
  const declined = (await srv.api('/api/agents/approvals?status=declined', undefined, tok)).d.items;
  assert.ok(declined.find((a) => a.id === ap.id), 'the old approval is withdrawn');
  const before = smtp.mails.length;
  const d = await approve(srv, tok, ap.id); assert.equal(d.d.approval.status, 'declined');
  await tick(srv); assert.equal(smtp.mails.length, before); assert.equal((await get(srv, tok, c.id)).status, 'draft');
  // declining sends the campaign back to draft too
  const ap2 = await submit(srv, tok, c.id);
  const r = await srv.api('/api/agents/approval', { id: ap2.id, decision: 'reject' }, tok);
  assert.equal(r.d.approval.status, 'declined'); assert.equal((await get(srv, tok, c.id)).status, 'draft');
  // a started campaign's message cannot be changed
  const id = await start(srv, tok, rowsCsv(1, 'lk'));
  assert.equal((await srv.api(`/api/outreach/campaigns/${id}/template`, TPL, tok)).status, 400);
});

test('opt-out: pending rows are skipped and the address is refused in later uploads', async () => {
  const c = await make(srv, tok, rowsCsv(3, 'oo'));
  const r = await srv.api('/api/outreach/optout', { email: 'P1@oo.example' }, tok); assert.equal(r.status, 200);
  const d = await get(srv, tok, c.id);
  assert.equal(d.rows.find((x) => x.email === 'p1@oo.example').reason, 'Opted out');
  const c2 = await make(srv, tok, rowsCsv(2, 'oo')); assert.equal(c2.counts.invalid, 1);
});

test('other accounts cannot see or control a campaign', async () => {
  assert.equal((await srv.api('/api/outreach/campaigns', undefined, tok2)).d.campaigns.length, 0);
  assert.equal((await srv.api(`/api/outreach/campaigns/${CID}`, undefined, tok2)).status, 404);
  assert.equal((await srv.api(`/api/outreach/campaigns/${CID}/pause`, {}, tok2)).status, 404);
  assert.equal((await srv.api(`/api/outreach/campaigns/${CID}/export`, undefined, tok2)).status, 404);
  const raw = await srv.api('/api/data', undefined, tok); // the generic sync never exposes campaign rows
  assert.ok(!JSON.stringify(raw.d || {}).includes('as_outc:'));
});

test('caps: no more than the hourly cap, and sending continues when the hour has passed', async () => {
  const t0 = await signup(capSrv, 'cap@mybiz.test'); await connect(capSrv, t0);
  const id = await start(capSrv, t0, rowsCsv(7, 'cp'));
  const now = Date.now();
  await tick(capSrv, now); assert.equal(capSmtp.mails.length, 3);
  await tick(capSrv, now + 60e3); assert.equal(capSmtp.mails.length, 3, 'the cap holds inside the hour');
  let c = await get(capSrv, t0, id); assert.deepEqual([c.counts.sent, c.counts.pending, c.status], [3, 4, 'running']);
  assert.equal(c.etaDays, 1);
  await tick(capSrv, now + 2 * 3600e3); assert.equal(capSmtp.mails.length, 6);
  await tick(capSrv, now + 4 * 3600e3); assert.equal(capSmtp.mails.length, 7);
  c = await get(capSrv, t0, id); assert.deepEqual([c.counts.sent, c.status], [7, 'done']);
});

test('deleting an account removes its campaigns and opt-out list', async () => {
  const t = await signup(srv, 'gone@mybiz.test'); await connect(srv, t, 'gone@mybiz.test');
  const c = await make(srv, t, rowsCsv(2, 'dl')); await srv.api('/api/outreach/optout', { email: 'x@dl.example' }, t);
  await new Promise((r) => setTimeout(r, 300));
  const file = path.join(srv.dir, 'data', 'kv.json');
  assert.ok(fs.readFileSync(file, 'utf8').includes('as_outc:gone@mybiz.test:' + c.id));
  const del = await srv.api('/api/auth/delete', { password: PW }, t); assert.equal(del.status, 200, JSON.stringify(del.d));
  await new Promise((r) => setTimeout(r, 400));
  const after = fs.readFileSync(file, 'utf8');
  assert.ok(!after.includes('as_outc:gone@mybiz.test'), 'campaign rows are gone'); assert.ok(!after.includes('as_outopt:gone@mybiz.test'));
});

// ------------------------------------------------------------------ the owner-app page (rule 6: same layout for every industry)
test('owner app: Outreach is a tab directly below CRM, CRM is untouched, and no industry branch was added', () => {
  const html = fs.readFileSync(new URL('../clinic.html', import.meta.url), 'utf8');
  const nav = html.match(/const NAV = \[(.*?)\];/)[1];
  assert.match(nav, /\['crm', 'CRM'\], \['outreach', 'Outreach'\], \['social'/);
  assert.match(html, /const SCREENS = \['crm','outreach',/);
  assert.match(html, /crm, outreach: outreachPage/);
  const block = html.slice(html.indexOf('// ---- OUT-1: Outreach'), html.indexOf('// Skills: standing instructions'));
  assert.ok(block.length > 3000);
  assert.ok(!/state\.role\s*===|role\s*===/.test(block), 'layout code does not branch on industry');
  assert.ok(/esc\((d\.channel === 'whatsapp' \? r\.phone : )?r\.email\)|esc\(r\.email\)/.test(block) && /esc\(r\.name/.test(block), 'CSV-derived cells are escaped');
  assert.ok(/esc\(d\.channel === 'whatsapp' \? r\.phone : r\.email\)/.test(block), 'the phone or email cell is escaped');
});

test('Chief can report on outreach (read-only) and has no tool that sends it', async () => {
  const r = await srv.api('/api/workplace/chat', { message: '[[outreach]] how is my outreach going?' }, tok);
  assert.equal(r.status, 200, JSON.stringify(r.d));
  const call = llm.calls.filter((c) => c.user.includes('[[outreach]]')).pop();
  assert.ok(call.tools.includes('outreach_status'));
  assert.ok(!call.tools.some((n) => /outreach/.test(n) && !['outreach_status', 'outreach_rows'].includes(n)), 'only the read-only tools (status, and ACT-14 rows with the reason for each)');
  const toolMsg = [...call.messages].reverse().find((m) => m.role === 'tool');
  assert.match(JSON.stringify(toolMsg.content), /Spring push”: done. 3 sent, 0 pending, 0 invalid of 3 rows/);
});

test('bounces: a failure notice marks the SENT row invalid; delay notices and ordinary mail are ignored', async () => {
  const dsn = { title: 'Delivery Status Notification (Failure)', text: 'Email from Mail Delivery Subsystem <mailer-daemon@googlemail.com> on Fri, 04 Dec 2026 10:00:00 GMT. Subject: Delivery Status Notification (Failure). Preview: Address not found Your message wasn’t delivered to Bad@Nowhere.example because the address couldn’t be found, or is unable to receive mail.' };
  assert.deepEqual(O._t.parseBounce(dsn), { email: 'bad@nowhere.example', reason: 'Bounced: Address not found' });
  assert.equal(O._t.parseBounce({ title: 'Delivery Status Notification (Delay)', text: 'Email from Mail Delivery Subsystem <mailer-daemon@googlemail.com>. Preview: Delivery incomplete to a@b.example' }), null);
  assert.equal(O._t.parseBounce({ title: 'Lunch?', text: 'Email from Sam <sam@x.example>. Preview: see you at noon' }), null);
  const now = Date.now();
  const st = memStore({ id: 'abc', status: 'done', subject: 's', body: 'b', goal: 'demo', rows: [{ n: 2, email: 'bad@nowhere.example', status: 'sent', sentAt: now - 1000 }, { n: 3, email: 'ok@fine.example', status: 'sent', sentAt: now - 1000 }, { n: 4, email: 'bad@nowhere.example', status: 'invalid', reason: 'Duplicate of row 2' }] });
  assert.equal(await O.applyBounces(st, 'o@x.test', [O._t.parseBounce(dsn)], now), 1);
  const c = JSON.parse((await st.get('as_outc:o@x.test:abc')).v);
  assert.deepEqual(c.rows.map((r) => r.status), ['invalid', 'sent', 'invalid']);
  assert.equal(c.rows[0].reason, 'Bounced: Address not found'); assert.equal(c.rows[0].bounced, true);
  assert.equal(c.rows[2].reason, 'Duplicate of row 2', 'a row that was never sent keeps its own reason');
  assert.equal(await O.applyBounces(st, 'o@x.test', [O._t.parseBounce(dsn)], now), 0, 'applying twice changes nothing');
});
