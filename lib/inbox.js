// Social Inbox (INBOX-1): one conversation list over the places a customer writes to the business.
//
// This is a READ-SIDE view. It copies no messages. It joins what already exists:
//   - comments / mentions on the owner's posts   -> c.engage.items   (lib/engage.js)
//   - WhatsApp by QR                              -> c.waThreads / c.waTriage (lib/wa-triage.js)
//   - the lead each person became                 -> c.enquiries -> c.leads (lib/flow.js)
// The only new data is metadata kept inside the clinic document (same lock, same tenant isolation):
//   c.inbox = { meta: { <threadKey>: { intent, closed, ... } }, audit: [ ...capped ] }
// All functions here are pure over `c`; the caller holds the account lock and saves.
import { INTENTS, ACTIONABLE, NO_REPLY, LEADISH } from './intent.js';

const clean = (s, n) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n);
const digits = (s) => String(s || '').replace(/\D/g, '');
const last10 = (s) => digits(s).slice(-10);
const ms = (iso) => Date.parse(iso) || 0;

export const STATES = ['waiting_on_us', 'waiting_on_customer', 'closed'];
export const LIMITS = { threads: 100, perThread: 10, audit: 200, meta: 400 };
// INBOX-6: how long a conversation may wait on us before it is flagged (owner setting), and the silent-customer nudge.
export const SLA = { def: 60, min: 15, max: 4320 };
export const NUDGE = { afterMs: 24 * 3600e3, max: 3, perRun: 5 };

export function settingsOf(c) {
  const m = Math.round(Number(c && c.inbox && c.inbox.settings && c.inbox.settings.slaMinutes));
  return { slaMinutes: m >= SLA.min && m <= SLA.max ? m : SLA.def };
}

export const socialKey = (network, author, cid) => 'c:' + clean(network, 20).toLowerCase() + ':' + (clean(author, 80).toLowerCase() || 'item-' + clean(cid, 40));
export const waKey = (phone) => 'wa:' + last10(phone);

const metaOf = (c, key) => ((c.inbox && c.inbox.meta && c.inbox.meta[key]) || {});

// The lead a thread became, if any (read only).
function leadFor(c, { enquiryId, phone }) {
  const leads = Array.isArray(c.leads) ? c.leads : [];
  let lead = null;
  if (enquiryId) {
    const q = (c.enquiries || []).find((x) => x.id === enquiryId);
    if (q && q.leadId) lead = leads.find((l) => l.id === q.leadId) || null;
    if (!lead) lead = leads.find((l) => l.enquiryId === enquiryId) || null;
  }
  if (!lead && last10(phone).length === 10) lead = leads.find((l) => last10(l.phone) === last10(phone)) || null;
  return lead ? { leadId: lead.id, stage: lead.stage, category: lead.category || '', score: lead.score || 0 } : { leadId: null, stage: '', category: '', score: 0 };
}

// Comments and mentions: group engage items by network + author. Our own comments on other people's posts are not a conversation.
function socialThreads(c) {
  const by = new Map();
  for (const it of (c.engage && c.engage.items) || []) {
    if (it.kind === 'comment') continue;
    const key = socialKey(it.network, it.author || it.authorName, it.cid);
    if (!by.has(key)) by.set(key, { key, source: 'comment', network: it.network, name: it.authorName || it.author || 'Someone', handle: it.author || '', items: [] });
    by.get(key).items.push(it);
  }
  const out = [];
  for (const t of by.values()) {
    const msgs = []; let pending = null, enquiryId = null, answer = null;
    for (const it of t.items) {
      if (it.enquiryId) enquiryId = enquiryId || it.enquiryId;
      if (it.answer && (!answer || ms(it.at) > ms(answer.at))) answer = { ...it.answer, at: it.at, itemId: it.id }; // INBOX-4: the newest answer from approved facts
      if (it.kind !== 'followup') msgs.push({ dir: 'in', text: it.text, at: it.at, itemId: it.id, via: 'comment', post: it.post || '' });
      if (it.status === 'sent' && it.draft) msgs.push({ dir: 'out', text: it.draft, at: it.sentAt ? new Date(it.sentAt).toISOString() : it.at, itemId: it.id, via: 'comment', auto: !!it.auto });
      else if (['pending', 'sending', 'failed'].includes(it.status) && it.draft && (!pending || ms(it.at) > ms(pending.at))) pending = { itemId: it.id, text: it.draft, status: it.status, at: it.at };
    }
    msgs.sort((a, b) => ms(a.at) - ms(b.at));
    const lastIn = [...t.items].filter((it) => it.kind !== 'followup').sort((a, b) => ms(b.at) - ms(a.at))[0];
    const p10 = (t.items.find((it) => it.phone) || {}).phone || '';
    out.push({ ...t, msgs, pending, answer, enquiryId, phone: p10 ? '91' + p10 : '', ownerSkipped: !!(lastIn && lastIn.status === 'skipped' && !pending) });
  }
  return out;
}

