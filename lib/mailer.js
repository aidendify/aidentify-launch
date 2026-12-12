// Sends email from the account's connected mailbox, whichever the owner connected (MAIL-1/3):
//   1. Business email (any provider): the owner's own SMTP server, address + password (connector "smtp")
//   2. Gmail app password: SMTP smtp.gmail.com:465
//   3. Google sign-in (GOOGLE_CLIENT_ID/SECRET, scope gmail.compose): Gmail API users.messages.send
//   4. Composio with the developer key: the GMAIL_SEND_EMAIL tool
// Fallback for a whole server: GMAIL_USER + GMAIL_APP_PASSWORD in .env. SMTP_HOST/SMTP_PORT/SMTP_SECURE override the host (tests, other providers).
import { connectorCredentials, connectedList, privateIp, rememberAcct } from './connectors.js';
import { composioOutlookSend, composioSenderAddress, composioSendEmail, gmailNoMailbox, NO_MAILBOX_MSG, outlookNoMailbox, OUTLOOK_NO_MAILBOX_MSG } from './composio.js';
import { isEmail, stripTags } from './text.js';

const env = (k, d = '') => (process.env[k] ?? d).toString().trim();
const okEmail = (e) => isEmail(String(e || '').trim());
export const emailReadyEnv = () => Boolean(env('GMAIL_USER') && env('GMAIL_APP_PASSWORD'));
// The server's own mail for sign-in codes and password resets only (never customer mail): Brevo (BREVO_API_KEY, or
// BREVO_SMTP_LOGIN + BREVO_SMTP_KEY, with MAIL_FROM = a sender verified in Brevo) or the Gmail/SMTP fallback above.
const brevoApiReady = () => Boolean(env('BREVO_API_KEY') && okEmail(env('MAIL_FROM')));
const brevoSmtpReady = () => Boolean(env('BREVO_SMTP_LOGIN') && env('BREVO_SMTP_KEY') && okEmail(env('MAIL_FROM')));
export const systemMailReady = () => brevoApiReady() || brevoSmtpReady() || emailReadyEnv();
export const systemMailVia = () => (brevoApiReady() ? 'brevo-api' : brevoSmtpReady() ? 'brevo-smtp' : emailReadyEnv() ? 'gmail' : '');

