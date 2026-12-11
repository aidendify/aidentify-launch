// ACT-1: one customer activity record. Every message we send, every message we did NOT send (and why), every reply and
// every social comment is written here, keyed by a CONTACT KEY, so the CRM, Front Desk and Chief all read the same facts.
//
//   contact key  p:<last 10 phone digits>  |  e:<lowercased email>  |  s:<network>:<handle lowercased>
//
// Names are never used to join records (two people can share a name). Clinic ids (leadId / patientId / enquiryId) are
// stored when known, but the key is always stored, so Outreach rows, inbound messages and commenters line up.
//
// One row per account (as_cust:<email>) with two parts:
//   contacts: a small rollup per key that is never truncated (last sent, last skip reason, last reply, last comment, counts)
//   events:   the detailed log, capped (newest kept)
// "Never contacted" is derived (a customer with no lastOut), it is not an event.
// recordActivity has its OWN lock (not withDataLock), so it is safe to call from inside a clinic mutation.
import crypto from 'node:crypto';

const parse = (v, d) => { try { return v == null ? d : (JSON.parse(v) ?? d); } catch { return d; } };
const clip = (s, n) => String(s ?? '').slice(0, n);
const digits = (s) => String(s || '').replace(/\D/g, '');
export const EVENT_CAP = 3000;
export const CONTACT_CAP = 20000;

// out: we sent / tried to send / chose not to.  in: they wrote.  note: a record (opt-out, consent).
export const TYPES = {
  sent: 'out', failed: 'out', skipped: 'out', rejected: 'out', comment_reply: 'out',
  inbound: 'in', stop: 'in', comment: 'in',
  optout: 'note', optin: 'note', decision: 'note',
};

export function contactKey({ phone, email, network, handle } = {}) {
  const d = digits(phone);
  if (d.length >= 10) return 'p:' + d.slice(-10);
  const e = String(email || '').trim().toLowerCase();
  if (e && e.includes('@')) return 'e:' + e;
  const h = String(handle || '').trim().replace(/^@/, '').toLowerCase();
  const n = String(network || '').trim().toLowerCase();
  if (h && n) return 's:' + n + ':' + h;
  return '';
}
// every key a person may be known by (phone and email both, for people on file with both)
export function contactKeys(o = {}) {
  const out = new Set();
  for (const k of [contactKey({ phone: o.phone }), contactKey({ email: o.email }), contactKey({ network: o.network, handle: o.handle })]) if (k) out.add(k);
  return [...out];
}

// per-account promise chain: serialises writes without touching the clinic data lock
const chains = new Map();
async function withLock(email, fn) {
  const prev = chains.get(email) || Promise.resolve();
  let release; const gate = new Promise((r) => { release = r; });
  const tail = prev.catch(() => {}).then(() => gate);
  chains.set(email, tail);
  await prev.catch(() => {});
  try { return await fn(); }
  finally { release(); if (chains.get(email) === tail) chains.delete(email); }
}
const rowKey = (email) => 'as_cust:' + email;
async function read(st, email) {
  const o = parse((await st.get(rowKey(email)))?.v, null);
  return o && typeof o === 'object' ? { contacts: o.contacts || {}, events: Array.isArray(o.events) ? o.events : [] } : { contacts: {}, events: [] };
}

// Pure: fold one event into a rollup (tests use it directly).
export function applyToRollup(r, ev) {
  const at = ev.at || Date.now();
  const k = r || { counts: { sent: 0, failed: 0, skipped: 0, replied: 0, comments: 0 } };
  k.counts = { sent: 0, failed: 0, skipped: 0, replied: 0, comments: 0, ...(k.counts || {}) };
  if (ev.name && !k.name) k.name = clip(ev.name, 80);
  if (ev.phone && !k.phone) k.phone = digits(ev.phone).slice(-15);
  if (ev.email && !k.email) k.email = clip(String(ev.email).toLowerCase(), 120);
  if (ev.handle && !k.handle) k.handle = clip(ev.handle, 80);
  for (const f of ['leadId', 'patientId', 'enquiryId']) if (ev.ids && ev.ids[f] != null) k[f] = ev.ids[f];
  switch (ev.type) {
    case 'sent': k.counts.sent++; k.lastOut = { at, channel: ev.channel || '', status: 'sent', source: ev.source || '' }; break;
    case 'failed': k.counts.failed++; k.lastOut = { at, channel: ev.channel || '', status: 'failed', reason: clip(ev.reason, 200), source: ev.source || '' }; break;
    case 'skipped': case 'rejected': k.counts.skipped++; k.lastSkip = { at, channel: ev.channel || '', reason: clip(ev.reason, 200), type: ev.type, source: ev.source || '' }; break;
    case 'comment_reply': k.counts.sent++; k.lastOut = { at, channel: ev.channel || '', status: 'sent', source: ev.source || '' }; break;
    case 'inbound': k.counts.replied++; k.lastIn = { at, channel: ev.channel || '' }; break;
    case 'stop': k.counts.replied++; k.lastIn = { at, channel: ev.channel || '' }; k.optOut = true; break;
    case 'comment': k.counts.comments++; k.lastComment = { at, network: ev.channel || '', post: clip(ev.post, 160), text: clip(ev.preview, 160) }; break;
    case 'optout': k.optOut = true; break;
    case 'optin': k.optOut = false; break;
    default: break; // 'decision' is only in the log
  }
  return k;
}

