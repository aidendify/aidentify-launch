// Outreach engine: activities (every touch), stage moves, daily caps, warm-up rule, drafts with copy lint and approval,
// email sending (sink by default), WhatsApp click-to-send links, Day 0 / 3 / 7 sequences, work queues, Gmail sync.
import { q, one, tx } from './db.js';
import { CrmError, bad, notFound, str, int, pick, dateIso, istDay, istDayStart, normHandle, KIND_LABEL } from './util.js';
import { lintCopy } from './lint.js';
import { sendEmail, fromAddress, transportName } from './email.js';
import { classify, addrOf, fixtureMessages } from './gmail.js';
import { dispatch } from './webhooks.js';
import { DEFAULT_CAPS } from './seed.js';

export const ACTIVITY_TYPES = ['note', 'warm', 'follow', 'like', 'comment', 'connect', 'dm_first', 'dm_followup', 'dm_reply', 'email_sent', 'email_followup', 'email_reply', 'email_auto', 'email_bounce', 'whatsapp_sent', 'whatsapp_reply', 'call', 'meeting', 'import'];
export const CHANNELS = ['instagram', 'facebook', 'linkedin', 'x', 'email', 'whatsapp', 'phone', 'web', ''];
const OUT = new Set(['warm', 'follow', 'like', 'comment', 'connect', 'dm_first', 'dm_followup', 'email_sent', 'email_followup', 'whatsapp_sent', 'call']);
const IN = new Set(['dm_reply', 'email_reply', 'email_auto', 'email_bounce', 'whatsapp_reply']);
const REPLY = new Set(['dm_reply', 'email_reply', 'whatsapp_reply']);
const CONTACTED = new Set(['dm_first', 'dm_followup', 'email_sent', 'email_followup', 'whatsapp_sent', 'call']);
const DM_CH = new Set(['instagram', 'facebook', 'linkedin', 'x']);
const env = (k, d = '') => (process.env[k] ?? d).toString().trim();

// Only tests may move the clock (CRM_ALLOW_CLOCK=1).
export const clock = (v) => (v != null && env('CRM_ALLOW_CLOCK') === '1') ? new Date(dateIso(v, 'now')) : new Date();

export async function caps(ws) { const w = await one('select settings from workspace where id = $1', [ws]); return { ...DEFAULT_CAPS, ...((w && w.settings && w.settings.caps) || {}) }; }
export async function capUsage(ws, now = new Date(), t = { q }) {
  const start = istDayStart(istDay(now)), end = new Date(start.getTime() + 864e5);
  const rows = await t.q(`select channel, type, count(*)::int n from activity where workspace_id = $1 and at >= $2 and at < $3 and type in ('dm_first','connect','email_sent') group by 1, 2`, [ws, start, end]);
  const used = {}; for (const r of rows) { const k = r.type === 'connect' ? 'linkedin_connect' : r.type === 'email_sent' ? 'email' : r.channel; used[k] = (used[k] || 0) + r.n; }
  const lim = await caps(ws), out = {};
  for (const k of Object.keys(lim)) out[k] = { used: used[k] || 0, limit: lim[k], left: Math.max(0, lim[k] - (used[k] || 0)) };
  return { date: istDay(now), caps: out };
}
const capKey = (type, channel) => type === 'connect' ? 'linkedin_connect' : type === 'dm_first' ? channel : type === 'email_sent' ? 'email' : null;