// tracked emails are HTML (links rewritten + open pixel): send them as HTML with a plain-text copy
export const looksHtml = (b) => /<(p|br|div|a|img|html|body|table|span|strong|em|ul|ol|li|h[1-6])\b[^>]*>/i.test(String(b || ''));
// HTML → plain text in single passes (no backtracking regex): pictures out, "text (link)", line breaks, tags out
function eachTag(s, fn) {
  let out = '', i = 0;
  for (;;) {
    const lt = s.indexOf('<', i), gt = lt < 0 ? -1 : s.indexOf('>', lt + 1);
    if (gt < 0) return out + s.slice(i);
    const r = fn(s.slice(lt, gt + 1), gt + 1);
    if (r == null) { out += s.slice(i, gt + 1); i = gt + 1; continue; }
    out += s.slice(i, lt) + r.text; i = r.next;
  }
}
const linkText = (s) => { const low = s.toLowerCase(); return eachTag(s, (tag, next) => {
  if (!/^<a\s/i.test(tag)) return null;
  const h = tag.toLowerCase().indexOf('href='), q = h < 0 ? '' : tag[h + 5];
  if (q !== '"' && q !== "'") return null;
  const qe = tag.indexOf(q, h + 6), close = low.indexOf('</a>', next);
  if (qe < 0 || close < 0) return null;
  const inner = s.slice(next, close);
  if (inner.includes('\n') || tag.slice(h + 6, qe).includes('\n')) return null;
  return { text: inner + ' (' + tag.slice(h + 6, qe) + ')', next: close + 4 };
}); };
const brText = (s) => eachTag(s, (tag, next) => { if (!/^<br\s*\/?>$/i.test(tag)) return null; let k = next; while (k < s.length && /\s/.test(s[k])) k++; return { text: '\n', next: k }; });
export const htmlToText = (h) => stripTags(eachTag(brText(linkText(eachTag(String(h || ''), (tag, next) => (/^<img/i.test(tag) ? { text: '', next } : null)))), (tag, next) => (/^<\/(p|div|li|h[1-6]|tr)>$/i.test(tag) ? { text: '\n', next } : null))).replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\n{3,}/g, '\n\n').trim();
// srv = { host, port } of the owner's own mail server (MAIL-1 business email). Without it: the server-wide SMTP_* settings
// (default smtp.gmail.com, used by the Gmail app-password connection and by tests).
async function smtpTransport(user, pass, srv = {}) {
  let nodemailer;
  try { nodemailer = (await import('nodemailer')).default; } catch { throw new Error('Email sending needs the nodemailer package: run npm install.'); }
  const own = !!srv.host, test = env('SMTP_ALLOW_PRIVATE') === 'on';
  const port = Number((own && srv.port) || env('SMTP_PORT', '465'));
  // a business mail server: 465 is TLS from the start, 587 must upgrade to TLS (the password never goes in plain text)
  const secure = own && !test ? port === 465 : env('SMTP_SECURE', port === 465 ? 'true' : 'false') === 'true';
  let host = own ? srv.host : env('SMTP_HOST', 'smtp.gmail.com'), tls;
  if (own && !test) { // resolve once and connect to that public address (a name re-pointed to a private network later is refused)
    const dns = await import('node:dns/promises');
    const a = await dns.lookup(srv.host, { all: true }).catch(() => []);
    if (!a.length || a.some((x) => privateIp(x.address))) throw new Error('The mail server ' + srv.host + ' has no public address. Check the SMTP server with your email provider.');
    host = a[0].address; tls = { servername: srv.host }; // the certificate is still checked against the server name
  }
  return nodemailer.createTransport({ host, port, secure, ...(tls ? { tls } : {}), ...(own && !test && !secure ? { requireTLS: true } : {}), auth: { user, pass }, ignoreTLS: env('SMTP_IGNORE_TLS') === 'true', connectionTimeout: 15000 });
}
async function smtpSend(user, pass, { to, subject, body, from }, srv = {}) {
  const t = await smtpTransport(user, pass, srv);
  const info = await t.sendMail({ from: from || user, to, subject, ...(looksHtml(body) ? { html: body, text: htmlToText(body) } : { text: body }) });
  return info.messageId || 'sent';
}
export async function smtpVerify(user, pass, srv = {}) {
  await (await smtpTransport(user, pass, srv)).verify();
}
const b64url = (s) => Buffer.from(s).toString('base64url'); // URL-safe, no '=' padding
const hdr = (s) => /^[\x20-\x7e]*$/.test(s) ? s : '=?UTF-8?B?' + Buffer.from(s).toString('base64') + '?=';

