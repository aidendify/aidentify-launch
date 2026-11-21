// Conversations inbox (email threads and logged social / WhatsApp replies) and social lead triggers (CLINIC, DEMO, RECALL).
import { q, one, tx } from './db.js';
import { CrmError, bad, notFound, str, int, pick, dateIso, normHandle } from './util.js';
import { logActivity, createTask, advanceStage, createDraft } from './outreach.js';
import { createBusiness } from './records.js';
import { dispatch } from './webhooks.js';

const IN_CH = ['instagram', 'facebook', 'linkedin', 'x', 'whatsapp', 'email'];
export async function listInbox(ws, query) {
  const unread = query.get('unread') === '1' || query.get('unread') === 'true';
  const ch = query.get('channel') ? pick(query.get('channel'), IN_CH, 'channel') : null;
  return q(`select t.id, t.channel, t.subject, t.unread, t.last_at, t.business_id, b.name business,
      (select json_build_object('direction', m.direction, 'body', left(m.body, 280), 'kind', m.kind, 'at', m.at) from message m where m.thread_id = t.id order by m.at desc limit 1) last
    from thread t left join business b on b.id = t.business_id
    where t.workspace_id = $1 and ($2::boolean is false or t.unread) and ($3::text is null or t.channel = $3)
      and exists (select 1 from message m where m.thread_id = t.id and m.direction = 'in')
    order by t.unread desc, t.last_at desc limit 200`, [ws, unread, ch]);
}
export async function getThread(ws, id) {
  const t = await one('select t.*, b.name business from thread t left join business b on b.id = t.business_id where t.workspace_id = $1 and t.id = $2', [ws, id]);
  if (!t) throw notFound('Conversation');
  return { ...t, messages: await q('select id, direction, from_addr, to_addr, body, kind, at from message where thread_id = $1 order by at, id', [id]) };
}
export async function markRead(ws, id, read = true) {
  const r = await one('update thread set unread = $3 where workspace_id = $1 and id = $2 returning id, unread', [ws, id, !read]);
  if (!r) throw notFound('Conversation'); return r;
}
async function findByHandle(ws, channel, handle) {
  const kinds = channel === 'whatsapp' ? ['whatsapp', 'phone'] : [channel];
  const norm = normHandle(kinds[0], handle); if (!norm) return null;
  const h = await one('select business_id from handle where workspace_id = $1 and kind = any($2) and norm = $3 limit 1', [ws, kinds, norm]);
  return h ? Number(h.business_id) : null;
}
// A routine logs an inbound DM / WhatsApp reply it saw. Marks Replied, stops sequences, lands unread in the inbox.
export async function logInbound(ws, actor, b) {
  const channel = pick(b.channel, IN_CH.filter((c) => c !== 'email'), 'channel'); if (!channel) throw bad('channel is required (instagram, facebook, linkedin, x or whatsapp).');
  const body = str(b.body, 10000, 'body', { required: true }), ext = str(b.external_id, 200, 'external_id', { required: true });
  let bid = b.business_id != null ? int(b.business_id, 'business_id') : await findByHandle(ws, channel, str(b.handle, 300, 'handle') || '');
  if (!bid) throw new CrmError(404, 'no_match', 'No business has that handle. Send business_id, or add the handle first.');
  if (!(await one('select 1 from business where workspace_id = $1 and id = $2', [ws, bid]))) throw notFound('Business');
  const key = channel + ':' + ext;
  if (await one('select 1 from message where workspace_id = $1 and external_id = $2', [ws, key])) return { duplicate: true, business_id: bid };
  const at = b.at ? new Date(dateIso(b.at, 'at')) : new Date();
  const th = await tx(async (t) => {
    const th = await t.one("insert into thread (workspace_id, business_id, channel, external_id, unread, last_at) values ($1,$2,$3,$4,true,$5) on conflict (workspace_id, channel, external_id) do update set unread = true, last_at = greatest(thread.last_at, excluded.last_at) returning id", [ws, bid, channel, str(b.thread_id, 200, 'thread_id') || ('biz:' + bid), at]);
    await t.q("insert into message (workspace_id, thread_id, business_id, direction, from_addr, body, external_id, at) values ($1,$2,$3,'in',$4,$5,$6,$7)", [ws, th.id, bid, str(b.handle, 300, 'handle') || '', body, key, at]);
    return th;
  });
  const act = await logActivity(ws, actor, { business_id: bid, type: channel === 'whatsapp' ? 'whatsapp_reply' : 'dm_reply', channel, body, account: str(b.account, 120, 'account') || '', idem_key: 'in:' + key, at: at.toISOString() }, { skipRules: true });
  return { business_id: bid, thread_id: Number(th.id), activity_id: act.id, stage: act.stage };
}
export async function replyDraft(ws, actor, threadId, b) {
  const t = await one('select * from thread where workspace_id = $1 and id = $2', [ws, threadId]); if (!t) throw notFound('Conversation');
  if (!t.business_id) throw bad('This conversation is not linked to a business.');
  return createDraft(ws, actor, { business_id: t.business_id, channel: t.channel, kind: 'reply', subject: t.channel === 'email' ? (t.subject.startsWith('Re:') ? t.subject : 'Re: ' + t.subject) : '', body: b.body });
}