export async function hasReplied(t, bid) { return !!(await t.one("select 1 from activity where business_id = $1 and type = any($2) limit 1", [bid, [...REPLY]])); }
export async function advanceStage(t, ws, bid, name, actor, { force = false, now = new Date() } = {}) {
  const o = await t.one('select o.id, o.pipeline_id, s.position, s.kind, s.name from opportunity o join stage s on s.id = o.stage_id where o.business_id = $1 order by o.id limit 1 for update of o', [bid]);
  if (!o) return null;
  const target = await t.one('select * from stage where pipeline_id = $1 and lower(name) = lower($2)', [o.pipeline_id, name]);
  if (!target) return null;
  if (!force && (o.kind !== 'open' || target.position <= o.position)) return null;
  await t.q('update opportunity set stage_id = $2, stage_changed_at = $3 where id = $1', [o.id, target.id, now]);
  await t.q("insert into activity (workspace_id, business_id, type, body, meta, created_by, at) values ($1,$2,'stage_change',$3,$4,$5,$6)", [ws, bid, `${o.name} → ${target.name}`, JSON.stringify({ from: o.name, to: target.name }), actor, now]);
  dispatch(ws, 'stage.changed', { business_id: bid, from: o.name, to: target.name }).catch(() => {});
  return target.name;
}
async function stopEnrollments(t, bid, reason) { await t.q("update enrollment set status = 'stopped', stopped_reason = $2, next_due_at = null where business_id = $1 and status = 'active'", [bid, reason]); }

// The one write path for a touch. Enforces caps, warm-up and lint for first DMs. → { id, duplicate?, stage? }
export async function logActivity(ws, actor, b, { now = new Date(), skipRules = false } = {}) {
  const bid = int(b.business_id, 'business_id');
  const type = pick(b.type, ACTIVITY_TYPES, 'type'); if (!type) throw bad('type is required.');
  const channel = b.channel == null ? '' : pick(b.channel, CHANNELS.filter(Boolean), 'channel') || '';
  const body = str(b.body, 10000, 'body') || '', account = str(b.account, 120, 'account') || '', status = str(b.status, 120, 'status') || '';
  const idem = str(b.idem_key, 200, 'idem_key') || null;
  const at = b.at ? new Date(dateIso(b.at, 'at')) : now;
  const meta = b.meta && typeof b.meta === 'object' && !Array.isArray(b.meta) ? b.meta : {};
  if (JSON.stringify(meta).length > 4000) throw bad('meta is too large.');
  if ((type === 'dm_first' || type === 'dm_followup' || type === 'connect') && !DM_CH.has(channel)) throw bad(`${type} needs channel instagram, facebook, linkedin or x.`);
  return tx(async (t) => {
    const biz = await t.one('select id from business where workspace_id = $1 and id = $2 for update', [ws, bid]); if (!biz) throw notFound('Business');
    if (idem) { const dup = await t.one('select id from activity where workspace_id = $1 and idem_key = $2', [ws, idem]); if (dup) return { id: Number(dup.id), duplicate: true }; }
    if (!skipRules) {
      const ck = capKey(type, channel);
      if (ck) {
        const u = (await capUsage(ws, at, t)).caps[ck];
        if (u && u.left <= 0) throw new CrmError(429, 'cap_reached', `Daily cap reached for ${ck.replace('_', ' ')} (${u.limit} a day, IST).`, { cap: ck, ...u });
      }
      if (type === 'dm_first') {
        const exempt = await t.one("select 1 from business_tag bt join tag g on g.id = bt.tag_id where bt.business_id = $1 and g.name_lc = 'warmup-exempt'", [bid]);
        const warm = await t.one("select max(at) at from activity where business_id = $1 and type = 'warm'", [bid]);
        if (!exempt && (!warm.at || at.getTime() - new Date(warm.at).getTime() < 864e5)) throw new CrmError(422, 'not_warmed', 'Warm this business up (follow, like, comment) at least 1 day before the first DM.');
        const prev = await t.one("select 1 from activity where business_id = $1 and type = 'dm_first' and channel = $2", [bid, channel]);
        if (prev) throw new CrmError(409, 'already_sent', `A first DM on ${KIND_LABEL[channel]} was already logged for this business. Log a dm_followup instead.`);
      }
      if (type === 'dm_first' || type === 'dm_followup') {
        const problems = lintCopy(body, { channel, replied: await hasReplied(t, bid) });
        if (problems.length) throw new CrmError(422, 'lint_failed', problems.map((p) => p.message).join(' '), { lint: problems });
      }
    }
    const dir = OUT.has(type) ? 'out' : IN.has(type) ? 'in' : 'none';
    const r = await t.one('insert into activity (workspace_id, business_id, type, channel, account, direction, body, status, meta, idem_key, created_by, at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning id', [ws, bid, type, channel, account, dir, body, status, JSON.stringify(meta), idem, actor, at]);
    let stage = null;
    if (type === 'warm') stage = await advanceStage(t, ws, bid, 'Warmed', actor, { now: at });
    if (CONTACTED.has(type)) stage = await advanceStage(t, ws, bid, 'Contacted', actor, { now: at });
    if (REPLY.has(type)) { stage = await advanceStage(t, ws, bid, 'Replied', actor, { now: at }); await stopEnrollments(t, bid, 'replied'); dispatch(ws, 'reply.received', { business_id: bid, channel, type }).catch(() => {}); }
    if (type === 'email_bounce' && meta.address) await t.q("update handle set validity = 'bounced' where business_id = $1 and kind = 'email' and norm = $2", [bid, String(meta.address).toLowerCase()]);
    return { id: Number(r.id), stage };
  });
}
export async function timeline(ws, bid, { limit = 100 } = {}) {
  const b = await one('select id from business where workspace_id = $1 and id = $2', [ws, bid]); if (!b) throw notFound('Business');
  const [acts, tasks, drafts, msgs] = await Promise.all([
    q('select id, type, channel, account, direction, body, status, meta, created_by, at from activity where business_id = $1 order by at desc, id desc limit $2', [bid, limit]),
    q('select id, title, due_at, done_at, owner_email, created_at from task where business_id = $1 order by coalesce(done_at, due_at, created_at) desc', [bid]),
    q('select id, channel, kind, subject, body, status, lint, created_at, sent_at from draft where business_id = $1 order by id desc limit 50', [bid]),
    q('select m.id, t.channel, m.direction, m.from_addr, m.body, m.kind, m.at from message m join thread t on t.id = m.thread_id where m.business_id = $1 order by m.at desc limit 50', [bid]),
  ]);
  return { activities: acts, tasks, drafts, messages: msgs };
}