function whatsappThreads(c) {
  const out = [];
  for (const [phone, msgs] of Object.entries(c.waThreads || {})) {
    if (!Array.isArray(msgs) || !msgs.length) continue;
    const k = last10(phone);
    const person = (c.patients || []).find((x) => last10(x.phone) === k);
    const enq = (c.enquiries || []).find((x) => last10(x.phone) === k);
    out.push({ key: waKey(phone), source: 'whatsapp', network: 'WhatsApp', name: (person && person.name) || (enq && enq.name) || '+' + digits(phone), handle: '+' + digits(phone),
      msgs: msgs.map((m) => ({ dir: m.dir, text: m.text, at: m.at, via: 'whatsapp' })), pending: null, enquiryId: enq ? enq.id : null, phone: digits(phone), ownerSkipped: false });
  }
  // unknown numbers waiting for Accept / Decline: one card each, nothing more is kept
  for (const card of c.waTriage || []) {
    out.push({ key: waKey(card.phone), source: 'whatsapp', network: 'WhatsApp', name: card.name || '+' + digits(card.phone), handle: '+' + digits(card.phone), triageId: card.id,
      msgs: [{ dir: 'in', text: card.preview, at: card.at, via: 'whatsapp' }], pending: null, enquiryId: null, phone: digits(card.phone), ownerSkipped: false });
  }
  return out;
}

function shape(c, t, now, sla = SLA.def) {
  const meta = metaOf(c, t.key);
  const real = t.msgs;
  const last = real[real.length - 1] || null;
  let state = last && last.dir === 'out' ? 'waiting_on_customer' : 'waiting_on_us';
  // closed stays closed until the customer writes again
  const wroteSince = last && last.dir === 'in' && ms(last.at) > ms(meta.closedAt);
  if ((meta.closed && !wroteSince) || t.ownerSkipped) state = 'closed';
  // thanks, spam and STOP need no answer: they do not sit in the "waiting on us" list unless a draft is already waiting
  else if (state === 'waiting_on_us' && NO_REPLY.includes(meta.intent) && !t.pending) state = 'closed';
  const waitingSince = state === 'waiting_on_us' && last ? last.at : '';
  // a WhatsApp reply the owner has not approved yet (INBOX-5); the public comment reply is `pendingDraft`
  const wd = (c.drafts || []).find((d) => d.source === 'inbox' && d.threadKey === t.key && d.status === 'pending');
  return {
    key: t.key, source: t.source, network: t.network, name: t.name, handle: t.handle, phone: t.phone || '', triageId: t.triageId || '',
    waDraft: wd ? { draftId: wd.id, approvalId: wd.approvalId, text: wd.body, at: new Date(wd.at).toISOString() } : null,
    intent: meta.intent || '', confidence: meta.confidence || 0, state, closed: state === 'closed',
    lastAt: last ? last.at : '', lastText: last ? clean(last.text, 160) : '', lastDir: last ? last.dir : '',
    waitingSince, waitingMs: waitingSince ? Math.max(0, now - ms(waitingSince)) : 0,
    overdue: !!waitingSince && now - ms(waitingSince) > sla * 60e3, // INBOX-6: waiting on us longer than the owner's limit
    nudges: t.source === 'whatsapp' ? nudgeCount(c, t.key) : 0,
    pendingDraft: t.pending, answer: t.answer || meta.answer || null, messages: real.slice(-LIMITS.perThread),
    ...leadFor(c, t),
  };
}

// Nudges queued for this thread since the customer last wrote (declined ones count: the owner said no, we do not push).
function nudgeCount(c, key) {
  const since = lastInAt(c, key);
  return (c.drafts || []).filter((d) => d.source === 'inbox' && d.nudge && d.threadKey === key && (d.at || 0) >= since).length;
}
function lastNudgeAt(c, key) {
  return (c.drafts || []).filter((d) => d.source === 'inbox' && d.nudge && d.threadKey === key).reduce((m, d) => Math.max(m, d.at || 0), 0);
}
function lastInAt(c, key) {
  const phone = key.startsWith('wa:') ? key.slice(3) : '';
  const k = Object.keys(c.waThreads || {}).find((p) => last10(p) === phone);
  const m = k ? [...c.waThreads[k]].reverse().find((x) => x.dir === 'in') : null;
  return m ? ms(m.at) : 0;
}

