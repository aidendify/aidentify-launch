// Outreach agent (OUT-1): the owner uploads a CSV of businesses (name + email), Chief drafts one business email with merge fields,
// the owner approves the campaign once, and the agent then sends row by row from the owner's OWN connected mailbox (Gmail, Outlook or business email, MAIL-3) under a daily cap.
// Every row ends up sent, pending or invalid, and the dashboard (clinic.html › Outreach) shows which.
//
// Rules this file keeps (see CLAUDE.md):
//   rule 5  e-mail syntax comes from lib/onboarding-rules.js (globalThis.OBRules.email); the server re-checks everything the page sends
//   rule 7  nothing leaves without approval: submit() queues ONE approval (kind 'outreach'); sending starts only from decideOne -> onOutreachDecision
//   rule 4  nothing secret is stored here; the mailbox credentials stay sealed in lib/connectors.js
// Storage: one KV row per campaign, as_outc:<email>:<id>; the opt-out list is as_outopt:<email>.
// Safety: a per-account lock + a claim on each row before it is sent (status 'sending'), so a row can never go out twice and a
// Pause click during a tick is never overwritten. A row stuck in 'sending' after a crash is shown as "check manually" and never auto-resent.
import crypto from 'node:crypto';
import { reach } from './tenancy.js';
import dns from 'node:dns/promises';
import './onboarding-rules.js';
import { parseCsv, csvCell } from './leads.js';
import { isEmail, outerBlock } from './text.js';
import { sendEmail, sendableMailIds, mailSenderId, mailFromKey, MAIL_SENDER_NAMES } from './mailer.js';
import { connectedIds, connectedList, gmailSenderMissing } from './connectors.js';
import { addApproval } from './appr-store.js';
import { recordActivity } from './customer-activity.js';
import { sendToCustomer, waqrLinked, WAQR_LIMITS } from './waqr.js';
import { gmailNoMailbox, NO_MAILBOX_MSG } from './composio.js';

const env = (k, d = '') => (process.env[k] ?? d).toString().trim();
const numEnv = (k, d) => { const n = Number(env(k)); return env(k) !== '' && Number.isFinite(n) && n >= 0 ? n : d; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const parse = (s, d) => { try { return s == null ? d : JSON.parse(s); } catch { return d; } };

export const MAX_ROWS = 2000, MAX_CSV = 3_000_000, MAX_CAMPAIGNS = 20, PAGE = 50, STUCK_MS = 15 * 60e3;
export const limits = () => ({ perHour: numEnv('OUTREACH_PER_HOUR', 20), perDay: numEnv('OUTREACH_PER_DAY', 100), gapMs: numEnv('OUTREACH_GAP_MS', 3000), perTick: numEnv('OUTREACH_PER_TICK', 5) });
export const GOALS = { promotional: 'Promotional offer', demo: 'Demo request', enquiry: 'Business enquiry', marketing: 'Marketing introduction' };
const FIELDS = ['business_name', 'sender_name'];

const bad = (message) => Object.assign(new Error(message), { bad: true });
const KEY = (email, id) => 'as_outc:' + email + ':' + id;
const OPT = (email) => 'as_outopt:' + email;
const uid = () => crypto.randomBytes(6).toString('hex');

// ---------------------------------------------------------------- CSV -> rows
const norm = (h) => String(h || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const NAME_COLS = ['business name', 'business', 'company name', 'company', 'organisation', 'organization', 'firm', 'client', 'name'];
const EMAIL_COLS = ['email', 'e mail', 'email id', 'e mail id', 'email address', 'e mail address', 'emailid', 'business email', 'contact email', 'mail'];
const clean = (v, n = 120) => String(v == null ? '' : v).replace(/^'(?=[=+\-@])/, '').replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);

// WhatsApp campaigns read a phone column instead of an email column
const PHONE_COLS = ['phone', 'phone number', 'mobile', 'mobile number', 'whatsapp', 'whatsapp number', 'contact number', 'contact phone'];
export const CHANNELS = ['email', 'whatsapp'];

export function parseOutreachCsv(text, channel = 'email') {
  text = String(text || '');
  if (!text.trim()) throw bad(channel === 'whatsapp' ? 'Upload a CSV file with business names and phone numbers.' : 'Upload a CSV file with business names and emails.');
  if (text.length > MAX_CSV) throw bad('The file is too big (max about 3 MB).');
  const rows = parseCsv(text);
  if (rows.length < 2) throw bad('The CSV needs a header row and at least one business.');
  if (rows.length - 1 > MAX_ROWS) throw bad(`Up to ${MAX_ROWS} businesses per campaign.`);
  const head = rows[0].map(norm);
  if (channel === 'whatsapp') {
    const pi = PHONE_COLS.map((c) => head.indexOf(c)).find((i) => i >= 0);
    if (pi === undefined) throw bad('The CSV needs a phone column (“Phone”, “Mobile” or “WhatsApp”) in the first row.');
    const ni0 = NAME_COLS.map((c) => head.indexOf(c)).find((i) => i >= 0);
    return { columns: { name: ni0 === undefined ? '' : rows[0][ni0].trim(), phone: rows[0][pi].trim() }, raw: rows.slice(1).map((r, i) => ({ n: i + 2, name: ni0 === undefined ? '' : clean(r[ni0]), phone: String(r[pi] ?? '').trim() })) };
  }
  const ei = EMAIL_COLS.map((c) => head.indexOf(c)).find((i) => i >= 0);
  if (ei === undefined) throw bad('The CSV needs an email column (“Email”, “Email ID” or “Email address”) in the first row.');
  const ni = NAME_COLS.map((c) => head.indexOf(c)).find((i) => i >= 0);
  return { columns: { name: ni === undefined ? '' : rows[0][ni].trim(), email: rows[0][ei].trim() }, raw: rows.slice(1).map((r, i) => ({ n: i + 2, name: ni === undefined ? '' : clean(r[ni]), email: String(r[ei] ?? '').trim() })) };
}

const TYPOS = { 'gmial.com': 'gmail.com', 'gmai.com': 'gmail.com', 'gamil.com': 'gmail.com', 'gmaill.com': 'gmail.com', 'gnail.com': 'gmail.com', 'gmail.con': 'gmail.com', 'gmail.cmo': 'gmail.com', 'yahooo.com': 'yahoo.com', 'yaho.com': 'yahoo.com', 'yahoo.con': 'yahoo.com', 'hotmial.com': 'hotmail.com', 'hotmal.com': 'hotmail.com', 'hotmail.con': 'hotmail.com', 'outlok.com': 'outlook.com', 'outloook.com': 'outlook.com', 'outlook.con': 'outlook.com' };

// WhatsApp rows [{n,name,phone}] -> same statuses as email rows. optout: email addresses; waOut: phone digits to skip
// (outreach's own list plus the clinic's WhatsApp STOP list). Numbers are checked for shape only, no network lookup.
export function classifyPhoneRows(raw, { optout = new Set(), waOut = new Set() } = {}) {
  const R = globalThis.OBRules, seen = new Map(), out = [];
  for (const r of raw) {
    const row = { n: r.n, name: r.name, phone: '', email: '', status: 'pending', reason: '', attempts: 0 };
    const digits = R.intlPhone(r.phone);
    row.phone = digits;
    if (!String(r.phone || '').trim()) { row.status = 'invalid'; row.reason = 'Phone is empty'; }
    else if (!digits) { row.status = 'invalid'; row.reason = 'Not a phone number (10-digit mobile, or with country code)'; }
    else if (seen.has(digits)) { row.status = 'invalid'; row.reason = `Duplicate of row ${seen.get(digits)}`; }
    else if (optout.has(digits) || waOut.has(digits)) { row.status = 'invalid'; row.reason = 'Opted out earlier'; seen.set(digits, r.n); }
    else seen.set(digits, r.n);
    out.push(row);
  }
  return out;
}

// ---------------------------------------------------------------- domain check (DNS)
// OUTREACH_DNS_STUB='{"nomx.example":false}' replaces DNS in tests (a domain not listed counts as fine). Never set in production.
const mxCache = new Map();
const DNS_TIMEOUT = () => numEnv('OUTREACH_DNS_TIMEOUT_MS', 2500);
const withTimeout = (p) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(Object.assign(new Error('timeout'), { code: 'ETIMEOUT' })), DNS_TIMEOUT()))]);
// true: the domain can receive mail · false: it cannot · null: could not tell (timeout, DNS trouble); null is never held against the owner
export async function domainOk(domain) {
  const stub = env('OUTREACH_DNS_STUB');
  if (stub) { const m = parse(stub, {}) || {}; return domain in m ? !!m[domain] : true; }
  const hit = mxCache.get(domain);
  if (hit && Date.now() - hit.at < 10 * 60e3) return hit.ok;
  let ok = null;
  try {
    const mx = await withTimeout(dns.resolveMx(domain));
    if (mx.some((r) => r.exchange && r.exchange !== '.')) ok = true;
    else if (mx.length) ok = false; // "null MX": the domain says it takes no mail
    else throw Object.assign(new Error('no mx'), { code: 'ENODATA' });
  } catch (e) {
    if (e.code === 'ENODATA' || e.code === 'ENOTFOUND') {
      try { ok = (await withTimeout(dns.resolve4(domain))).length > 0; }
      catch (e2) { ok = e2.code === 'ENODATA' || e2.code === 'ENOTFOUND' ? false : null; }
    }
  }
  if (ok !== null) mxCache.set(domain, { ok, at: Date.now() });
  return ok;
}