/* ---- tasks ---- */
export async function createTask(ws, actor, b, t = { one }) {
  const title = str(b.title, 300, 'title', { required: true });
  const bid = b.business_id == null ? null : int(b.business_id, 'business_id');
  if (bid && !(await t.one('select 1 from business where workspace_id = $1 and id = $2', [ws, bid]))) throw notFound('Business');
  return t.one('insert into task (workspace_id, business_id, title, due_at, owner_email) values ($1,$2,$3,$4,$5) returning *', [ws, bid, title, dateIso(b.due_at, 'due_at') || null, str(b.owner_email, 200, 'owner_email') || actor]);
}
export async function listTasks(ws, view = 'open', now = new Date()) {
  const end = new Date(istDayStart(istDay(now)).getTime() + 864e5);
  const where = { open: 'done_at is null', today: 'done_at is null and due_at < $2::timestamptz', overdue: 'done_at is null and due_at < $3::timestamptz', done: 'done_at is not null', all: 'true' }[view];
  if (!where) throw bad('view must be open, today, overdue, done or all.');
  return q(`select t.*, b.name business from task t left join business b on b.id = t.business_id where t.workspace_id = $1 and ${where} and $2::timestamptz is not null and $3::timestamptz is not null order by t.due_at nulls last, t.id limit 500`, [ws, end, now]);
}
export async function patchTask(ws, actor, id, b) {
  return tx(async (t) => {
    const cur = await t.one('select * from task where workspace_id = $1 and id = $2 for update', [ws, id]); if (!cur) throw notFound('Task');
    const title = str(b.title, 300, 'title'), due = b.due_at === null ? null : dateIso(b.due_at, 'due_at');
    let done = cur.done_at; if (b.done === true && !cur.done_at) done = new Date(); if (b.done === false) done = null;
    const r = await t.one('update task set title = coalesce($3, title), due_at = case when $5 then $4::timestamptz else due_at end, done_at = $6 where id = $1 and workspace_id = $2 returning *', [id, ws, title || null, due || null, b.due_at !== undefined, done]);
    if (b.done === true && !cur.done_at && cur.business_id) await t.q("insert into activity (workspace_id, business_id, type, body, created_by) values ($1,$2,'task_done',$3,$4)", [ws, cur.business_id, 'Done: ' + cur.title, actor]);
    return r;
  });
}