// Record one event or a list (a batch is one read and one write). Returns how many were written. Never throws:
// the activity record must not be able to break a send.
export async function recordActivity(st, email, evs) {
  try {
    const list = (Array.isArray(evs) ? evs : [evs]).filter((e) => e && TYPES[e.type]);
    if (!list.length || !email) return 0;
    return await withLock(email, async () => {
      const o = await read(st, email);
      let n = 0;
      for (const e of list) {
        const key = e.key || contactKey(e);
        const at = e.at || Date.now();
        // dedupe: the same thing recorded twice (a retried approval, a repeated poll) is one event
        if (e.token && o.events.some((x) => x.token === e.token)) continue;
        const row = { id: 'v' + at.toString(36) + crypto.randomBytes(4).toString('hex'), at, type: e.type, dir: TYPES[e.type], channel: clip(e.channel, 30), key, name: clip(e.name, 80), status: clip(e.status, 30), reason: clip(e.reason, 200), preview: clip(e.preview, 200), source: clip(e.source, 30), refId: clip(e.refId, 60), ...(e.token ? { token: clip(e.token, 120) } : {}), ...(e.ids ? { ids: e.ids } : {}) };
        o.events.push(row);
        if (key) o.contacts[key] = applyToRollup(o.contacts[key], { ...e, at });
        n++;
      }
      if (!n) return 0;
      if (o.events.length > EVENT_CAP) o.events = o.events.slice(-EVENT_CAP);
      const keys = Object.keys(o.contacts);
      if (keys.length > CONTACT_CAP) { // drop the quietest contacts, never the busiest
        const last = (k) => Math.max((o.contacts[k].lastOut || {}).at || 0, (o.contacts[k].lastIn || {}).at || 0, (o.contacts[k].lastSkip || {}).at || 0, (o.contacts[k].lastComment || {}).at || 0);
        keys.sort((a, b) => last(a) - last(b)).slice(0, keys.length - CONTACT_CAP).forEach((k) => { delete o.contacts[k]; });
      }
      await st.put(rowKey(email), JSON.stringify(o), Date.now());
      return n;
    });
  } catch (e) { console.error('activity:', e.message); return 0; }
}

// The rollup for one person: any of their keys, merged (a person on file with a phone and an email has two keys).
export function mergeRollups(list) {
  const out = { counts: { sent: 0, failed: 0, skipped: 0, replied: 0, comments: 0 }, optOut: false };
  for (const r of list.filter(Boolean)) {
    for (const f of Object.keys(out.counts)) out.counts[f] += (r.counts && r.counts[f]) || 0;
    if (r.optOut) out.optOut = true;
    for (const f of ['lastOut', 'lastSkip', 'lastIn', 'lastComment']) if (r[f] && (!out[f] || r[f].at > out[f].at)) out[f] = r[f];
  }
  return out;
}
// Why we have not contacted someone, in words for the owner (derived, not stored).
export function contactState(r) {
  if (!r) return { state: 'never', label: 'Not contacted yet' };
  if (r.optOut) return { state: 'optout', label: 'Opted out: do not message' };
  const out = r.lastOut && r.lastOut.at || 0, inn = r.lastIn && r.lastIn.at || 0, sk = r.lastSkip && r.lastSkip.at || 0;
  if (inn && inn >= out) return { state: 'replied', label: 'Replied' };
  if (r.lastOut && r.lastOut.status === 'failed' && out >= sk) return { state: 'failed', label: 'Send failed' + (r.lastOut.reason ? ': ' + r.lastOut.reason : '') };
  if (out) return { state: 'sent', label: 'Messaged' };
  if (sk) return { state: 'skipped', label: 'Not sent: ' + (r.lastSkip.reason || 'skipped') };
  if (r.lastComment) return { state: 'commented', label: 'Commented on a post' };
  return { state: 'never', label: 'Not contacted yet' };
}