// rows [{n,name,email}] -> [{n,name,email,status:'pending'|'invalid',reason}]
export async function classifyRows(raw, { optout = new Set(), budgetMs = 25000 } = {}) {
  const R = globalThis.OBRules, seen = new Map(), out = [], domains = new Set();
  for (const r of raw) {
    const row = { n: r.n, name: r.name, email: '', status: 'pending', reason: '', attempts: 0 };
    let e = String(r.email || '').trim().replace(/^mailto:/i, '').replace(/^<|>$/g, '').toLowerCase();
    row.email = e.slice(0, 254);
    if (!e) { row.status = 'invalid'; row.reason = 'Email is empty'; }
    else if (/[\s,;]/.test(e)) { row.status = 'invalid'; row.reason = 'More than one address in one cell'; }
    else if (!isEmail(e) || !R.email(e).ok) { row.status = 'invalid'; row.reason = 'Not a valid email address'; }
    else {
      const dom = e.slice(e.indexOf('@') + 1);
      if (TYPOS[dom]) { row.status = 'invalid'; row.reason = `Looks like a typo: did you mean ${e.slice(0, e.indexOf('@'))}@${TYPOS[dom]}?`; }
      else if (seen.has(e)) { row.status = 'invalid'; row.reason = `Duplicate of row ${seen.get(e)}`; }
      else if (optout.has(e)) { row.status = 'invalid'; row.reason = 'Opted out earlier'; seen.set(e, r.n); }
      else { seen.set(e, r.n); domains.add(dom); }
    }
    out.push(row);
  }
  // check each distinct domain once, 20 at a time, within a time budget
  const list = [...domains], verdict = new Map(), end = Date.now() + budgetMs; let i = 0;
  await Promise.all(Array.from({ length: Math.min(20, list.length) }, async () => {
    while (i < list.length && Date.now() < end) { const d = list[i++]; verdict.set(d, await domainOk(d)); }
  }));
  for (const row of out) if (row.status === 'pending') {
    const v = verdict.get(row.email.slice(row.email.indexOf('@') + 1));
    if (v === false) { row.status = 'invalid'; row.reason = 'This domain cannot receive email'; }
    else if (v == null) row.warn = 'Domain not checked';
  }
  return out;
}

// ---------------------------------------------------------------- the message
const sanitizeVal = (v) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
export const fieldsIn = (t) => [...String(t || '').matchAll(/\{\{\s*([A-Za-z0-9_]*)\s*\}\}/g)].map((m) => m[1].toLowerCase());
// a template is ready only when it uses known merge fields and has no [placeholder] left in it
export function templateProblem({ subject, body, channel = 'email' }) {
  const s = String(subject || '').trim(), b = String(body || '').trim();
  const wa = channel === 'whatsapp';
  if (!wa && s.length < 3) return 'Add a subject (at least 3 letters).';
  if (!wa && s.length > 200) return 'The subject is too long (max 200).';
  if (b.length < 20) return 'The message is too short (at least 20 letters).';
  if (b.length > (wa ? 1000 : 5000)) return wa ? 'A WhatsApp message is at most 1000 characters.' : 'The message is too long (max 5000).';
  const unknown = [...new Set([...fieldsIn(s), ...fieldsIn(b)].filter((f) => !FIELDS.includes(f)))];
  if (unknown.length) return 'Unknown merge field {{' + unknown[0] + '}}. You can use {{business_name}} and {{sender_name}}.';
  if (/\[[A-Za-z][A-Za-z ]{1,30}\]/.test(s + '\n' + b)) return 'Replace the [placeholder] text with the real wording before you continue.';
  return '';
}
const footer = (sender) => `\n\n—\n${sender}\nIf you would rather not hear from us, just reply STOP and we will not contact you again.`;
export function renderEmail(c, row, sender) {
  const name = sanitizeVal(row.name) || 'there', from = sanitizeVal(sender) || 'our team';
  const fill = (t) => String(t).replace(/\{\{\s*([A-Za-z0-9_]*)\s*\}\}/g, (_, k) => (k.toLowerCase() === 'business_name' ? name : k.toLowerCase() === 'sender_name' ? from : ''));
  return { to: row.email, subject: fill(c.subject).replace(/[\r\n]+/g, ' ').trim().slice(0, 300), body: fill(c.body).trim() + footer(from) };
}
// a WhatsApp campaign's approval is bound to its channel; email campaigns keep the same hash as before (existing approvals still match)
export const hashOf = (c) => crypto.createHash('sha256').update(JSON.stringify([c.subject, c.body, c.goal, ...(c.channel === 'whatsapp' ? ['whatsapp'] : [])])).digest('hex').slice(0, 32);
// a WhatsApp message: no subject, the business name filled in, and a STOP line (the business's own opt-out word)
export function renderWhatsapp(c, row, sender) {
  const name = sanitizeVal(row.name) || 'there', from = sanitizeVal(sender) || 'our team';
  const fill = (t) => String(t).replace(/\{\{\s*([A-Za-z0-9_]*)\s*\}\}/g, (_, k) => (k.toLowerCase() === 'business_name' ? name : k.toLowerCase() === 'sender_name' ? from : ''));
  return { to: row.phone, text: fill(c.body).trim() + `\n\n— ${from}. Reply STOP to opt out.` };
}