/* ---- drafts ---- */
const DRAFT_CHANNELS = ['email', 'whatsapp', 'instagram', 'facebook', 'linkedin', 'x'];
async function bestAddress(t, bid, channel) {
  const kinds = channel === 'whatsapp' ? ['whatsapp', 'phone'] : [channel];
  const h = await t.one("select value, norm from handle where business_id = $1 and kind = any($2) and validity not in ('bad','bounced','cant_message') order by array_position($2, kind), (validity = 'verified') desc, id limit 1", [bid, kinds]);
  return h ? (channel === 'email' ? h.norm : h.value) : '';
}
export async function createDraft(ws, actor, b, t0 = null) {
  const run = async (t) => {
    const bid = int(b.business_id, 'business_id');
    if (!(await t.one('select 1 from business where workspace_id = $1 and id = $2', [ws, bid]))) throw notFound('Business');
    const channel = pick(b.channel, DRAFT_CHANNELS, 'channel'); if (!channel) throw bad('channel is required.');
    const kind = pick(b.kind || 'first', ['first', 'followup', 'reply'], 'kind');
    const subject = str(b.subject, 300, 'subject') || '', body = str(b.body, 10000, 'body', { required: true });
    if (channel === 'email' && !subject) throw bad('An email draft needs a subject.');
    const to = str(b.to_addr, 300, 'to_addr') || await bestAddress(t, bid, channel);
    const lint = lintCopy(subject + '\n' + body, { channel, replied: await hasReplied(t, bid) });
    return t.one('insert into draft (workspace_id, business_id, channel, kind, subject, body, to_addr, lint, enrollment_id, step_index) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning *', [ws, bid, channel, kind, subject, body, to, JSON.stringify(lint), b.enrollment_id || null, b.step_index ?? null]);
  };
  return t0 ? run(t0) : tx(run);
}
export async function patchDraft(ws, id, b) {
  return tx(async (t) => {
    const d = await t.one('select * from draft where workspace_id = $1 and id = $2 for update', [ws, id]); if (!d) throw notFound('Draft');
    if (d.status !== 'pending') throw new CrmError(409, 'not_pending', 'Only a pending draft can be edited.');
    const subject = b.subject !== undefined ? (str(b.subject, 300, 'subject') || '') : d.subject, body = b.body !== undefined ? str(b.body, 10000, 'body', { required: true }) : d.body;
    const lint = lintCopy(subject + '\n' + body, { channel: d.channel, replied: await hasReplied(t, d.business_id) });
    return t.one('update draft set subject = $3, body = $4, lint = $5 where workspace_id = $1 and id = $2 returning *', [ws, id, subject, body, JSON.stringify(lint)]);
  });
}
export const waLink = (phone, text) => `https://wa.me/${String(phone).replace(/\D/g, '')}?text=${encodeURIComponent(text || '')}`;