// Everything the Inbox tab (and Chief) shows. Pure: no writes.
export function socialInbox(c, now = Date.now()) {
  const sla = settingsOf(c).slaMinutes;
  const threads = [...socialThreads(c), ...whatsappThreads(c)].map((t) => shape(c, t, now, sla))
    .sort((a, b) => (a.state === 'waiting_on_us' ? 0 : a.state === 'waiting_on_customer' ? 1 : 2) - (b.state === 'waiting_on_us' ? 0 : b.state === 'waiting_on_customer' ? 1 : 2) || ms(b.lastAt) - ms(a.lastAt))
    .slice(0, LIMITS.threads);
  const count = (f) => threads.filter(f).length;
  const byIntent = {}; for (const t of threads) if (t.intent && t.state !== 'closed') byIntent[t.intent] = (byIntent[t.intent] || 0) + 1;
  const oldest = threads.filter((t) => t.state === 'waiting_on_us' && t.waitingSince).sort((a, b) => ms(a.waitingSince) - ms(b.waitingSince))[0];
  return {
    threads,
    summary: { total: threads.length, waitingOnUs: count((t) => t.state === 'waiting_on_us'), waitingOnCustomer: count((t) => t.state === 'waiting_on_customer'), closed: count((t) => t.state === 'closed'), byIntent, oldestWaitingAt: oldest ? oldest.waitingSince : '', overdue: count((t) => t.overdue), slaMinutes: sla },
    audit: ((c.inbox && c.inbox.audit) || []).slice(0, 30),
  };
}