const FALLBACK = {
  promotional: { subject: 'A special offer for {{business_name}}', body: 'Hello {{business_name}} team,\n\nWe are running an offer this month that we think could help your business, and we would like you to hear about it first.\n\nIf it sounds useful, reply to this email and I will send the details and answer any questions.\n\nThank you for your time,\n{{sender_name}}' },
  demo: { subject: 'Would you like a quick demo, {{business_name}}?', body: 'Hello {{business_name}} team,\n\nWe help businesses like yours save time on day-to-day work. I would be glad to show you how it works in a short 15-minute demo, at a time that suits you.\n\nIf you are interested, just reply with a day that works and I will set it up.\n\nBest regards,\n{{sender_name}}' },
  enquiry: { subject: 'An enquiry for {{business_name}}', body: 'Hello {{business_name}} team,\n\nI am writing to ask whether you could share details of your services, availability and pricing. We are looking for a reliable partner and your business came up in our search.\n\nA short reply with the best contact person would be very helpful.\n\nThank you,\n{{sender_name}}' },
  marketing: { subject: 'Introducing {{sender_name}} to {{business_name}}', body: 'Hello {{business_name}} team,\n\nI am reaching out from {{sender_name}} to introduce what we do and to see whether there is a way we could work together or help your business grow.\n\nIf you would like to know more, reply to this email and I will share a short overview.\n\nKind regards,\n{{sender_name}}' },
};

const WA_FALLBACK = {
  promotional: { body: 'Hello {{business_name}} team, we have an offer this month that may suit your business. Would you like the details?' },
  demo: { body: 'Hello {{business_name}} team, we help businesses like yours save time. Could we show you a 15-minute demo this week?' },
  enquiry: { body: 'Hello {{business_name}} team, could you share your services and pricing? We are looking for a reliable partner.' },
  marketing: { body: 'Hello {{business_name}} team, we would like to introduce what we do and see how we could help your business grow. May we share a short overview?' },
};

// ---------------------------------------------------------------- storage helpers
async function readC(st, email, id) { return parse((await st.get(KEY(email, id)))?.v, null); }
// compare-and-swap on one campaign. fn(c) mutates the fresh copy it is given; returning false means "write nothing".
// fn must be synchronous and may run again if another writer got there first.
// ACT-5: what happened to one campaign row, as a customer-activity event. A campaign row has no customer id, so the
// contact key (phone or email) is what ties it to the CRM.
const rowAct = (c, r, type, reason) => ({ type, channel: c.channel === 'whatsapp' ? 'whatsapp' : 'email', phone: r.phone, email: r.email, name: r.name, reason: reason || '', source: 'outreach', refId: 'outreach:' + c.id + ':' + r.n, token: 'out:' + c.id + ':' + r.n + ':' + type, preview: c.name || '' });
async function updC(st, email, id, fn) {
  let out;
  await st.update(KEY(email, id), (cur) => {
    out = undefined;
    const c = parse(cur, null); if (!c) return undefined;
    const r = fn(c); if (r === false) return undefined;
    out = r === undefined ? true : r;
    return JSON.stringify(c);
  });
  return out;
}
async function listC(st, email) {
  const items = await st.listPrefix('as_outc:' + email + ':');
  return items.map((it) => parse(it.v, null)).filter(Boolean).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}
const optoutSet = async (st, email) => new Set(parse((await st.get(OPT(email)))?.v, []) || []);

export const countsOf = (c, now = Date.now()) => {
  const k = { total: c.rows.length, sent: 0, pending: 0, invalid: 0, check: 0 };
  for (const r of c.rows) {
    if (r.status === 'sent') k.sent++;
    else if (r.status === 'invalid') k.invalid++;
    else { k.pending++; if (r.status === 'sending' && now - (r.claimedAt || 0) > STUCK_MS) k.check++; }
  }
  return k;
};
// sent times for one channel only: email and WhatsApp have their own caps
function sentStamps(list, channel = 'email') { const t = []; for (const c of list) if ((c.channel || 'email') === channel) for (const r of c.rows) if (r.sentAt) t.push(r.sentAt); return t; }
// numbers that replied STOP on WhatsApp (the clinic's own list, keyed by digits)
async function waOptOutSet(st, email) {
  const c = parse((await st.get('as_clinic:' + email))?.v, null) || {}, out = new Set();
  for (const [k, v] of Object.entries(c.waOpt || {})) if (v && v.status === 'out') out.add(String(k).replace(/\D/g, ''));
  return out;
}
const quotaLeft = (stamps, now, L) => Math.max(0, Math.min(L.perHour - stamps.filter((t) => now - t < 3600e3).length, L.perDay - stamps.filter((t) => now - t < 86400e3).length));
export function summary(c, list, now = Date.now()) {
  const L = limits(), k = countsOf(c, now), perDay = Math.max(1, L.perDay);
  return { id: c.id, name: c.name, goal: c.goal, goalLabel: GOALS[c.goal] || c.goal, channel: c.channel || 'email', status: c.status, pausedReason: c.pausedReason || '', subject: c.subject, body: c.body, createdAt: c.createdAt, approvalId: c.approvalId || '', counts: k,
    etaDays: k.pending ? Math.max(1, Math.ceil(k.pending / perDay)) : 0, audit: (c.audit || []).slice(-10), sentToday: list ? sentStamps(list, c.channel || 'email').filter((t) => now - t < 86400e3).length : undefined };
}

async function senderOf(st, email, userName) {
  const c = parse((await st.get('as_clinic:' + email))?.v, null) || {};
  return sanitizeVal(c.biz) || sanitizeVal(userName) || email.split('@')[0];
}