export async function decideDraft(ws, actor, id, b) {
  const decision = pick(b.decision, ['approve', 'reject'], 'decision'); if (!decision) throw bad('decision must be approve or reject.');
  const d = await one('select * from draft where workspace_id = $1 and id = $2', [ws, id]); if (!d) throw notFound('Draft');
  if (d.status !== 'pending') throw new CrmError(409, 'not_pending', `This draft is already ${d.status}.`);
  if (decision === 'reject') return one("update draft set status = 'rejected', note = $3, decided_by = $4, decided_at = now() where workspace_id = $1 and id = $2 returning *", [ws, id, str(b.note, 500, 'note') || '', actor]);
  const lint = lintCopy(d.subject + '\n' + d.body, { channel: d.channel, replied: await hasReplied({ one }, d.business_id) });
  if (lint.length) throw new CrmError(422, 'lint_failed', 'Fix the copy before approving: ' + lint.map((p) => p.message).join(' '), { lint });
  await q("update draft set status = 'approved', decided_by = $3, decided_at = now(), lint = '[]' where workspace_id = $1 and id = $2", [ws, id, actor]);
  if (d.channel === 'email') {
    if (!d.to_addr) { await q("update draft set status = 'failed', result = $3 where workspace_id = $1 and id = $2", [ws, id, JSON.stringify({ error: 'no email address' })]); throw new CrmError(422, 'no_address', 'This business has no working email address.'); }
    if (d.kind === 'first') { const u = (await capUsage(ws)).caps.email; if (u && u.left <= 0) { await q("update draft set status = 'pending', decided_at = null where id = $1", [id]); throw new CrmError(429, 'cap_reached', `Daily email cap reached (${u.limit} a day, IST). Approve it tomorrow.`, u); } }
    const prevThread = await one("select external_id from thread where business_id = $1 and channel = 'email' order by last_at desc limit 1", [d.business_id]);
    let sent;
    try { sent = await sendEmail({ to: d.to_addr, subject: d.subject, text: d.body, inReplyTo: d.kind !== 'first' && prevThread ? prevThread.external_id : '' }); }
    catch (e) { await q("update draft set status = 'failed', result = $3 where workspace_id = $1 and id = $2", [ws, id, JSON.stringify({ error: String(e.message).slice(0, 300) })]); throw new CrmError(502, 'send_failed', 'Sending failed: ' + e.message); }
    await tx(async (t) => {
      await t.q("update draft set status = 'sent', sent_at = now(), result = $3 where workspace_id = $1 and id = $2", [ws, id, JSON.stringify(sent)]);
      const threadExt = d.kind !== 'first' && prevThread ? prevThread.external_id : sent.messageId;
      const th = await t.one("insert into thread (workspace_id, business_id, channel, external_id, subject, last_at) values ($1,$2,'email',$3,$4,now()) on conflict (workspace_id, channel, external_id) do update set last_at = now() returning id", [ws, d.business_id, threadExt, d.subject]);
      await t.q("insert into message (workspace_id, thread_id, business_id, direction, from_addr, to_addr, body, external_id) values ($1,$2,$3,'out',$4,$5,$6,$7)", [ws, th.id, d.business_id, fromAddress(), d.to_addr, d.body, sent.messageId]);
    });
    await logActivity(ws, actor, { business_id: d.business_id, type: d.kind === 'first' ? 'email_sent' : 'email_followup', channel: 'email', account: fromAddress(), body: d.subject + '\n\n' + d.body, meta: { draft_id: Number(id), transport: sent.transport, message_id: sent.messageId }, idem_key: 'draft:' + id }, { skipRules: d.kind !== 'first' });
    dispatch(ws, 'draft.sent', { draft_id: Number(id), business_id: Number(d.business_id), channel: 'email' }).catch(() => {});
    return one('select * from draft where id = $1', [id]);
  }
  const out = await one('select * from draft where id = $1', [id]);
  if (d.channel === 'whatsapp') { if (!d.to_addr) throw new CrmError(422, 'no_address', 'This business has no WhatsApp or phone number.'); out.wa_link = waLink(d.to_addr, d.body); }
  return out;
}
// A person (WhatsApp) or a routine (DMs) sent an approved draft; log it with the same rules as any touch.
export async function markDraftSent(ws, actor, id, b) {
  const d = await one('select * from draft where workspace_id = $1 and id = $2', [ws, id]); if (!d) throw notFound('Draft');
  if (d.status !== 'approved') throw new CrmError(409, 'not_approved', 'Only an approved draft can be marked sent.');
  if (d.channel === 'email') throw new CrmError(409, 'email_sends_itself', 'Email drafts are sent by the CRM on approval.');
  const type = d.channel === 'whatsapp' ? 'whatsapp_sent' : (d.kind === 'first' ? 'dm_first' : 'dm_followup');
  const act = await logActivity(ws, actor, { business_id: d.business_id, type, channel: d.channel, account: str(b.account, 120, 'account') || '', body: d.body, meta: { draft_id: Number(id) }, idem_key: 'draft:' + id, at: b.at });
  await q("update draft set status = 'sent', sent_at = now(), result = $3 where workspace_id = $1 and id = $2", [ws, id, JSON.stringify({ activity_id: act.id })]);
  dispatch(ws, 'draft.sent', { draft_id: Number(id), business_id: Number(d.business_id), channel: d.channel }).catch(() => {});
  return { ...(await one('select * from draft where id = $1', [id])), activity: act };
}