export const TRIGGERS = ['CLINIC', 'DEMO', 'RECALL'];
const SOCIAL = ['instagram', 'facebook', 'linkedin', 'x'];
export async function triggerEvent(ws, actor, b) {
  const platform = pick(b.platform, SOCIAL, 'platform'); if (!platform) throw bad('platform is required.');
  const ext = str(b.external_id, 200, 'external_id', { required: true });
  const comment = str(b.comment_text, 5000, 'comment_text') || '';
  let word = b.trigger_word ? String(b.trigger_word).trim().toUpperCase() : (comment.toUpperCase().match(new RegExp('\\b(' + TRIGGERS.join('|') + ')\\b')) || [])[1];
  if (!word || !TRIGGERS.includes(word)) throw bad('trigger_word must be CLINIC, DEMO or RECALL (or appear in comment_text).');
  const profile = str(b.profile_url, 300, 'profile_url') || '', handle = str(b.handle, 120, 'handle') || '';
  const hv = profile || handle; if (!hv || !normHandle(platform, hv)) throw bad('Send a profile_url or handle for that platform.');
  const dup = await one('select id, business_id from trigger_event where workspace_id = $1 and platform = $2 and external_id = $3', [ws, platform, ext]);
  if (dup) return { duplicate: true, id: Number(dup.id), business_id: dup.business_id && Number(dup.business_id) };
  let bid = await findByHandle(ws, platform, hv), created = false;
  if (!bid) {
    const r = await createBusiness(ws, actor, { name: str(b.business_name, 200, 'business_name') || '@' + normHandle(platform, hv), source: 'Social: ' + platform, category: str(b.category, 120, 'category') || '', city: str(b.city, 120, 'city') || '', handles: [{ kind: platform, value: hv }], tags: ['social-lead'] }, { upsert: true });
    bid = r.id; created = r.created;
  }
  const at = b.at ? new Date(dateIso(b.at, 'at')) : new Date();
  const out = await tx(async (t) => {
    const ev = await t.one('insert into trigger_event (workspace_id, business_id, platform, profile_url, handle, trigger_word, comment_text, external_id, at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id', [ws, bid, platform, profile, handle, word, comment, ext, at]);
    await t.q("insert into activity (workspace_id, business_id, type, channel, direction, body, meta, created_by, at) values ($1,$2,'trigger',$3,'in',$4,$5,$6,$7)", [ws, bid, platform, comment || word, JSON.stringify({ trigger_word: word, trigger_event_id: Number(ev.id) }), actor, at]);
    const stage = await advanceStage(t, ws, bid, 'Replied', actor, { now: at });
    await t.q("update enrollment set status = 'stopped', stopped_reason = 'trigger', next_due_at = null where business_id = $1 and status = 'active'", [bid]);
    const task = await createTask(ws, actor, { business_id: bid, title: `Reply to ${handle || profile} on ${platform} (${word})`, due_at: new Date(at.getTime() + 2 * 3600e3).toISOString() }, t);
    return { id: Number(ev.id), stage, task_id: Number(task.id) };
  });
  dispatch(ws, 'trigger.received', { business_id: bid, platform, trigger_word: word }).catch(() => {});
  return { ...out, business_id: bid, created_business: created, trigger_word: word };
}
export async function listTriggers(ws) { return q('select e.*, b.name business from trigger_event e left join business b on b.id = e.business_id where e.workspace_id = $1 order by e.at desc limit 200', [ws]); }