// ---------------------------------------------------------------- the agent: send due rows
// MAIL-3: the mailboxes that can actually send from this app (business email, Outlook, Gmail). A connection made
// through Composio's popup is listed as connected but cannot send, so it does not count (mailer.sendableMailIds).
const sendableIds = (st, email) => sendableMailIds(st, email);
const NO_MAILBOX = 'Connect an email account first in Settings › Integrations: Gmail / Google Workspace, Outlook / Microsoft 365, or your business email. Emails are sent from your own mailbox.';
// the mailbox outreach sends from now, for the owner to see: { id, name, acct } or null
async function mailboxOf(st, email) {
  const id = await mailSenderId(st, email).catch(() => ''); if (!id) return null;
  const x = (await connectedList(st, email).catch(() => [])).find((c) => c.id === id) || {};
  return { id, name: MAIL_SENDER_NAMES[id] || id, acct: x.acct || '' };
}
const BUSY = new Set();
// failed send -> what to do with the row: 'invalid' (the address was refused), 'pause' (our mailbox or limits), 'retry' (try again later)
export function classifySendError(e) {
  // a refused developer key, or a Gmail connection that cannot send here: retrying never fixes these, so pause with the reason
  if (e && e.code === 'composio_key') return { kind: 'pause', why: 'Composio rejected your developer key (COMPOSIO_API_KEY). Fix it in Settings › Integrations, test it, then press Resume.' };
  if (e && e.code === 'email_path') return { kind: 'pause', why: String(e.message).slice(0, 400) };
  // Composio asking for the sender again (CONN-3.4): the sender must be fixed by reconnecting Gmail, so pause with the reason
  if (e && /from_email|sender email address/i.test(String(e.message || e))) return { kind: 'pause', why: 'Composio could not work out which Gmail address to send from. Disconnect Gmail and connect it again in Settings › Integrations, then press Resume.' };
  // WhatsApp (QR) refusals from sendToCustomer: the link or the cap must be fixed by the owner, so the campaign pauses
  if (e && (e.code === 'not_connected' || e.code === 'wa_limit')) return { kind: 'pause', why: String(e.message).slice(0, 200) };
  if (e && (e.code === 'no_groups' || e.code === 'empty')) return { kind: 'invalid', why: String(e.message).slice(0, 200) };
  const code = Number(e && e.responseCode) || 0, msg = String((e && (e.response || e.message)) || e || '');
  // OUT-1.7 / CONN-3.6: "Precondition check failed" from Gmail = the connected Google account has no Gmail mailbox
  if (gmailNoMailbox(msg)) return { kind: 'pause', why: NO_MAILBOX_MSG };
  if ((e && (e.code === 'EAUTH' || code === 535 || code === 534)) || /isn.t connected|reconnect|app password|authenticat|credentials|invalid_grant|unauthori[sz]ed/i.test(msg)) return { kind: 'pause', why: 'Your mailbox refused the sign-in. Reconnect your email in Settings › Integrations, then press Resume.' };
  if (code === 421 || code === 450 || code === 451 || code === 452 || /rate|quota|too many|limit exceeded|daily/i.test(msg) && code !== 550) return { kind: 'pause', why: 'Your mail provider says the sending limit was reached. The campaign is paused; press Resume later.' };
  if (code >= 500 && code < 600 && ((e.rejected && e.rejected.length) || e.command === 'RCPT TO' || /recipient|user unknown|no such user|mailbox|does not exist|not found|invalid address/i.test(msg))) return { kind: 'invalid', why: 'Rejected by the mail server: ' + msg.replace(/\s+/g, ' ').slice(0, 120) };
  if (e && ['ECONNECTION', 'ETIMEDOUT', 'ESOCKET', 'ECONNREFUSED', 'EDNS', 'ENOTFOUND'].includes(e.code)) return { kind: 'pause', why: 'Could not reach the mail server. The campaign is paused; press Resume when it is back.' };
  return { kind: 'retry', why: msg.replace(/\s+/g, ' ').slice(0, 120) };
}

async function claimNext(st, email, id, now) {
  let claimed = null;
  await updC(st, email, id, (c) => {
    claimed = null;
    if (c.status !== 'running') return false;
    const r = c.rows.find((x) => x.status === 'pending' && !(x.notBefore > now));
    if (!r) return false;
    r.status = 'sending'; r.claimedAt = now; r.attempts = (r.attempts || 0) + 1;
    claimed = { n: r.n, claimedAt: now, row: { ...r }, c: { subject: c.subject, body: c.body, goal: c.goal, channel: c.channel || 'email', mailbox: c.mailbox || '' } };
    return true;
  });
  return claimed;
}
const settle = (st, email, id, claim, fn) => updC(st, email, id, (c) => {
  const r = c.rows.find((x) => x.n === claim.n);
  if (!r || r.status !== 'sending' || r.claimedAt !== claim.claimedAt) return false; // someone reset it meanwhile
  fn(r, c); return true;
});
const finishIfDone = (st, email, id, now) => updC(st, email, id, (c) => {
  if (c.status !== 'running' || c.rows.some((r) => r.status === 'pending' || r.status === 'sending')) return false;
  c.status = 'done'; c.doneAt = now; (c.audit ||= []).push({ at: now, ev: 'finished', counts: countsOf(c, now) });
});
const pauseC = (st, email, id, why, now) => updC(st, email, id, (c) => { if (c.status !== 'running') return false; c.status = 'paused'; c.pausedReason = why; (c.audit ||= []).push({ at: now, ev: 'paused', why }); });

// Sends due rows for every account with a running campaign. Called by runDueRoutines (every minute) and POST /api/cron/tick.
export async function outreachTick({ st: stAll, secret, now = Date.now() }) {
  const items = await stAll.listPrefix('as_outc:');
  const accounts = new Set();
  for (const it of items) {
    const c = parse(it.v, null); if (!c || c.status !== 'running') continue;
    accounts.add(String(it.k).slice('as_outc:'.length, String(it.k).lastIndexOf(':')));
  }
  let sent = 0, invalid = 0, paused = 0;
  for (const email of accounts) {
    if (BUSY.has(email)) continue;
    const st = await reach(stAll, email, 'outreach'); // TEN-1: this account's work runs in this account's scope only
    BUSY.add(email);
    let release = null;
    try {
      try { if (st.lock) release = await st.lock('outreach:' + email, { ttlMs: 120000, waitMs: 0 }); } catch { continue; }
      const L = limits(), ids = await sendableIds(st, email);
      for (const c0 of (await listC(st, email)).filter((x) => x.status === 'running')) {
        const wa = c0.channel === 'whatsapp';
        if (!wa && !ids.length) { await pauseC(st, email, c0.id, 'No email account is connected. Connect Gmail, Outlook or your business email in Settings › Integrations, then press Resume.', now); paused++; continue; }
        if (wa && !waqrLinked(email)) { await pauseC(st, email, c0.id, 'WhatsApp is not linked. Scan the QR code in Settings › Integrations, then press Resume.', now); paused++; continue; }
        // WhatsApp by QR: sendToCustomer already spaces messages and enforces WAQR_LIMITS, so the loop does not sleep again
        const LC = wa ? { perHour: Math.min(L.perHour, WAQR_LIMITS.perHour), perDay: Math.min(L.perDay, WAQR_LIMITS.perDay), gapMs: 0, perTick: L.perTick } : L;
        const sender = c0.sender || await senderOf(st, email, '');
        let n = 0; const acts = [];
        while (n < LC.perTick) {
          const stamps = sentStamps(await listC(st, email), wa ? 'whatsapp' : 'email');
          if (quotaLeft(stamps, now, LC) <= 0) break;
          const claim = await claimNext(st, email, c0.id, now);
          if (!claim) break;
          if (n > 0 && LC.gapMs) await sleep(LC.gapMs);
          n++;
          try {
            if (wa) {
              // a STOP that arrived after approval (on WhatsApp, or from the owner) skips this number
              const optedOut = (await waOptOutSet(st, email)).has(claim.row.phone) || (await optoutSet(st, email)).has(claim.row.phone);
              if (optedOut) { await settle(st, email, c0.id, claim, (row) => { row.status = 'invalid'; row.reason = 'Opted out (replied STOP)'; }); acts.push(rowAct(c0, claim.row, 'skipped', 'Opted out (replied STOP)')); invalid++; continue; }
              const msg = renderWhatsapp(claim.c, claim.row, sender);
              const r = await sendToCustomer(email, msg.to, msg.text);
              await settle(st, email, c0.id, claim, (row) => { row.status = 'sent'; row.sentAt = now; row.via = 'WhatsApp (QR)'; row.messageId = String(r.id || '').slice(0, 200); row.reason = ''; });
              acts.push(rowAct(c0, claim.row, 'sent'));
              sent++;
              continue;
            }
            const msg = renderEmail(claim.c, claim.row, sender);
            // the mailbox named in the approval, never whatever is the default today (campaigns approved before MAIL-3 were Gmail)
            const r = await sendEmail({ st, email, secret, to: msg.to, subject: msg.subject, body: msg.body, ownOnly: true, senderId: claim.c.mailbox || 'gmail' });
            await settle(st, email, c0.id, claim, (row) => { row.status = 'sent'; row.sentAt = now; row.via = r.via || ''; row.messageId = String(r.id || '').slice(0, 200); row.reason = ''; });
            acts.push(rowAct(c0, claim.row, 'sent'));
            sent++;
          } catch (e) {
            const v = classifySendError(e);
            if (v.kind === 'invalid') { await settle(st, email, c0.id, claim, (row) => { row.status = 'invalid'; row.reason = v.why; }); acts.push(rowAct(c0, claim.row, 'failed', v.why)); invalid++; }
            else if (v.kind === 'pause') {
              await settle(st, email, c0.id, claim, (row) => { row.status = 'pending'; row.attempts = Math.max(0, (row.attempts || 1) - 1); });
              await pauseC(st, email, c0.id, v.why, now); paused++; break;
            } else {
              await settle(st, email, c0.id, claim, (row) => {
                if ((row.attempts || 1) >= 3) { row.status = 'invalid'; row.reason = 'Could not deliver after 3 tries: ' + v.why; row.retryable = true; acts.push(rowAct(c0, claim.row, 'failed', 'Could not deliver after 3 tries: ' + v.why)); }
                else { row.status = 'pending'; row.notBefore = now + 10 * 60e3; row.reason = 'Will retry: ' + v.why; }
              });
            }
          }
        }
        await recordActivity(st, email, acts); // ACT-5: one write per campaign per tick
        await finishIfDone(st, email, c0.id, now);
      }
    } catch (e) { console.error('Outreach:', e.message); }
    finally { if (release) await release().catch(() => {}); BUSY.delete(email); }
  }
  let bounced = 0; try { bounced = await bounceScan({ st: stAll, secret, now }); } catch (e) { console.error('Outreach bounces:', e.message); }
  return { sent, invalid, paused, bounced };
}