/* ---- sequences ---- */
const render = (tpl, v) => String(tpl || '').replace(/\{\{(\w+)\}\}/g, (_, k) => (v[k] ?? '')).trim();
export function cleanSequence(b) {
  const name = str(b.name, 120, 'name', { required: true });
  const channel = pick(b.channel, DRAFT_CHANNELS, 'channel'); if (!channel) throw bad('channel is required.');
  if (!Array.isArray(b.steps) || !b.steps.length || b.steps.length > 10) throw bad('steps must be a list of 1 to 10 steps.');
  let last = -1;
  const steps = b.steps.map((s, i) => {
    const day = int(s.day, `steps[${i}].day`, { min: 0, max: 90 }); if (day <= last) throw bad('Step days must go up, e.g. 0, 3, 7.'); last = day;
    const out = { day, kind: i === 0 ? 'first' : 'followup', body: str(s.body, 5000, `steps[${i}].body`, { required: true }) };
    if (channel === 'email') out.subject = str(s.subject, 300, `steps[${i}].subject`, { required: true });
    return out;
  });
  return { name, channel, steps, close_after_days: b.close_after_days == null ? 3 : int(b.close_after_days, 'close_after_days', { min: 0, max: 60 }) };
}
export async function enroll(ws, b, now = new Date()) {
  const sid = int(b.sequence_id, 'sequence_id'), bid = int(b.business_id, 'business_id');
  const s = await one('select * from sequence where workspace_id = $1 and id = $2', [ws, sid]); if (!s) throw notFound('Sequence');
  if (!(await one('select 1 from business where workspace_id = $1 and id = $2', [ws, bid]))) throw notFound('Business');
  if (await hasReplied({ one }, bid)) throw new CrmError(409, 'already_replied', 'This business already replied; answer them instead of starting a sequence.');
  const start = b.start_at ? new Date(dateIso(b.start_at, 'start_at')) : now;
  const r = await one('insert into enrollment (workspace_id, sequence_id, business_id, started_at, next_due_at) values ($1,$2,$3,$4,$4) on conflict (sequence_id, business_id) do nothing returning *', [ws, sid, bid, start]);
  if (!r) throw new CrmError(409, 'already_enrolled', 'This business is already in that sequence.');
  return r;
}
// Run due steps. A reply since the start stops the enrollment; past the last step + close_after_days, it closes.
export async function runSequences(ws, actor, now = new Date()) {
  const due = await q("select e.*, s.steps, s.channel, s.close_after_days, s.active from enrollment e join sequence s on s.id = e.sequence_id where e.workspace_id = $1 and e.status = 'active' and e.next_due_at <= $2 order by e.next_due_at limit 500", [ws, now]);
  const out = { drafted: 0, stopped: 0, closed: 0, skipped: 0 };
  for (const e of due) {
    if (!e.active) { out.skipped++; continue; }
    await tx(async (t) => {
      const cur = await t.one("select * from enrollment where id = $1 and status = 'active' for update skip locked", [e.id]); if (!cur) return;
      if (await t.one("select 1 from activity where business_id = $1 and type = any($2) and at >= $3", [e.business_id, [...REPLY], e.started_at])) {
        await t.q("update enrollment set status = 'stopped', stopped_reason = 'replied', next_due_at = null where id = $1", [e.id]); out.stopped++; return;
      }
      const steps = e.steps, i = cur.step_index, start = new Date(e.started_at).getTime();
      if (i < steps.length) {
        const st = steps[i], b = await t.one('select * from business where id = $1', [e.business_id]);
        const v = { name: b.name, city: b.city, pain: b.pain_signal, opener: b.opener, dm_opener: (b.fields && b.fields.dm_text) || b.opener, subject: (b.fields && b.fields.email_subject) || `A quick question for ${b.name}` };
        const body = render(st.body, v);
        if (!body) { out.skipped++; await t.q('update enrollment set step_index = step_index + 1, next_due_at = $2 where id = $1', [e.id, new Date(start + ((steps[i + 1] ? steps[i + 1].day : st.day + e.close_after_days) * 864e5))]); return; }
        await createDraft(ws, actor, { business_id: e.business_id, channel: e.channel, kind: st.kind, subject: render(st.subject, v) || undefined, body, enrollment_id: e.id, step_index: i }, t);
        const next = steps[i + 1] ? steps[i + 1].day : st.day + e.close_after_days;
        await t.q('update enrollment set step_index = $2, next_due_at = $3 where id = $1', [e.id, i + 1, new Date(start + next * 864e5)]);
        out.drafted++;
      } else {
        await t.q("update enrollment set status = 'completed', next_due_at = null where id = $1", [e.id]);
        await advanceStage(t, ws, e.business_id, 'Closed no reply', actor, { now });
        await t.q("insert into activity (workspace_id, business_id, type, body, created_by, at) values ($1,$2,'sequence_closed','Sequence finished with no reply.',$3,$4)", [ws, e.business_id, actor, now]);
        out.closed++;
      }
    });
  }
  return out;
}