export async function activitySummary(st, email) {
  const o = await read(st, email);
  return o.contacts;
}
// Newest first. Filter by contact keys, type, channel, since (ms).
export async function listActivity(st, email, { keys, type, channel, since, limit = 50 } = {}) {
  const o = await read(st, email);
  const want = keys && keys.length ? new Set(keys) : null;
  const out = [];
  for (let i = o.events.length - 1; i >= 0 && out.length < Math.min(500, Math.max(1, limit)); i--) {
    const e = o.events[i];
    if (want && !want.has(e.key)) continue;
    if (type && e.type !== type) continue;
    if (channel && String(e.channel).toLowerCase() !== String(channel).toLowerCase()) continue;
    if (since && e.at < since) continue;
    out.push(e);
  }
  return out;
}
export async function activityCounts(st, email, { since = 0 } = {}) {
  const o = await read(st, email);
  const c = {};
  for (const e of o.events) if (e.at >= since) c[e.type] = (c[e.type] || 0) + 1;
  return { contacts: Object.keys(o.contacts).length, events: o.events.length, byType: c };
}

// ---- words for people (the CRM list, Chief's tools and Chief's briefing all say it the same way) ----
const WHEN = (at) => new Date(at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
const CH = (c) => ({ whatsapp: 'WhatsApp', email: 'email', sms: 'SMS', instagram: 'Instagram', facebook: 'Facebook', x: 'X', linkedin: 'LinkedIn' }[String(c || '').toLowerCase()] || String(c || ''));
export function describeEvent(e) {
  const who = e.name || (e.key ? e.key.replace(/^[pes]:/, '') : '');
  const ch = CH(e.channel);
  const line = {
    sent: `${ch ? ch + ' ' : ''}message sent to ${who}`,
    failed: `${ch ? ch + ' ' : ''}message to ${who} FAILED${e.reason ? ': ' + e.reason : ''}`,
    skipped: `NOT sent to ${who}${e.reason ? ': ' + e.reason : ''}`,
    rejected: `message to ${who} rejected by you (not sent)`,
    comment_reply: `replied to ${who}'s ${ch} comment`,
    inbound: `${who} replied on ${ch || 'a channel'}${e.preview ? ': “' + String(e.preview).slice(0, 80) + '”' : ''}`,
    stop: `${who} said STOP on ${ch || 'a channel'} (opted out)`,
    comment: `${who} commented on our ${ch} post${e.preview ? ': “' + String(e.preview).slice(0, 80) + '”' : ''}`,
    optout: `${who} marked do-not-contact${e.reason ? ' (' + e.reason + ')' : ''}`,
    optin: `${who} allowed to be contacted again`,
    decision: `${e.channel || 'action'} ${e.status || 'decided'}${e.preview ? ': ' + String(e.preview).slice(0, 80) : ''}${e.reason ? ' (' + String(e.reason).slice(0, 80) + ')' : ''}`,
  }[e.type] || e.type;
  return WHEN(e.at) + ' · ' + line;
}
// A short briefing for Chief: the last 7 days in numbers, then the latest events. Never the whole log.
export async function activityDigest(st, email, now = Date.now(), n = 8) {
  const o = await read(st, email);
  const week = o.events.filter((e) => e.at >= now - 7 * 864e5);
  if (!week.length) return '';
  const c = (t) => week.filter((e) => e.type === t).length;
  const head = `Customer activity, last 7 days: ${c('sent') + c('comment_reply')} messages sent, ${c('skipped') + c('rejected')} not sent, ${c('failed')} failed, ${c('inbound')} replies, ${c('stop')} STOP, ${c('comment')} social comments. Use the customer_activity and recent_activity tools for who and why.`;
  return head + '\n' + week.slice(-n).reverse().map((e) => '- ' + describeEvent(e)).join('\n');
}