// ---------- metadata the inbox owns (written under the caller's account lock) ----------
export function ensureInbox(c) {
  const i = c.inbox && typeof c.inbox === 'object' ? c.inbox : {};
  c.inbox = { meta: i.meta && typeof i.meta === 'object' && !Array.isArray(i.meta) ? i.meta : {}, audit: Array.isArray(i.audit) ? i.audit : [], settings: i.settings && typeof i.settings === 'object' ? i.settings : {} };
  return c.inbox;
}
export function setMeta(c, key, patch) {
  const i = ensureInbox(c);
  i.meta[key] = { ...(i.meta[key] || {}), ...patch, at: new Date().toISOString() };
  const keys = Object.keys(i.meta);
  if (keys.length > LIMITS.meta) for (const k of keys.sort((a, b) => ms(i.meta[a].at) - ms(i.meta[b].at)).slice(0, keys.length - LIMITS.meta)) delete i.meta[k];
  return i.meta[key];
}
// What the latest message wanted (lib/intent.js). A vague "ok" after a price question does not erase the price question.
export function noteIntent(c, key, { intent, confidence = 0 }) {
  if (!INTENTS.includes(intent)) return;
  if (intent === 'other' && ACTIONABLE.includes(metaOf(c, key).intent)) return;
  setMeta(c, key, { intent, confidence: Math.round(Number(confidence) * 100) / 100 || 0 });
}
// Rule 7: every outbound step is written down. who = owner | agent | auto.
export function audit(c, { who, action, thread = '', channel = '', ref = '', note = '' }, now = Date.now()) {
  const i = ensureInbox(c);
  i.audit.unshift({ at: new Date(now).toISOString(), who: ['owner', 'agent', 'auto'].includes(who) ? who : 'agent', action: clean(action, 40), thread: clean(thread, 120), channel: clean(channel, 20), ref: clean(ref, 80), note: clean(note, 240) });
  i.audit = i.audit.slice(0, LIMITS.audit);
}
// INBOX-8: Chief's plain-language answer to "who is waiting for a reply?", "any price questions?", "leads from Instagram?".
// Built from the records with no model call. Only names, channels and what they want are shown, never the customer's words.
const WANTS = { price: 'asked the price', booking: 'wants to book', info: 'asked for details', complaint: 'complaint', spam: 'looks like spam', thanks: 'thanked us', optout: 'asked us to stop' };
const NETS = [[/\binstagram\b|\binsta\b/, 'Instagram'], [/\bfacebook\b/, 'Facebook'], [/\bwhatsapp\b/, 'WhatsApp'], [/\btwitter\b|\bx\b(?= (mentions?|comments?|replies|messages?|leads?))/, 'X']];
const ago = (m) => (m < 60 ? m + ' min' : m < 2880 ? Math.round(m / 60) + ' h' : Math.round(m / 1440) + ' days');
export function inboxAnswer(c, text, now = Date.now()) {
  const t = String(text || '').toLowerCase(), v = socialInbox(c, now), S = v.summary;
  const net = (NETS.find(([re]) => re.test(t)) || [])[1] || '';
  const price = /\b(price|prices|cost|rates?)\b/.test(t), leads = /\bleads?\b/.test(t);
  let rows = v.threads.filter((x) => x.state !== 'closed' && (!net || x.network === net));
  let head, none;
  if (price) { rows = rows.filter((x) => x.intent === 'price'); head = (n) => `${n} open price question${n === 1 ? '' : 's'}${net ? ' on ' + net : ''}`; none = `No price questions are open${net ? ' on ' + net : ''}.`; }
  else if (leads) { rows = rows.filter((x) => x.leadId); head = (n) => `${n} lead${n === 1 ? '' : 's'} from ${net || 'your conversations'}`; none = `No leads from ${net || 'your conversations'} yet.`; }
  else { rows = rows.filter((x) => x.state === 'waiting_on_us'); head = (n) => `${n} conversation${n === 1 ? '' : 's'} waiting on you${net ? ' on ' + net : ''}`; none = `No customer conversations are waiting on you${net ? ' on ' + net : ''}.` + (S.waitingOnCustomer ? ` ${S.waitingOnCustomer} waiting on customers to answer.` : ''); }
  if (!rows.length) return none;
  const late = rows.filter((x) => x.overdue).length;
  return `${head(rows.length)}${late ? ` (${late} overdue, limit ${S.slaMinutes >= 60 && S.slaMinutes % 60 === 0 ? S.slaMinutes / 60 + ' h' : S.slaMinutes + ' min'})` : ''}:\n`
    + rows.slice(0, 10).map((x) => `- ${clean(x.name, 40)} · ${x.network} · ${WANTS[x.intent] || 'no clear ask yet'}${x.state === 'waiting_on_us' && x.waitingMs ? ' · waiting ' + ago(Math.round(x.waitingMs / 60000)) : ''}${x.overdue ? ' (overdue)' : ''}`).join('\n')
    + (rows.length > 10 ? `\n…and ${rows.length - 10} more.` : '') + '\nOpen CRM › Inbox to reply. Replies wait for your approval: nothing is sent until you approve.';
}
// INBOX-6: WhatsApp conversations where a customer asked a buying question, we answered, and they have gone quiet.
// Pure: returns who is due a nudge; the caller queues the drafts (approval) under the account lock.
// Only threads about a price / booking / details ask are chased (the WhatsApp thread also holds reminders and recalls).
// At most NUDGE.max per silence, one per 24 hours, none for closed threads or a thread that already has a draft waiting.
export function nudgeDue(c, now = Date.now()) {
  const out = [];
  for (const t of socialInbox(c, now).threads) {
    if (t.source !== 'whatsapp' || t.triageId || t.state !== 'waiting_on_customer' || t.lastDir !== 'out' || t.waDraft) continue;
    if (!LEADISH.includes(t.intent) || digits(t.phone).length < 11) continue;
    if (now - ms(t.lastAt) < NUDGE.afterMs || now - lastNudgeAt(c, t.key) < NUDGE.afterMs) continue;
    if (nudgeCount(c, t.key) >= NUDGE.max) continue;
    out.push({ key: t.key, phone: digits(t.phone), name: t.name, count: nudgeCount(c, t.key) });
  }
  return out.slice(0, NUDGE.perRun);
}
// The owner sets how long a conversation may wait on us before it is flagged.
export function setSla(c, minutes) {
  const m = Math.round(Number(minutes));
  if (!(m >= SLA.min && m <= SLA.max)) { const e = new Error(`Choose between ${SLA.min} minutes and ${SLA.max / 60} hours.`); e.status = 400; e.code = 'bad_sla'; throw e; }
  const i = ensureInbox(c); i.settings = { ...(i.settings || {}), slaMinutes: m };
  audit(c, { who: 'owner', action: 'sla', note: m + ' minutes' });
}
// The owner closes a conversation (nothing more to do) or reopens it.
export function setClosed(c, key, closed, now = Date.now()) {
  const k = clean(key, 140);
  if (!socialInbox(c, now).threads.some((t) => t.key === k)) { const e = new Error('That conversation is not on file.'); e.status = 404; e.code = 'not_found'; throw e; }
  setMeta(c, k, { closed: !!closed, closedAt: closed ? new Date(now).toISOString() : '' });
  audit(c, { who: 'owner', action: closed ? 'close' : 'reopen', thread: k }, now);
}