/* ---- work queues for routines ---- */
const CLINIC_FIRST = "case when b.category ilike 'clinic%' then 0 else 1 end, case b.priority when 'High' then 0 when 'Medium' then 1 else 2 end, b.id";
export async function workQueue(ws, query, now = new Date()) {
  const type = pick(query.get('type'), ['warm', 'dm', 'email', 'connect'], 'type'); if (!type) throw bad('type must be warm, dm, connect or email.');
  const lim = Math.min(Number(query.get('limit')) || 50, 200);
  const city = query.get('city') ? '%' + String(query.get('city')).slice(0, 80) + '%' : null;
  const notDone = "not exists (select 1 from opportunity o join stage s on s.id = o.stage_id where o.business_id = b.id and s.kind <> 'open') and not exists (select 1 from activity r where r.business_id = b.id and r.type in ('dm_reply','email_reply','whatsapp_reply'))";
  const base = (extra, params) => q(`select b.id, b.name, b.category, b.city, b.priority, h.kind channel, h.value handle, b.opener, b.fields->>'dm_text' dm_text
    from business b join handle h on h.business_id = b.id where b.workspace_id = $1 and ${notDone} and ($2::text is null or b.city ilike $2 or b.area ilike $2) and ${extra} order by ${CLINIC_FIRST} limit ${lim}`, [ws, city, ...params]);
  if (type === 'email') return { type, items: await base("h.kind = 'email' and h.validity not in ('bad','bounced') and not exists (select 1 from activity a where a.business_id = b.id and a.type = 'email_sent')", []) };
  const channel = pick(query.get('channel'), ['instagram', 'facebook', 'linkedin', 'x'], 'channel'); if (!channel) throw bad('channel is required for warm, dm and connect.');
  const ch = "h.kind = $3 and h.validity <> 'cant_message'";
  if (type === 'warm') return { type, channel, items: await base(`${ch} and not exists (select 1 from activity a where a.business_id = b.id and a.type = 'warm' and a.channel = $3)`, [channel]) };
  if (type === 'connect') return { type, channel, items: await base(`${ch} and not exists (select 1 from activity a where a.business_id = b.id and a.type = 'connect')`, [channel]) };
  const u = (await capUsage(ws, now)).caps[channel];
  const items = await base(`${ch} and not exists (select 1 from activity a where a.business_id = b.id and a.type = 'dm_first' and a.channel = $3)
    and (exists (select 1 from activity a where a.business_id = b.id and a.type = 'warm' and a.at <= $4::timestamptz - interval '1 day')
      or exists (select 1 from business_tag bt join tag g on g.id = bt.tag_id where bt.business_id = b.id and g.name_lc = 'warmup-exempt'))`, [channel, now]);
  return { type, channel, cap: u, items: items.slice(0, u ? u.left : items.length) };
}