// ---------------------------------------------------------------- approval wiring (called from orchestrator.js decideOne)
export async function onOutreachDecision(st, email, a, approve) {
  const now = Date.now();
  const c = await readC(st, email, a.campaignId);
  if (!c) return { ok: false, message: 'That campaign no longer exists.' };
  if (!approve) {
    await updC(st, email, c.id, (x) => { if (x.approvalId !== a.id || x.status !== 'awaiting_approval') return false; x.status = 'draft'; x.approvalId = ''; (x.audit ||= []).push({ at: now, ev: 'declined', hash: a.tplHash }); });
    return { ok: true, message: 'Declined. Nothing was sent. The campaign is back to draft.' };
  }
  // a refused approval must not leave the campaign waiting on an approval that is already used up: back to draft, so it can be submitted again
  const refuse = async (message) => { await updC(st, email, c.id, (x) => { if (x.approvalId !== a.id || x.status !== 'awaiting_approval') return false; x.status = 'draft'; x.approvalId = ''; (x.audit ||= []).push({ at: now, ev: 'approval_refused', why: message }); }); return { ok: false, message }; };
  if (a.auto) return refuse('An outreach campaign can only be approved by the owner.');
  if (c.status !== 'awaiting_approval' || c.approvalId !== a.id) return { ok: false, message: 'This approval is out of date. Submit the campaign again.' };
  if (hashOf(c) !== a.tplHash || hashOf(c) !== c.tplHash) return refuse('The message changed after it was submitted. Submit the campaign again.');
  const k = countsOf(c, now);
  if (!k.pending) return refuse('There is no valid email left to send to.');
  await updC(st, email, c.id, (x) => { if (x.status !== 'awaiting_approval' || x.approvalId !== a.id) return false; x.status = 'running'; x.approvedAt = now; x.pausedReason = ''; (x.audit ||= []).push({ at: now, ev: 'approved', hash: a.tplHash, counts: k }); });
  if (c.channel === 'whatsapp') return { ok: true, message: `Approved. ${k.pending} WhatsApp message${k.pending === 1 ? '' : 's'} will be sent one at a time, at most ${Math.min(limits().perDay, WAQR_LIMITS.perDay)} a day.` };
  return { ok: true, message: `Approved. ${k.pending} email${k.pending === 1 ? '' : 's'} will be sent, at most ${limits().perDay} a day.` };
}

// ---------------------------------------------------------------- bounces (OUT-1.6)
// Gmail usually accepts mail for an address that does not exist and sends the failure notice later, so this is the main way a
// wrong address is found AFTER sending. It reads the mailbox with the app password (IMAP), so it works for the app-password Gmail
// connection only; Google sign-in and Composio connections get no bounce read-back in this version.
const BOUNCE_SUBJECT = /delivery status notification \(failure\)|undeliverable|mail delivery (failed|subsystem)|returned mail|delivery failure|failure notice|couldn.t be delivered|not delivered/i;
// item = { title, text } as returned by mailer.imapRecent -> { email, reason } | null. A delay notice is not a bounce.
export function parseBounce(item) {
  const title = String((item && item.title) || ''), text = String((item && item.text) || '');
  if (/\(delay\)|delayed|delivery status notification \(delay\)/i.test(title)) return null;
  if (!BOUNCE_SUBJECT.test(title) && !/Email from [^<]*(mailer-daemon|postmaster)/i.test(text)) return null;
  const pre = (text.split(/Preview:/i)[1] || text).replace(/\s+/g, ' ');
  const m = pre.match(/(?:delivered to|deliver to|recipient|address|to)\s*:?\s*<?([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})>?/i) || pre.match(/<?([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})>?/);
  if (!m) return null;
  const why = (pre.match(/(address (?:not found|couldn.t be found)|couldn.t be found|does not exist|no such user|user unknown|unknown user|mailbox (?:full|unavailable|not found)|unable to receive mail|domain (?:not found|couldn.t be found)|blocked|rejected)/i) || [])[1] || 'the mail server could not deliver it';
  return { email: m[1].toLowerCase(), reason: 'Bounced: ' + why.charAt(0).toUpperCase() + why.slice(1) };
}
// marks every matching SENT row invalid. Returns how many rows changed.
export async function applyBounces(st, email, bounces, now = Date.now()) {
  if (!bounces.length) return 0;
  const by = new Map(bounces.map((b) => [b.email, b.reason])); let total = 0; const bounced = [];
  for (const c of await listC(st, email)) {
    if (!c.rows.some((r) => r.status === 'sent' && by.has(r.email))) continue;
    await updC(st, email, c.id, (x) => {
      let n = 0;
      for (const r of x.rows) if (r.status === 'sent' && by.has(r.email)) { r.status = 'invalid'; r.reason = by.get(r.email); r.bounced = true; r.bouncedAt = now; n++; bounced.push(rowAct(x, r, 'failed', r.reason)); }
      if (!n) return false;
      (x.audit ||= []).push({ at: now, ev: 'bounced', rows: n }); total += n; return true;
    });
  }
  if (bounced.length) await recordActivity(st, email, bounced);
  return total;
}
const lastScan = new Map();
async function bounceScan({ st: stAll, secret, now }) {
  if (env('OUTREACH_BOUNCE_SCAN').toLowerCase() === 'off') return 0; // tests and servers without mailbox access
  const every = numEnv('OUTREACH_BOUNCE_EVERY_MS', 10 * 60e3), accounts = new Set();
  for (const it of await stAll.listPrefix('as_outc:')) {
    const c = parse(it.v, null); if (!c || !c.rows.some((r) => r.status === 'sent' && now - r.sentAt < 7 * 86400e3)) continue;
    accounts.add(String(it.k).slice('as_outc:'.length, String(it.k).lastIndexOf(':')));
  }
  let found = 0;
  for (const email of accounts) {
    if (now - (lastScan.get(email) || 0) < every) continue;
    const st = await reach(stAll, email, 'bounce scan'); // TEN-1: this account's work runs in this account's scope only
    lastScan.set(email, now);
    try {
      const { connectorCredentials } = await import('./connectors.js'), { imapRecent } = await import('./mailer.js');
      const sid = await mailSenderId(st, email).catch(() => '');
      const cr = sid === 'smtp' || sid === 'gmail' ? await connectorCredentials(st, email, sid, secret).catch(() => null) : null;
      // only a password connection can be read back: the Gmail app password, or a business mailbox at a known provider (MAIL-3)
      if (!cr || cr.via !== 'smtp' || !cr.user || !cr.pass || (sid === 'smtp' && !cr.imap)) continue;
      const items = await imapRecent(cr, 'from mailer-daemon', { limit: 40 });
      found += await applyBounces(st, email, items.map(parseBounce).filter(Boolean), now);
    } catch (e) { console.error('Outreach bounces:', String(e.message || e).slice(0, 160)); }
  }
  return found;
}