// When this account belongs to an agency, the visible from-name and a one-line sign-off use that brand.
// The mailbox address stays the account's own connected Gmail. The platform mailbox is never substituted here.
async function brandEnvelope(st, email, mailbox, subject, body) {
  try {
    const { brandForAccount } = await import('./agency.js');
    const brand = await brandForAccount(st, email);
    if (!brand || !brand.name) return { subject, body, from: mailbox || undefined };
    const name = String(brand.name).replace(/["<>\r\n]/g, '').slice(0, 80);
    const support = String(brand.support_email || '').replace(/[\r\n]/g, '');
    let next = body;
    if (name && !next.includes('\n— ' + name)) next += '\n\n— ' + name + (support ? ' · ' + support : '');
    const from = mailbox && name ? '"' + name + '" <' + mailbox + '>' : (mailbox || undefined);
    return { subject, body: next, from };
  } catch { return { subject, body, from: mailbox || undefined }; }
}

// MAIL-1/3: the mailboxes an account can send from, in default order. 'gmail' covers Gmail and Google Workspace
// (except a Composio popup sign-in, which cannot send here). The owner's "Send from" choice wins when it is connected.
// Gmail first: an account that already sends from Gmail keeps doing so until the owner chooses otherwise (connecting
// Business email chooses it; an Outlook connected for the calendar does not take over the sending).
export const MAIL_SENDERS = ['gmail', 'smtp', 'outlook'];
export const MAIL_SENDER_NAMES = { smtp: 'Business email', outlook: 'Outlook / Microsoft 365', gmail: 'Gmail / Google Workspace' };
export const mailFromKey = (email) => 'as_mailfrom:' + email;
export async function sendableMailIds(st, email) {
  const list = await connectedList(st, email).catch(() => []);
  return MAIL_SENDERS.filter((id) => list.some((c) => c.id === id && c.via !== 'composio-account'));
}
export async function mailSenderId(st, email) {
  const ids = await sendableMailIds(st, email);
  const pick = String((await st.get(mailFromKey(email)).catch(() => null))?.v || '');
  return ids.includes(pick) ? pick : ids[0] || '';
}
// → { id, via } or throws with a message fit for the user
// Customers send only from their own connected mail. The server's own Gmail (GMAIL_USER) is used only when the
// caller says so (allowPlatform: the server owner's own account); ownOnly forces it off.
// senderId: send from exactly this mailbox (an approved campaign names it); without it, the owner's current choice.
export async function sendEmail({ st, email, secret, to, subject, body, ownOnly = false, allowPlatform = false, senderId = '' }) {
  to = String(to || '').trim(); subject = String(subject || '').trim().slice(0, 300); body = String(body || '').trim().slice(0, 20000);
  if (!okEmail(to)) throw new Error('“' + to + '” isn’t a valid email address.');
  if (!subject || !body) throw new Error('An email needs a subject and a body.');
  let sid;
  if (senderId) {
    // a Gmail that is gone or popup-only falls through to the Gmail branch below, which says exactly what is wrong
    if (senderId !== 'gmail' && !(await sendableMailIds(st, email)).includes(senderId)) { const x = new Error('The mailbox this campaign was approved to send from (' + (MAIL_SENDER_NAMES[senderId] || senderId) + ') is no longer connected. Connect it again in Settings › Integrations and press Resume, or start a new campaign from the mailbox you want.'); x.code = 'email_path'; throw x; }
    sid = senderId;
  } else sid = await mailSenderId(st, email).catch(() => '');
  if (sid === 'smtp') { // MAIL-1: business email from the owner's own mail server
    const sm = await connectorCredentials(st, email, 'smtp', secret);
    const envl = await brandEnvelope(st, email, sm.user, subject, body);
    return { id: await smtpSend(sm.user, sm.pass, { to, subject: envl.subject, body: envl.body, from: envl.from }, { host: sm.host, port: sm.port }), via: 'Email (' + sm.user + ')' };
  }
  if (sid === 'outlook') { // MAIL-2: Microsoft 365 / Outlook. Microsoft sends as the signed-in mailbox, so no sender lookup
    const oc = await connectorCredentials(st, email, 'outlook', secret);
    const envl = await brandEnvelope(st, email, '', subject, body);
    const who = oc.acct ? ' (' + oc.acct + ')' : '';
    const path = (m) => { const x = new Error(m); x.code = 'email_path'; return x; };
    if (oc.via === 'composio') {
      try { const r = await composioOutlookSend({ ca: oc.ca, email, to, subject: envl.subject || subject, body: envl.body }); return { id: r.data?.id || 'sent', via: 'Outlook' + who }; }
      catch (e) { if (outlookNoMailbox(e.message)) throw path(OUTLOOK_NO_MAILBOX_MSG); throw e; }
    }
    if (oc.access_token) { // own Microsoft app sign-in (Mail.Send): Microsoft Graph sendMail
      const r = await fetch('https://graph.microsoft.com/v1.0/me/sendMail', { method: 'POST', headers: { Authorization: 'Bearer ' + oc.access_token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: { subject: envl.subject || subject, body: { contentType: looksHtml(envl.body) ? 'HTML' : 'Text', content: envl.body }, toRecipients: [{ emailAddress: { address: to } }] }, saveToSentItems: true }) });
      if (r.status === 202 || r.ok) return { id: 'sent', via: 'Outlook' + who };
      const t = await r.text().catch(() => '');
      if (outlookNoMailbox(t)) throw path(OUTLOOK_NO_MAILBOX_MSG);
      const x = new Error('Outlook did not send the email (' + r.status + '): ' + t.slice(0, 300)); if (r.status === 401 || r.status === 403) x.code = 'EAUTH'; throw x;
    }
    throw path('Outlook connected through Composio’s sign-in can’t send email in this app. Disconnect Outlook and connect it again, then press Resume.');
  }
  const cr = await connectorCredentials(st, email, 'gmail', secret).catch(() => null);
  if (cr && cr.via === 'smtp') {
    const envl = await brandEnvelope(st, email, cr.user, subject, body);
    return { id: await smtpSend(cr.user, cr.pass, { to, subject: envl.subject, body: envl.body, from: envl.from }), via: 'Gmail (' + cr.user + ')' };
  }
  if (cr && cr.via === 'composio') {
    // CONN-3.4: the sender is named exactly, so Composio does not have to guess the mailbox
    const envl = await brandEnvelope(st, email, '', subject, body);
    // Gmail sends as the connected account, so the address is optional. Send without it first; only if Composio asks
    // for the sender do we look the address up, and retry once with it.
    const known = okEmail(cr.acct) ? String(cr.acct).trim().toLowerCase() : '';
    const args = { ca: cr.ca, email, to, subject: envl.subject || subject, body: envl.body };
    let r;
    const noMailbox = () => { const x = new Error(NO_MAILBOX_MSG); x.code = 'email_path'; return x; };
    try { r = await composioSendEmail({ ...args, from: known }); }
    catch (e) {
      if (gmailNoMailbox(e.message)) throw noMailbox();
      if (!/from_email|sender email address/i.test(String(e.message || ''))) throw e;
      let from = known, tried = [];
      if (!from) ({ address: from, tried } = await composioSenderAddress({ ca: cr.ca, email }));
      // Gmail refusing the profile with "Precondition check failed" means there is no mailbox: say that, not "type the address"
      if (!from && gmailNoMailbox(tried.join(' '))) throw noMailbox();
      if (!from) { const x = new Error('Composio asked for the sender address and could not read it (' + tried.join('; ') + '). Tell AIdentify the Gmail address you connected (Outreach › Gmail address), then press Resume.'); x.code = 'email_path'; throw x; }
      if (!known) await rememberAcct(st, email, 'gmail', from).catch(() => {});
      r = await composioSendEmail({ ...args, from });
    }
    return { id: (r.data && (r.data.id || r.data.messageId)) || 'sent', via: 'Gmail (Composio)' };
  }
  // Gmail connected through Composio's own sign-in (the popup) cannot send email in this app: email goes through the
  // developer key (or a Gmail app password). Said plainly, with a code the campaign can pause on, not retried.
  if (cr && cr.via === 'composio-account') {
    const e = new Error('Gmail connected through Composio’s sign-in can’t send email in this app. Add your Composio developer key (COMPOSIO_API_KEY in .env), then connect Gmail again, or use a Gmail app password.');
    e.code = 'email_path'; throw e;
  }
  if (cr && cr.access_token) {
    const mailbox = okEmail(cr.acct) ? cr.acct : '';
    const envl = await brandEnvelope(st, email, mailbox, subject, body);
    subject = envl.subject; body = envl.body;
    const bnd = 'aid' + Date.now().toString(36);
    const fromLine = envl.from ? [`From: ${envl.from}`] : [];
    const raw = (looksHtml(body)
      ? [...fromLine, `To: ${to}`, `Subject: ${hdr(subject)}`, 'MIME-Version: 1.0', `Content-Type: multipart/alternative; boundary="${bnd}"`, '', `--${bnd}`, 'Content-Type: text/plain; charset="UTF-8"', 'Content-Transfer-Encoding: 8bit', '', htmlToText(body), `--${bnd}`, 'Content-Type: text/html; charset="UTF-8"', 'Content-Transfer-Encoding: 8bit', '', body, `--${bnd}--`]
      : [...fromLine, `To: ${to}`, `Subject: ${hdr(subject)}`, 'MIME-Version: 1.0', 'Content-Type: text/plain; charset="UTF-8"', 'Content-Transfer-Encoding: 8bit', '', body]).join('\r\n');
    const r = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', { method: 'POST', signal: AbortSignal.timeout(20000),
      headers: { Authorization: 'Bearer ' + cr.access_token, 'content-type': 'application/json' }, body: JSON.stringify({ raw: b64url(raw) }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error('Gmail refused: ' + ((j.error && j.error.message) || r.status) + (r.status === 403 ? ' (reconnect Gmail and allow sending)' : ''));
    return { id: j.id, via: 'Gmail' + (cr.acct ? ' (' + cr.acct + ')' : '') };
  }
  if (emailReadyEnv() && allowPlatform && !ownOnly) return { id: await smtpSend(env('GMAIL_USER'), env('GMAIL_APP_PASSWORD'), { to, subject, body }), via: 'Gmail (' + env('GMAIL_USER') + ')' };
  throw new Error('Gmail isn’t connected. Open Apps → Gmail and connect it, or add a Gmail app password under Apps → With your own key.');
}

// system mail (sign-in codes): the server's own Gmail from .env
export async function sendSystemEmail({ to, subject, body, fromName }) {
  if (!systemMailReady()) throw new Error('no_system_mail');
  const name = String(fromName || '').replace(/["<>\r\n]/g, '').slice(0, 80);
  if (brevoApiReady()) {
    const html = looksHtml(body);
    const r = await fetch(env('BREVO_API_URL', 'https://api.brevo.com/v3/smtp/email'), { method: 'POST', signal: AbortSignal.timeout(15000),
      headers: { 'content-type': 'application/json', accept: 'application/json', 'api-key': env('BREVO_API_KEY') },
      body: JSON.stringify({ sender: { email: env('MAIL_FROM'), ...(name || env('MAIL_FROM_NAME') ? { name: name || env('MAIL_FROM_NAME') } : {}) }, to: [{ email: to }], subject,
        ...(html ? { htmlContent: body, textContent: htmlToText(body) } : { textContent: body }) }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error('Brevo answered ' + r.status + (j && j.message ? ': ' + String(j.message).slice(0, 160) : ''));
    return j.messageId || 'sent';
  }
  if (brevoSmtpReady()) {
    const from = (name ? '"' + name + '" ' : '') + '<' + env('MAIL_FROM') + '>';
    return smtpSend(env('BREVO_SMTP_LOGIN'), env('BREVO_SMTP_KEY'), { to, subject, body, from }, { host: env('BREVO_SMTP_HOST', 'smtp-relay.brevo.com'), port: Number(env('BREVO_SMTP_PORT', '587')) });
  }
  const from = name ? '"' + name + '" <' + env('GMAIL_USER') + '>' : undefined;
  return smtpSend(env('GMAIL_USER'), env('GMAIL_APP_PASSWORD'), { to, subject, body, from });
}

// ---------- reading Gmail with the same app password (IMAP, imap.gmail.com:993) ----------
// IMAP_HOST / IMAP_PORT / IMAP_SECURE override the server (tests, other providers).
const decodeQP = (s) => s.replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/gi, (_, h) => String.fromCharCode(Number.parseInt(h, 16)));
function snippetOf(src) {
  let s = String(src || ''); const i = s.search(/\r?\n\r?\n/); if (i > 0) s = s.slice(i);
  const b64 = /content-transfer-encoding:\s*base64/i.test(String(src).slice(0, i > 0 ? i : 2000));
  if (b64) { try { s = Buffer.from(s.replace(/[^A-Za-z0-9+/=]/g, ''), 'base64').toString('utf8'); } catch {} } else s = decodeQP(s);
  return stripTags(s.replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/gi, ' '), ' ').replace(/^--.*$/gm, ' ').replace(/^[A-Za-z-]+:.*$/gm, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 400);
}
export async function imapRecent(cr, q = '', { limit = 8 } = {}) {
  let ImapFlow;
  try { ({ ImapFlow } = await import('imapflow')); } catch { throw new Error('Reading Gmail needs the imapflow package: run npm install.'); }
  // MAIL-1: a business mailbox reads from its provider's IMAP server (cr.imap, only ever set from the known-provider table)
  // a business mailbox at an unknown provider is never read through the server-wide (Gmail) IMAP host: that would send its password to Google
  if (cr.host && !cr.imap) throw new Error('Reading this mailbox is not available for your email provider yet.');
  const own = !!cr.imap && env('SMTP_ALLOW_PRIVATE') !== 'on';
  const host = own ? cr.imap : env('IMAP_HOST', 'imap.gmail.com'), gmail = /gmail\.com$/i.test(host), what = gmail ? 'Gmail' : 'your mail server';
  const c = new ImapFlow({ host, port: own ? 993 : Number(env('IMAP_PORT', '993')), secure: own ? true : env('IMAP_SECURE', 'true') !== 'false', auth: { user: cr.user, pass: cr.pass }, logger: false, socketTimeout: 20000, greetingTimeout: 15000 });
  c.on('error', () => {});
  try { await c.connect(); } catch (e) { throw new Error(/auth|credentials|invalid/i.test(e.message + (e.responseText || '')) ? (gmail ? 'Gmail rejected the app password — reconnect Gmail in Plugins.' : 'Your mail server rejected the password — reconnect your business email.') : 'Couldn’t reach ' + what + ': ' + e.message); }
  const out = [];
  try {
    const lock = await c.getMailboxLock('INBOX');
    try {
      const unread = /\bunread\b/i.test(q), from = (String(q).match(/\bfrom\s+([\w.@+-]+)/i) || [])[1];
      const kw = (String(q).toLowerCase().match(/[a-z0-9@.]{4,}/g) || []).filter((w) => !/^(email|emails|mail|mails|gmail|inbox|recent|latest|unread|show|give|what|which|from|about|last|today|this|that|have|with|there|please|check|read|tell|messages?)$/.test(w));
      let uids = [];
      if (gmail) { // Gmail understands its own search syntax over IMAP
        const raw = [unread ? 'is:unread' : '', from ? 'from:' + from : '', kw.length && !unread && !from ? kw.slice(0, 4).join(' ') : '', 'newer_than:30d'].filter(Boolean).join(' ');
        uids = (await c.search({ gmraw: raw }, { uid: true })) || [];
        if (!uids.length && kw.length) uids = (await c.search({ gmraw: 'newer_than:14d' }, { uid: true })) || [];
      } else {
        const crit = { since: new Date(Date.now() - 30 * 864e5) }; if (unread) crit.seen = false; if (from) crit.from = from;
        uids = (await c.search(crit, { uid: true })) || [];
      }
      uids = uids.slice(-limit).reverse();
      if (uids.length) for await (const m of c.fetch(uids, { uid: true, envelope: true, flags: true, internalDate: true, source: { maxLength: 6000 } }, { uid: true })) {
        const e = m.envelope || {}, f = (e.from || [])[0] || {}, who = f.name ? `${f.name} <${f.address}>` : f.address || 'unknown';
        const at = (m.internalDate && new Date(m.internalDate).getTime()) || (e.date && new Date(e.date).getTime()) || null;
        const unseen = !(m.flags && (m.flags.has ? m.flags.has('\\Seen') : [...m.flags].includes('\\Seen')));
        out.push({ title: e.subject || '(no subject)', at, url: gmail ? 'https://mail.google.com/mail/u/0/#inbox' : '', text: `Email from ${who} on ${e.date ? new Date(e.date).toUTCString() : ''}${unseen ? ' (unread)' : ''}. Subject: ${e.subject || ''}. Preview: ${snippetOf(m.source)}` });
      }
    } finally { lock.release(); }
  } finally { try { await c.logout(); } catch {} }
  return out.sort((a, b) => (b.at || 0) - (a.at || 0));
}