/* ---- Gmail sync (connector-shaped messages) ---- */
export async function emailSync(ws, actor, b) {
  let msgs = b.messages;
  if (b.provider === 'fixture') msgs = await fixtureMessages();
  if (!Array.isArray(msgs)) throw bad('Send messages: a list of { id, threadId, from, to, subject, date, inReplyTo, body }.');
  if (msgs.length > 500) throw bad('At most 500 messages per sync.');
  const out = { replies: 0, auto: 0, bounces: 0, unmatched: 0, duplicates: 0, skipped_own: 0, matched: [] };
  const own = fromAddress().toLowerCase();
  for (const [i, m] of msgs.entries()) {
    if (!m || typeof m !== 'object') throw bad(`messages[${i}] must be an object.`);
    const id = str(m.id, 300, `messages[${i}].id`, { required: true });
    if (await one('select 1 from message where workspace_id = $1 and external_id = $2', [ws, 'gmail:' + id])) { out.duplicates++; continue; }
    const c = classify(m);
    if (c.from === own) { out.skipped_own++; continue; }
    const at = m.date && Number.isFinite(Date.parse(m.date)) ? new Date(m.date) : new Date();
    let bid = null, threadExt = null;
    const refs = [m.inReplyTo, ...(String(m.references || '').split(/\s+/))].filter(Boolean);
    for (const r of refs) { const th = await one("select business_id, external_id from thread where workspace_id = $1 and channel = 'email' and external_id = $2", [ws, r]); if (th) { bid = th.business_id; threadExt = th.external_id; break; } }
    if (c.kind === 'bounce') {
      for (const addr of c.failed) { const h = await one("select business_id from handle where workspace_id = $1 and kind = 'email' and norm = $2", [ws, addr]); if (h) { bid = bid || h.business_id; c.address = addr; break; } }
    }
    if (!bid && c.from) { const h = await one("select business_id from handle where workspace_id = $1 and kind = 'email' and norm = $2", [ws, c.from]); if (h) bid = h.business_id; }
    if (!bid) { out.unmatched++; continue; }
    bid = Number(bid);
    await tx(async (t) => {
      const ext = threadExt || (m.threadId ? 'gmail-thread:' + m.threadId : 'gmail:' + id);
      const th = await t.one("insert into thread (workspace_id, business_id, channel, external_id, subject, unread, last_at) values ($1,$2,'email',$3,$4,$5,$6) on conflict (workspace_id, channel, external_id) do update set unread = excluded.unread or thread.unread, last_at = greatest(thread.last_at, excluded.last_at) returning id", [ws, bid, ext, String(m.subject || '').slice(0, 300), c.kind === 'reply', at]);
      await t.q("insert into message (workspace_id, thread_id, business_id, direction, from_addr, to_addr, body, external_id, kind, at) values ($1,$2,$3,'in',$4,$5,$6,$7,$8,$9)", [ws, th.id, bid, c.from, addrOf(m.to), String(m.body || '').slice(0, 20000), 'gmail:' + id, c.kind, at]);
    });
    const type = c.kind === 'bounce' ? 'email_bounce' : c.kind === 'auto' ? 'email_auto' : 'email_reply';
    await logActivity(ws, actor, { business_id: bid, type, channel: 'email', body: (String(m.subject || '') + '\n' + String(m.body || '')).slice(0, 5000), meta: c.address ? { address: c.address, gmail_id: id } : { gmail_id: id }, idem_key: 'gmail:' + id, at: at.toISOString() }, { skipRules: true });
    out[c.kind === 'bounce' ? 'bounces' : c.kind === 'auto' ? 'auto' : 'replies']++; out.matched.push({ id, business_id: bid, kind: c.kind });
  }
  return out;
}
export { transportName, normHandle };