export const _t = { parseBounce, applyBounces, claimNext, settle, updC, rowView: (r, now) => rowView(r, now), countsOf, classifySendError };

// read-only digest for Chief's outreach_status tool
export async function outreachDigest(st, email) {
  const list = await listC(st, email), now = Date.now();
  return list.slice(0, 5).map((c) => { const s = summary(c, null, now); return { name: s.name, status: s.status, pausedReason: s.pausedReason, ...s.counts, etaDays: s.etaDays }; });
}
// ACT-14: who each campaign sent to, skipped or failed, and why (read-only; Chief's outreach_rows tool)
export async function outreachRows(st, email, { campaign = '', status = '', limit = 30 } = {}) {
  const now = Date.now(), want = String(campaign || '').toLowerCase(), list = (await listC(st, email)).filter((c) => !want || String(c.name || '').toLowerCase().includes(want) || c.id === campaign).slice(0, 3);
  if (!list.length) return 'There are no outreach campaigns' + (want ? ' matching “' + campaign + '”' : '') + ' yet.';
  const lim = Math.min(100, Math.max(1, Number(limit) || 30));
  return list.map((c) => {
    const rows = c.rows.map((r) => rowView(r, now)).filter((r) => !status || r.status === status);
    return `“${c.name}” (${c.channel || 'email'}, ${c.status}): ${rows.length} row(s)${status ? ' with status ' + status : ''}.\n` + rows.slice(0, lim).map((r) => `- ${r.name || '(no name)'} ${r.phone || r.email}: ${r.status}${r.reason ? ' (' + r.reason + ')' : ''}${r.sentAt ? ' at ' + new Date(r.sentAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' }) : ''}`).join('\n');
  }).join('\n\n');
}
export async function forgetOutreach(st, email) {
  const items = await st.listPrefix('as_outc:' + email + ':');
  const keys = [...items.map((it) => it.k), OPT(email)];
  if (st.delMany) await st.delMany(keys); else for (const k of keys) await st.put(k, null, Date.now());
}

// ---------------------------------------------------------------- HTTP routes (/api/outreach/*)
// one place that decides how a CSV is checked for each channel
const chanOf = (v) => (CHANNELS.includes(v) ? v : 'email');
async function classifyFor(channel, p, st, email) {
  if (channel === 'whatsapp') return classifyPhoneRows(p.raw, { optout: await optoutSet(st, email), waOut: await waOptOutSet(st, email) });
  return classifyRows(p.raw, { optout: await optoutSet(st, email) });
}
const rowView = (r, now) => ({ n: r.n, name: r.name, email: r.email, phone: r.phone || '', via: r.via || '', status: r.status === 'sending' ? 'pending' : r.status, reason: r.status === 'sending' ? (now - (r.claimedAt || 0) > STUCK_MS ? 'Check manually: the send may or may not have gone out' : 'Sending now') : (r.reason || (r.warn || '')), sentAt: r.sentAt || null, check: r.status === 'sending' && now - (r.claimedAt || 0) > STUCK_MS });

export async function outreachRoutes({ method, pathname, query, json, st, email, userName, ai, ip, HttpError, now = Date.now() }) {
  if (pathname !== '/api/outreach' && !pathname.startsWith('/api/outreach/')) return undefined;
  const sub = pathname.replace(/^\/api\/outreach\/?/, '');
  const wrap = async (fn) => { try { return await fn(); } catch (e) { if (e && e.bad) throw new HttpError(400, 'bad_outreach', e.message); throw e; } };
  const body = () => { const b = json(); return b && typeof b === 'object' ? b : {}; };
  const notFound = () => new HttpError(404, 'not_found', 'Campaign not found.');

  if (sub === 'status' && method === 'GET') {
    const conns = await connectedList(st, email).catch(() => []), gm = conns.find((x) => x.id === 'gmail');
    const ids = await sendableIds(st, email), box = await mailboxOf(st, email), boxConn = box && conns.find((x) => x.id === box.id);
    return { gmail: !!gm, mailbox: box, mailboxes: ids.map((id) => ({ id, name: MAIL_SENDER_NAMES[id] || id, acct: (conns.find((x) => x.id === id) || {}).acct || '' })),
      senderMissing: box && box.id === 'gmail' ? await gmailSenderMissing(st, email).catch(() => false) : false,
      bounces: !!boxConn && boxConn.via === 'smtp' && (box.id === 'gmail' || !!boxConn.rb), whatsapp: waqrLinked(email), waLimits: WAQR_LIMITS, channels: CHANNELS, limits: limits(), sender: await senderOf(st, email, userName), goals: GOALS, maxRows: MAX_ROWS };
  }
  // MAIL-3: the owner picks which connected mailbox outreach (and approved emails) send from
  if (sub === 'mail-from' && method === 'POST') return wrap(async () => {
    const id = String(body().id || '');
    if (!(await sendableIds(st, email)).includes(id)) throw bad('That email account is not connected. Connect it in Settings › Integrations first.');
    await st.put(mailFromKey(email), id);
    return { ok: true, mailbox: await mailboxOf(st, email) };
  });
  if (sub === 'preview' && method === 'POST') return wrap(async () => {
    const channel = chanOf(body().channel), p = parseOutreachCsv(body().csv, channel), rows = await classifyFor(channel, p, st, email);
    const k = { total: rows.length, valid: rows.filter((r) => r.status === 'pending').length, invalid: rows.filter((r) => r.status === 'invalid').length };
    return { columns: p.columns, ...k, rows: rows.slice(0, 8).map((r) => rowView(r, now)), invalidRows: rows.filter((r) => r.status === 'invalid').slice(0, 50).map((r) => rowView(r, now)), unchecked: rows.filter((r) => r.warn).length };
  });
  if (sub === 'draft' && method === 'POST') return wrap(async () => {
    const b = body(), goal = GOALS[b.goal] ? b.goal : 'marketing', sender = await senderOf(st, email, userName), channel = chanOf(b.channel);
    const c = parse((await st.get('as_clinic:' + email))?.v, null) || {}, P = c.profile || {};
    const skills = (c.skills || []).slice(0, 12).map((s) => '- ' + String(s.text || '').slice(0, 200)).join('\n');
    let out = null, source = 'template';
    const isCrm = b.audience === 'crm';
    const whoRule = isCrm
      ? 'The message goes to existing customers or patients of the business (NOT other businesses). Use {{business_name}} as the recipient’s name.'
      : 'The message goes to many different businesses on WhatsApp. Use exactly {{business_name}} for the recipient business.';
    if (channel === 'whatsapp') {
      try {
        const r = await ai(`Write one short WhatsApp message for ${sender}${c.city ? ' in ' + c.city : ''}. Goal: ${GOALS[goal]}. What the business does: ${P.businessType || P.services || 'not stated'}. Current offer (mention only if it fits, never invent one): ${P.offer || 'none'}.${b.note ? ' Extra instruction from the owner: ' + String(b.note).slice(0, 300) + '.' : ''}${skills ? '\nStanding instructions to follow:\n' + skills : ''}
${whoRule} Rules: plain text, under 60 words, one clear question or call to action, polite, no invented facts, prices or promises, no links, no placeholders in square brackets, no sign-off (the app adds the sender and the STOP line). Reply with JSON only: {"body":"..."}`, ip || 'outreach', { max: 400, agent: 'outreach' });
        const j = parse(outerBlock(r.text), null);
        if (j && typeof j.body === 'string' && !templateProblem({ body: j.body, channel: 'whatsapp' })) { out = { body: j.body.trim() }; source = 'chief'; }
      } catch (e) { if (e instanceof HttpError && [402, 429, 504].includes(e.status)) throw e; }
      const fb = isCrm ? { body: 'Hi {{business_name}}, just checking in from {{sender_name}}. Let us know if you would like to book a visit or have any questions.' } : WA_FALLBACK[goal];
      return { subject: '', body: fb && !out ? fb.body : (out || WA_FALLBACK[goal]).body, goal, source, channel };
    }
    try {
      const r = await ai(`Write one short business email for ${sender}${c.city ? ' in ' + c.city : ''}. Goal: ${GOALS[goal]}. What the business does: ${P.businessType || P.services || 'not stated'}. Services: ${P.services || 'not stated'}. Current offer (mention only if it fits, never invent one): ${P.offer || 'none'}.${b.note ? ' Extra instruction from the owner: ' + String(b.note).slice(0, 300) + '.' : ''}${skills ? '\nStanding instructions to follow:\n' + skills : ''}
${isCrm ? 'The email goes to existing customers or patients (NOT other businesses). Use {{business_name}} as the recipient’s name and {{sender_name}} for the sender.' : 'The email goes to many different businesses. Use exactly {{business_name}} for the recipient business and {{sender_name}} for the sender; use no other merge field.'} Rules: plain text, under 120 words, one clear call to action, polite and specific, no invented facts, prices or promises, no placeholders in square brackets. Reply with JSON only: {"subject":"...","body":"..."}`, ip || 'outreach', { max: 600, agent: 'outreach' });
      const j = parse(outerBlock(r.text), null);
      if (j && typeof j.subject === 'string' && typeof j.body === 'string' && !templateProblem(j)) { out = { subject: j.subject.trim(), body: j.body.trim() }; source = 'chief'; }
    } catch (e) { if (e instanceof HttpError && [402, 429, 504].includes(e.status)) throw e; /* no AI key or an unreadable answer: the built-in wording below is used */ }
    return { ...(out || FALLBACK[goal]), goal, source };
  });
  if (sub === 'optout' && method === 'POST') return wrap(async () => {
    // an email address, or a phone number (WhatsApp campaigns): both go into the same list, keyed the way the rows are stored
    const raw = String(body().email || body().phone || '').trim(), e = isEmail(raw.toLowerCase()) ? raw.toLowerCase() : (globalThis.OBRules.intlPhone(raw) || '');
    if (!e) throw bad('Enter a valid email address or phone number.');
    const set = await optoutSet(st, email); set.add(e); await st.put(OPT(email), JSON.stringify([...set].slice(-5000)), Date.now());
    for (const c of await listC(st, email)) await updC(st, email, c.id, (x) => { let hit = false; for (const r of x.rows) if ((r.email === e || r.phone === e) && r.status === 'pending') { r.status = 'invalid'; r.reason = 'Opted out'; hit = true; } return hit ? true : false; });
    return { ok: true, optedOut: set.size };
  });
  if (sub === 'campaigns' && method === 'GET') { const list = await listC(st, email); return { campaigns: list.map((c) => summary(c, list, now)), limits: limits() }; }
  if (sub === 'campaigns' && method === 'POST') return wrap(async () => {
    const b = body(), list = await listC(st, email);
    if (list.length >= MAX_CAMPAIGNS) throw bad(`You have ${MAX_CAMPAIGNS} campaigns. Delete an old one first.`);
    const name = clean(b.name, 80); if (name.length < 2) throw bad('Give the campaign a name (at least 2 letters).');
    const goal = GOALS[b.goal] ? b.goal : 'marketing', subject = String(b.subject || '').replace(/[\r\n]+/g, ' ').trim(), msg = String(b.body || '').replace(/\r\n/g, '\n').trim();
    const channel = chanOf(b.channel), wa = channel === 'whatsapp';
    const prob = templateProblem({ subject: wa ? '' : subject, body: msg, channel }); if (prob) throw bad(prob);
    const p = parseOutreachCsv(b.csv, channel), rows = await classifyFor(channel, p, st, email);
    if (!rows.some((r) => r.status === 'pending')) throw bad(wa ? 'No valid phone number in this file. Check the Invalid list in the preview.' : 'No valid email address in this file. Check the Invalid list in the preview.');
    const c = { id: uid(), name, goal, channel, subject: wa ? '' : subject, body: msg, status: 'draft', createdAt: now, approvalId: '', rows, audit: [{ at: now, ev: 'created', counts: null }] };
    c.tplHash = hashOf(c); c.audit[0].counts = countsOf(c, now);
    await st.put(KEY(email, c.id), JSON.stringify(c), now);
    return summary(c, list, now);
  });
  const m = sub.match(/^campaigns\/([a-f0-9]{12})(?:\/([a-z]+))?$/);
  if (!m) throw new HttpError(404, 'not_found');
  const id = m[1], act = m[2] || '';
  const c = await readC(st, email, id); if (!c) throw notFound();

  if (!act && method === 'GET') {
    const list = await listC(st, email), s = String(query.get('status') || ''), q = String(query.get('q') || '').trim().toLowerCase(), page = Math.max(1, Number(query.get('page')) || 1);
    let rows = c.rows.map((r) => rowView(r, now));
    if (['sent', 'pending', 'invalid'].includes(s)) rows = rows.filter((r) => r.status === s);
    if (q) rows = rows.filter((r) => (r.name + ' ' + r.email + ' ' + r.phone + ' ' + r.reason).toLowerCase().includes(q));
    return { ...summary(c, list, now), total: rows.length, page, pages: Math.max(1, Math.ceil(rows.length / PAGE)), rows: rows.slice((page - 1) * PAGE, page * PAGE) };
  }
  if (act === 'export' && method === 'GET') {
    // email exports keep their existing columns; a WhatsApp campaign's export has a phone column instead of email
    const wa = c.channel === 'whatsapp', contact = (v) => (wa ? v.phone : v.email);
    const lines = [['row', 'business', wa ? 'phone' : 'email', 'status', 'reason', 'sent_at'].join(','), ...c.rows.map((r) => { const v = rowView(r, now); return [v.n, v.name, contact(v), v.status, v.reason, v.sentAt ? new Date(v.sentAt).toISOString() : ''].map(csvCell).join(','); })];
    return { __bytes: Buffer.from('﻿' + lines.join('\r\n') + '\r\n', 'utf8'), __type: 'text/csv; charset=utf-8', __name: 'outreach-' + id + '.csv' };
  }
  if (method !== 'POST') throw new HttpError(405, 'method_not_allowed');

  if (act === 'template') return wrap(async () => {
    const b = body(), subject = String(b.subject || '').replace(/[\r\n]+/g, ' ').trim(), msg = String(b.body || '').replace(/\r\n/g, '\n').trim();
    if (['running', 'done', 'cancelled'].includes(c.status)) throw bad('This campaign has already started. Create a new one to change the message.');
    const wa = c.channel === 'whatsapp', prob = templateProblem({ subject: wa ? '' : subject, body: msg, channel: c.channel || 'email' }); if (prob) throw bad(prob);
    const voided = c.approvalId;
    await updC(st, email, id, (x) => { if (['running', 'done', 'cancelled'].includes(x.status)) return false; x.subject = subject; x.body = msg; x.tplHash = hashOf(x); x.status = 'draft'; x.approvalId = ''; (x.audit ||= []).push({ at: now, ev: 'edited', hash: x.tplHash }); });
    if (voided) await voidApproval(st, email, voided);
    return summary(await readC(st, email, id), null, now);
  });
  if (act === 'submit') return wrap(async () => {
    if (c.status !== 'draft') throw bad(c.status === 'awaiting_approval' ? 'It is already waiting for your approval.' : 'This campaign cannot be submitted now.');
    const wa = c.channel === 'whatsapp';
    if (wa) { if (!waqrLinked(email)) throw bad('Connect WhatsApp first: scan the QR code in Settings › Integrations. Messages are sent from your linked WhatsApp number.'); }
    else if (!(await sendableIds(st, email)).length) throw bad(NO_MAILBOX);
    const box = wa ? null : await mailboxOf(st, email);
    const k = countsOf(c, now); if (!k.pending) throw bad(wa ? 'No valid phone number left to send to.' : 'No valid email left to send to.');
    const sender = await senderOf(st, email, userName);
    const samples = c.rows.filter((r) => r.status === 'pending').slice(0, 3).map((r) => (wa ? { to: r.phone, subject: 'WhatsApp message', body: renderWhatsapp(c, r, sender).text } : renderEmail(c, r, sender)));
    const L = limits(), perDay = wa ? Math.min(L.perDay, WAQR_LIMITS.perDay) : L.perDay;
    const ap = { id: 'a' + uid(), aid: 'assistant', app: 'outreach', kind: 'outreach', tool: 'outreach', status: 'pending', at: now, campaignId: id, channel: wa ? 'whatsapp' : 'email', tplHash: c.tplHash, counts: k, samples,
      summary: wa ? `Send a WhatsApp message to ${k.pending} number${k.pending === 1 ? '' : 's'} (campaign “${c.name}”), one at a time, at most ${perDay} a day, from your linked WhatsApp`
        : `Send “${c.subject}” to ${k.pending} business${k.pending === 1 ? '' : 'es'} (campaign “${c.name}”), at most ${L.perDay} a day from ${box && box.acct ? box.acct : 'your ' + (box ? box.name : 'email')}` };
    await addApproval(st, email, ap);
    await recordActivity(st, email, c.rows.filter((r) => r.status === 'invalid' && !/^Duplicate of row/.test(r.reason || '')).map((r) => rowAct(c, r, 'skipped', r.reason || 'Not a valid ' + (wa ? 'phone number' : 'email')))); // ACT-5: who will NOT be messaged, and why
    await updC(st, email, id, (x) => { if (x.status !== 'draft') return false; x.status = 'awaiting_approval'; x.approvalId = ap.id; x.sender = sender; if (box) x.mailbox = box.id; (x.audit ||= []).push({ at: now, ev: 'submitted', hash: x.tplHash, counts: k }); });
    return { ...summary(await readC(st, email, id), null, now), approval: ap };
  });
  if (act === 'pause') { await updC(st, email, id, (x) => { if (x.status !== 'running') return false; x.status = 'paused'; x.pausedReason = 'Paused by you.'; (x.audit ||= []).push({ at: now, ev: 'paused', why: 'owner' }); }); return summary(await readC(st, email, id), null, now); }
  if (act === 'resume') return wrap(async () => {
    if (c.status !== 'paused') throw bad('Only a paused campaign can be resumed.');
    if (c.channel !== 'whatsapp' && !(await sendableIds(st, email)).length) throw bad(NO_MAILBOX);
    await updC(st, email, id, (x) => { if (x.status !== 'paused') return false; x.status = 'running'; x.pausedReason = ''; (x.audit ||= []).push({ at: now, ev: 'resumed' }); });
    return summary(await readC(st, email, id), null, now);
  });
  if (act === 'cancel') {
    const voided = c.status === 'awaiting_approval' ? c.approvalId : '';
    await updC(st, email, id, (x) => { if (['done', 'cancelled'].includes(x.status)) return false; x.status = 'cancelled'; (x.audit ||= []).push({ at: now, ev: 'cancelled' }); });
    if (voided) await voidApproval(st, email, voided);
    return summary(await readC(st, email, id), null, now);
  }
  if (act === 'retry') return wrap(async () => {
    const b = body(), n = Number(b.n) || 0; let moved = 0;
    // no n: every row that failed delivery (retryable). With n: that one row, if it is stuck in 'sending' or invalid (owner's decision: it may be sent twice)
    await updC(st, email, id, (x) => {
      moved = 0;
      for (const r of x.rows) {
        const target = n ? r.n === n && (r.status === 'invalid' || r.status === 'sending') : r.status === 'invalid' && r.retryable;
        if (!target) continue;
        r.status = 'pending'; r.attempts = 0; r.reason = ''; delete r.notBefore; delete r.retryable; delete r.claimedAt; moved++;
      }
      if (!moved) return false;
      if (x.status === 'done') { x.status = 'paused'; x.pausedReason = 'Rows were reset: press Resume to send them.'; }
      (x.audit ||= []).push({ at: now, ev: 'retry', rows: moved });
      return true;
    });
    return { moved, ...summary(await readC(st, email, id), null, now) };
  });
  if (act === 'delete') return wrap(async () => {
    if (['running', 'awaiting_approval'].includes(c.status)) throw bad('Pause or cancel the campaign before deleting it.');
    await st.put(KEY(email, id), null, now); return { ok: true };
  });
  throw new HttpError(404, 'not_found');
}

// an edited or cancelled campaign must not leave a live approval behind
async function voidApproval(st, email, apprId) {
  const { withApprovals } = await import('./appr-store.js');
  await withApprovals(st, email, (all) => { const a = all.find((x) => x.id === apprId); if (a && a.status === 'pending') { a.status = 'declined'; a.done = Date.now(); a.result = 'Withdrawn: the campaign changed.'; } return all; }).catch(() => {});
}
