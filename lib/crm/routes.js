// Every CRM endpoint, with the access it needs. Paths are relative to /api/crm/v1.
import crypto from 'node:crypto';
import { route, hashKey } from './index.js';
import { q, one, tx } from './db.js';
import { CrmError, bad, notFound, str, int, pick, istDay } from './util.js';
import * as R from './records.js';
import * as O from './outreach.js';
import * as I from './inbox.js';
import * as D from './dashboard.js';
import * as B from './booking.js';
import { EVENTS, assertPublicUrl, deliver, settleWebhooks } from './webhooks.js';
import { lintCopy } from './lint.js';
import { DEFAULT_CAPS } from './seed.js';

const id = (p, k = 'id') => int(p[k], k);
const page = (query) => ({ limit: query.get('limit') ? int(query.get('limit'), 'limit', { min: 1, max: 500 }) : 50, offset: query.get('offset') ? int(query.get('offset'), 'offset', { min: 0, max: 1e6 }) : 0 });
const filterOf = (query) => Object.fromEntries(R.FILTER_KEYS.filter((k) => query.get(k) != null && query.get(k) !== '').map((k) => [k, query.get(k)]));

/* ---- me, workspace, members, keys, settings, audit ---- */
route('GET', '/me', 'read', async (c) => ({ workspace: await one('select id, name, owner_email, created_at from workspace where id = $1', [c.ws]), actor: c.actor, scope: c.scope, via_key: c.viaKey }));
route('GET', '/settings', 'read', async (c) => { const w = await one('select name, settings from workspace where id = $1', [c.ws]); return { name: w.name, caps: { ...DEFAULT_CAPS, ...(w.settings.caps || {}) } }; });
route('PUT', '/settings', 'admin', async (c) => {
  const b = c.body; const name = str(b.name, 120, 'name');
  if (b.caps !== undefined) { if (!b.caps || typeof b.caps !== 'object') throw bad('caps must be an object.'); for (const [k, v] of Object.entries(b.caps)) { if (!(k in DEFAULT_CAPS)) throw bad(`Unknown cap "${k}".`); int(v, 'caps.' + k, { min: 0, max: 500 }); } }
  await q("update workspace set name = coalesce($2, name), settings = case when $3::jsonb is null then settings else jsonb_set(settings, '{caps}', coalesce(settings->'caps', '{}'::jsonb) || $3::jsonb) end where id = $1", [c.ws, name || null, b.caps ? JSON.stringify(b.caps) : null]);
  return { ok: true };
}, { session: true });
route('GET', '/members', 'admin', async (c) => q('select email, role, created_at from member where workspace_id = $1 order by role desc, email', [c.ws]), { session: true });
route('POST', '/members', 'admin', async (c) => {
  const email = (str(c.body.email, 200, 'email', { required: true })).toLowerCase(); if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw bad('email is not valid.');
  if (await one('select 1 from member where email = $1', [email])) throw new CrmError(409, 'already_member', 'That person already belongs to a CRM workspace.');
  return one("insert into member (workspace_id, email, role) values ($1,$2,'member') returning email, role", [c.ws, email]);
}, { session: true });
route('DELETE', '/members/:email', 'admin', async (c) => { const r = await one("delete from member where workspace_id = $1 and email = $2 and role <> 'owner' returning email", [c.ws, String(c.params.email).toLowerCase()]); if (!r) throw notFound('Member'); return { ok: true }; }, { session: true });
route('GET', '/keys', 'admin', async (c) => q('select id, name, prefix, scope, created_by, created_at, last_used_at, revoked_at from api_key where workspace_id = $1 order by id', [c.ws]), { session: true });
route('POST', '/keys', 'admin', async (c) => {
  const name = str(c.body.name, 80, 'name', { required: true }), scope = pick(c.body.scope || 'write', ['read', 'write', 'admin'], 'scope');
  const prefix = crypto.randomBytes(4).toString('hex'), secret = `crmk_${prefix}_${crypto.randomBytes(24).toString('base64url')}`;
  const r = await one('insert into api_key (workspace_id, name, prefix, hash, scope, created_by) values ($1,$2,$3,$4,$5,$6) returning id, name, prefix, scope, created_at', [c.ws, name, prefix, hashKey(secret), scope, c.actor]);
  return { ...r, key: secret, note: 'Copy this key now. It is not shown again.' };
}, { session: true, audit: true });
route('DELETE', '/keys/:id', 'admin', async (c) => { const r = await one('update api_key set revoked_at = now() where workspace_id = $1 and id = $2 and revoked_at is null returning id', [c.ws, id(c.params)]); if (!r) throw notFound('Key'); return { ok: true }; }, { session: true });
route('GET', '/audit', 'admin', async (c) => q('select actor, action, entity, detail, at from audit_log where workspace_id = $1 order by id desc limit $2', [c.ws, page(c.query).limit]));

/* ---- businesses ---- */
route('GET', '/businesses', 'read', async (c) => { const p = page(c.query); return R.listBusinesses(c.ws, filterOf(c.query), { ...p, sort: c.query.get('sort') || 'recent' }); });
route('POST', '/businesses', 'write', async (c) => R.createBusiness(c.ws, c.actor, c.body, { upsert: c.body.upsert === true, stage: c.body.stage ? str(c.body.stage, 60, 'stage') : null }));
route('GET', '/businesses/:id', 'read', async (c) => R.getBusiness(c.ws, id(c.params)));
route('PATCH', '/businesses/:id', 'write', async (c) => R.patchBusiness(c.ws, id(c.params), c.body));
route('DELETE', '/businesses/:id', 'admin', async (c) => { const r = await one('delete from business where workspace_id = $1 and id = $2 returning id', [c.ws, id(c.params)]); if (!r) throw notFound('Business'); return { ok: true }; });
route('POST', '/businesses/:id/merge', 'write', async (c) => R.mergeBusinesses(c.ws, id(c.params), int(c.body.from_id, 'from_id'), c.actor));
route('POST', '/businesses/:id/tags', 'write', async (c) => { const bid = id(c.params); await R.getBusiness(c.ws, bid); await tx((t) => R.setTags(t, c.ws, bid, R.cleanTags(c.body.add, 'add'), R.cleanTags(c.body.remove, 'remove'))); return R.getBusiness(c.ws, bid); });
route('POST', '/businesses/:id/handles', 'write', async (c) => { const bid = id(c.params); await R.getBusiness(c.ws, bid); const hs = R.cleanHandles([c.body]); const skipped = await tx((t) => R.addHandles(t, c.ws, bid, hs)); if (skipped.length) throw new CrmError(409, 'handle_taken', 'That handle already belongs to another business.', { business_id: skipped[0].owner }); return R.getBusiness(c.ws, bid); });
route('PATCH', '/handles/:id', 'write', async (c) => { const v = pick(c.body.validity, ['unknown', 'verified', 'guessed', 'bounced', 'bad', 'cant_message'], 'validity'); const r = await one('update handle set validity = coalesce($3, validity), note = coalesce($4, note) where workspace_id = $1 and id = $2 returning *', [c.ws, id(c.params), v || null, str(c.body.note, 500, 'note') ?? null]); if (!r) throw notFound('Handle'); return r; });
route('DELETE', '/handles/:id', 'write', async (c) => { const r = await one('delete from handle where workspace_id = $1 and id = $2 returning id', [c.ws, id(c.params)]); if (!r) throw notFound('Handle'); return { ok: true }; });
route('POST', '/businesses/:id/contacts', 'write', async (c) => { const bid = id(c.params); await R.getBusiness(c.ws, bid); return tx((t) => R.addContact(t, c.ws, bid, c.body)); });
route('DELETE', '/contacts/:id', 'write', async (c) => { const r = await one('delete from contact where workspace_id = $1 and id = $2 returning id', [c.ws, id(c.params)]); if (!r) throw notFound('Contact'); return { ok: true }; });
route('GET', '/businesses/:id/timeline', 'read', async (c) => O.timeline(c.ws, id(c.params)));
route('GET', '/businesses/:id/whatsapp-link', 'read', async (c) => {
  const b = await R.getBusiness(c.ws, id(c.params)), h = b.handles.find((x) => x.kind === 'whatsapp' && x.validity !== 'bad') || b.handles.find((x) => x.kind === 'phone' && x.validity !== 'bad');
  if (!h) throw new CrmError(422, 'no_number', 'This business has no WhatsApp or phone number.');
  const text = str(c.query.get('text'), 4000, 'text') || (b.fields && b.fields.whatsapp_msg) || b.opener || '';
  const lint = lintCopy(text, { channel: 'whatsapp', replied: await O.hasReplied({ one }, b.id) });
  return { link: O.waLink(h.norm, text), number: h.norm, text, lint };
});
route('GET', '/export.csv', 'read', async (c) => ({ __bytes: Buffer.from(await R.exportCsv(c.ws)), __type: 'text/csv; charset=utf-8', __name: `aidentify-crm-${istDay()}.csv` }));
route('GET', '/tags', 'read', async (c) => q('select g.name, count(bt.business_id)::int n from tag g left join business_tag bt on bt.tag_id = g.id where g.workspace_id = $1 group by g.id order by g.name', [c.ws]));

/* ---- custom fields ---- */
route('GET', '/fields', 'read', async (c) => q('select id, key, label, type, options from field_def where workspace_id = $1 order by id', [c.ws]));
route('POST', '/fields', 'admin', async (c) => {
  const key = str(c.body.key, 40, 'key', { required: true }); if (!/^[a-z][a-z0-9_]{0,39}$/.test(key)) throw bad('key: lower-case letters, digits and _ (start with a letter).');
  const type = pick(c.body.type || 'text', ['text', 'number', 'date', 'select', 'url'], 'type');
  const options = type === 'select' ? (Array.isArray(c.body.options) && c.body.options.length && c.body.options.length <= 50 ? c.body.options.map((x) => String(x).slice(0, 80)) : (() => { throw bad('A select field needs 1 to 50 options.'); })()) : [];
  const r = await one('insert into field_def (workspace_id, key, label, type, options) values ($1,$2,$3,$4,$5) on conflict (workspace_id, key) do nothing returning *', [c.ws, key, str(c.body.label, 80, 'label') || key, type, JSON.stringify(options)]);
  if (!r) throw new CrmError(409, 'exists', 'A field with that key already exists.'); return r;
});
route('DELETE', '/fields/:id', 'admin', async (c) => { const r = await one('delete from field_def where workspace_id = $1 and id = $2 returning key', [c.ws, id(c.params)]); if (!r) throw notFound('Field'); await q('update business set fields = fields - $2 where workspace_id = $1', [c.ws, r.key]); return { ok: true }; });

/* ---- pipelines, opportunities, board ---- */
route('GET', '/pipelines', 'read', async (c) => q(`select p.id, p.name, p.is_default, json_agg(json_build_object('id', s.id, 'name', s.name, 'position', s.position, 'kind', s.kind) order by s.position) stages from pipeline p join stage s on s.pipeline_id = p.id where p.workspace_id = $1 group by p.id order by p.is_default desc, p.id`, [c.ws]));
route('PUT', '/pipelines/:id/stages', 'admin', async (c) => {
  const pid = id(c.params), st = c.body.stages;
  if (!Array.isArray(st) || st.length < 2 || st.length > 20) throw bad('stages: a list of 2 to 20 stages.');
  return tx(async (t) => {
    if (!(await t.one('select 1 from pipeline where workspace_id = $1 and id = $2', [c.ws, pid]))) throw notFound('Pipeline');
    const names = st.map((s, i) => ({ id: s.id ? int(s.id, `stages[${i}].id`) : null, name: str(s.name, 60, `stages[${i}].name`, { required: true }), kind: pick(s.kind || 'open', ['open', 'won', 'lost'], 'kind') }));
    if (new Set(names.map((n) => n.name.toLowerCase())).size !== names.length) throw bad('Stage names must be different.');
    const keep = names.filter((n) => n.id).map((n) => n.id);
    const gone = await t.q('select id from stage where pipeline_id = $1 and not (id = any($2))', [pid, keep]);
    if (gone.length && await t.one('select 1 from opportunity where stage_id = any($1) limit 1', [gone.map((g) => g.id)])) throw new CrmError(409, 'stage_in_use', 'Move the businesses out of a stage before removing it.');
    await t.q('delete from stage where pipeline_id = $1 and not (id = any($2))', [pid, keep]);
    await t.q('update stage set name = name || \'~\' || id where pipeline_id = $1', [pid]);
    let i = 0; for (const n of names) { if (n.id) { const r = await t.one('update stage set name = $3, kind = $4, position = $5 where pipeline_id = $1 and id = $2 returning id', [pid, n.id, n.name, n.kind, i]); if (!r) throw bad(`Stage ${n.id} is not in this pipeline.`); } else await t.q('insert into stage (workspace_id, pipeline_id, name, position, kind) values ($1,$2,$3,$4,$5)', [c.ws, pid, n.name, i, n.kind]); i++; }
    return t.q('select id, name, position, kind from stage where pipeline_id = $1 order by position', [pid]);
  });
});
route('GET', '/board', 'read', async (c) => {
  const pid = c.query.get('pipeline') ? int(c.query.get('pipeline'), 'pipeline') : (await one('select id from pipeline where workspace_id = $1 order by is_default desc, id limit 1', [c.ws])).id;
  const f = filterOf(c.query); const { where, params } = R.buildFilter(c.ws, f);
  const stages = await q('select id, name, kind, position from stage where workspace_id = $1 and pipeline_id = $2 order by position', [c.ws, pid]);
  params.push(pid);
  const cards = await q(`select o.id opportunity_id, o.stage_id, o.stage_changed_at, b.id, b.name, b.category, b.city, b.priority,
      (select max(a.at) from activity a where a.business_id = b.id and a.direction = 'out') last_touch
    from opportunity o join business b on b.id = o.business_id join stage s on s.id = o.stage_id where ${where} and o.pipeline_id = $${params.length} order by o.stage_changed_at desc limit 2000`, params);
  return { pipeline_id: Number(pid), stages: stages.map((s) => ({ ...s, cards: cards.filter((x) => String(x.stage_id) === String(s.id)) })) };
});
route('PATCH', '/opportunities/:id', 'write', async (c) => {
  const oid = id(c.params);
  return tx(async (t) => {
    const o = await t.one('select o.*, s.name from opportunity o join stage s on s.id = o.stage_id where o.workspace_id = $1 and o.id = $2 for update of o', [c.ws, oid]); if (!o) throw notFound('Opportunity');
    if (c.body.value !== undefined) { const v = c.body.value === null ? null : Number(c.body.value); if (v !== null && (!Number.isFinite(v) || v < 0)) throw bad('value must be a positive number.'); await t.q('update opportunity set value = $2 where id = $1', [oid, v]); }
    if (c.body.stage_id !== undefined) {
      const s = await t.one('select * from stage where pipeline_id = $1 and id = $2', [o.pipeline_id, int(c.body.stage_id, 'stage_id')]); if (!s) throw bad('That stage is not in this pipeline.');
      if (String(s.id) !== String(o.stage_id)) await O.advanceStage(t, c.ws, o.business_id, s.name, c.actor, { force: true });
    }
    return t.one('select o.id, o.business_id, o.stage_id, s.name stage, o.value, o.stage_changed_at from opportunity o join stage s on s.id = o.stage_id where o.id = $1', [oid]);
  });
});

/* ---- smart lists ---- */
const cleanFilters = (f) => { if (!f || typeof f !== 'object' || Array.isArray(f)) throw bad('filters must be an object.'); const out = {}; for (const [k, v] of Object.entries(f)) { if (!R.FILTER_KEYS.includes(k)) throw bad(`Unknown filter "${k}". Use: ${R.FILTER_KEYS.join(', ')}.`); out[k] = v; } R.buildFilter(0, out); return out; };
route('GET', '/smart-lists', 'read', async (c) => {
  const lists = await q('select id, name, filters from smart_list where workspace_id = $1 order by id', [c.ws]);
  for (const l of lists) { const { where, params } = R.buildFilter(c.ws, l.filters); l.count = (await one(`select count(*)::int n from business b left join opportunity o on o.business_id = b.id left join stage s on s.id = o.stage_id where ${where}`, params)).n; }
  return lists;
});
route('POST', '/smart-lists', 'write', async (c) => { const r = await one('insert into smart_list (workspace_id, name, filters) values ($1,$2,$3) on conflict (workspace_id, name) do update set filters = excluded.filters returning *', [c.ws, str(c.body.name, 120, 'name', { required: true }), JSON.stringify(cleanFilters(c.body.filters))]); return r; });
route('GET', '/smart-lists/:id/items', 'read', async (c) => { const l = await one('select * from smart_list where workspace_id = $1 and id = $2', [c.ws, id(c.params)]); if (!l) throw notFound('Smart list'); return { list: l, ...(await R.listBusinesses(c.ws, l.filters, { ...page(c.query), sort: c.query.get('sort') || 'priority' })) }; });
route('DELETE', '/smart-lists/:id', 'write', async (c) => { const r = await one('delete from smart_list where workspace_id = $1 and id = $2 returning id', [c.ws, id(c.params)]); if (!r) throw notFound('Smart list'); return { ok: true }; });

/* ---- activities, tasks, caps, queue ---- */
route('POST', '/activities', 'write', async (c) => O.logActivity(c.ws, c.actor, c.body, { now: O.clock(c.body.now) }));
route('GET', '/activities', 'read', async (c) => q("select a.id, a.business_id, b.name business, a.type, a.channel, a.account, a.direction, left(a.body, 300) body, a.at from activity a left join business b on b.id = a.business_id where a.workspace_id = $1 and ($2::text is null or a.type = $2) and ($3::text is null or a.channel = $3) order by a.at desc, a.id desc limit $4 offset $5", [c.ws, c.query.get('type') || null, c.query.get('channel') || null, page(c.query).limit, page(c.query).offset]));
route('GET', '/caps', 'read', async (c) => O.capUsage(c.ws));
route('GET', '/queue', 'read', async (c) => O.workQueue(c.ws, c.query, O.clock(c.query.get('now'))));
route('GET', '/tasks', 'read', async (c) => O.listTasks(c.ws, c.query.get('view') || 'open'));
route('POST', '/tasks', 'write', async (c) => O.createTask(c.ws, c.actor, c.body));
route('PATCH', '/tasks/:id', 'write', async (c) => O.patchTask(c.ws, c.actor, id(c.params), c.body));
route('DELETE', '/tasks/:id', 'write', async (c) => { const r = await one('delete from task where workspace_id = $1 and id = $2 returning id', [c.ws, id(c.params)]); if (!r) throw notFound('Task'); return { ok: true }; });

/* ---- drafts, lint, sequences, email ---- */
route('POST', '/lint', 'read', async (c) => ({ problems: lintCopy(str(c.body.text, 20000, 'text') || '', { channel: c.body.channel || 'email', replied: !!c.body.replied }) }));
route('GET', '/drafts', 'read', async (c) => q("select d.*, b.name business from draft d join business b on b.id = d.business_id where d.workspace_id = $1 and ($2::text is null or d.status = $2) and ($3::text is null or d.channel = $3) order by d.id desc limit $4", [c.ws, c.query.get('status') || null, c.query.get('channel') || null, page(c.query).limit]));
route('POST', '/drafts', 'write', async (c) => O.createDraft(c.ws, c.actor, c.body));
route('PATCH', '/drafts/:id', 'write', async (c) => O.patchDraft(c.ws, id(c.params), c.body));
route('POST', '/drafts/:id/decision', 'write', async (c) => O.decideDraft(c.ws, c.actor, id(c.params), c.body));
route('POST', '/drafts/:id/mark-sent', 'write', async (c) => O.markDraftSent(c.ws, c.actor, id(c.params), c.body));
route('GET', '/sequences', 'read', async (c) => q("select s.*, (select json_object_agg(status, n) from (select status, count(*)::int n from enrollment e where e.sequence_id = s.id group by status) x) enrollments from sequence s where s.workspace_id = $1 order by s.id", [c.ws]));
route('POST', '/sequences', 'admin', async (c) => { const s = O.cleanSequence(c.body); return one('insert into sequence (workspace_id, name, channel, steps, close_after_days) values ($1,$2,$3,$4,$5) returning *', [c.ws, s.name, s.channel, JSON.stringify(s.steps), s.close_after_days]); });
route('PATCH', '/sequences/:id', 'admin', async (c) => { const r = await one('update sequence set active = coalesce($3, active) where workspace_id = $1 and id = $2 returning *', [c.ws, id(c.params), typeof c.body.active === 'boolean' ? c.body.active : null]); if (!r) throw notFound('Sequence'); return r; });
route('GET', '/enrollments', 'read', async (c) => q("select e.*, b.name business, s.name sequence from enrollment e join business b on b.id = e.business_id join sequence s on s.id = e.sequence_id where e.workspace_id = $1 and ($2::text is null or e.status = $2) order by e.id desc limit $3", [c.ws, c.query.get('status') || null, page(c.query).limit]));
route('POST', '/enrollments', 'write', async (c) => O.enroll(c.ws, c.body, O.clock(c.body.now)));
route('POST', '/sequences/run', 'write', async (c) => O.runSequences(c.ws, c.actor, O.clock(c.body.now)));
route('POST', '/email/sync', 'write', async (c) => O.emailSync(c.ws, c.actor, c.body));
route('GET', '/email/status', 'read', async () => ({ transport: O.transportName(), from: (await import('./email.js')).fromAddress() }));

/* ---- inbox, triggers ---- */
route('GET', '/inbox', 'read', async (c) => I.listInbox(c.ws, c.query));
route('GET', '/threads/:id', 'read', async (c) => I.getThread(c.ws, id(c.params)));
route('POST', '/threads/:id/read', 'write', async (c) => I.markRead(c.ws, id(c.params), c.body.read !== false));
route('POST', '/threads/:id/reply-draft', 'write', async (c) => I.replyDraft(c.ws, c.actor, id(c.params), c.body));
route('POST', '/messages', 'write', async (c) => I.logInbound(c.ws, c.actor, c.body));
route('POST', '/trigger-events', 'write', async (c) => I.triggerEvent(c.ws, c.actor, c.body));
route('GET', '/trigger-events', 'read', async (c) => I.listTriggers(c.ws));

/* ---- dashboard, brief ---- */
route('GET', '/dashboard', 'read', async (c) => D.dashboard(c.ws, c.query, O.clock(c.query.get('now'))));
route('GET', '/brief', 'read', async (c) => D.brief(c.ws, O.clock(c.query.get('now'))));

/* ---- calendars, bookings, forms, webhooks ---- */
route('GET', '/calendars', 'read', async (c) => q('select * from calendar where workspace_id = $1 order by id', [c.ws]));
route('POST', '/calendars', 'admin', async (c) => { const f = B.cleanCalendar(c.body); const keys = Object.keys(f); try { return await one(`insert into calendar (workspace_id, ${keys.join(',')}) values ($1, ${keys.map((_, i) => '$' + (i + 2)).join(',')}) returning *`, [c.ws, ...keys.map((k) => f[k])]); } catch (e) { if (e.code === '23505') throw new CrmError(409, 'slug_taken', 'That link name is taken.'); throw e; } });
route('PATCH', '/calendars/:id', 'admin', async (c) => { const f = B.cleanCalendar(c.body, true); const keys = Object.keys(f); if (!keys.length) throw bad('Nothing to change.'); const r = await one(`update calendar set ${keys.map((k, i) => `${k} = $${i + 3}`).join(',')} where workspace_id = $1 and id = $2 returning *`, [c.ws, id(c.params), ...keys.map((k) => f[k])]); if (!r) throw notFound('Calendar'); return r; });
route('GET', '/bookings', 'read', async (c) => q('select k.*, c.name calendar from booking k join calendar c on c.id = k.calendar_id where k.workspace_id = $1 order by k.start_at desc limit 200', [c.ws]));
route('POST', '/bookings/:id/cancel', 'write', async (c) => { const r = await one("update booking set status = 'cancelled' where workspace_id = $1 and id = $2 and status = 'booked' returning id", [c.ws, id(c.params)]); if (!r) throw notFound('Booking'); return { ok: true }; });
route('GET', '/forms', 'read', async (c) => q('select f.*, (select count(*)::int from form_submission s where s.form_id = f.id) submissions from form f where f.workspace_id = $1 order by f.id', [c.ws]));
route('POST', '/forms', 'admin', async (c) => { const f = B.cleanForm(c.body); try { return await one('insert into form (workspace_id, slug, name, fields, tag) values ($1,$2,$3,$4,$5) returning *', [c.ws, f.slug, f.name, JSON.stringify(f.fields), f.tag || '']); } catch (e) { if (e.code === '23505') throw new CrmError(409, 'slug_taken', 'That link name is taken.'); throw e; } });
route('GET', '/forms/:id/submissions', 'read', async (c) => q('select s.*, b.name business from form_submission s left join business b on b.id = s.business_id where s.workspace_id = $1 and s.form_id = $2 order by s.at desc limit 200', [c.ws, id(c.params)]));
route('GET', '/webhooks', 'admin', async (c) => q('select id, url, events, active, created_at from webhook where workspace_id = $1 order by id', [c.ws]));
route('POST', '/webhooks', 'admin', async (c) => {
  const url = (await assertPublicUrl(str(c.body.url, 500, 'url', { required: true }))).toString();
  const events = Array.isArray(c.body.events) && c.body.events.length ? c.body.events.map((e) => { if (e !== '*' && !EVENTS.includes(e)) throw bad(`Unknown event "${e}". Use: ${EVENTS.join(', ')} or *.`); return e; }) : ['*'];
  const secret = 'whsec_' + crypto.randomBytes(24).toString('base64url');
  const r = await one('insert into webhook (workspace_id, url, events, secret) values ($1,$2,$3,$4) returning id, url, events, active', [c.ws, url, events, secret]);
  return { ...r, secret, note: 'Copy the signing secret now. It is not shown again.' };
}, { session: true });
route('DELETE', '/webhooks/:id', 'admin', async (c) => { const r = await one('delete from webhook where workspace_id = $1 and id = $2 returning id', [c.ws, id(c.params)]); if (!r) throw notFound('Webhook'); return { ok: true }; }, { session: true });
route('POST', '/webhooks/:id/test', 'admin', async (c) => { const h = await one('select * from webhook where workspace_id = $1 and id = $2', [c.ws, id(c.params)]); if (!h) throw notFound('Webhook'); return deliver(h, 'test', { hello: 'from AIdentify CRM' }); });
route('GET', '/webhooks/:id/deliveries', 'admin', async (c) => { await settleWebhooks(); return q('select id, event, status_code, ok, error, payload, at from webhook_delivery where workspace_id = $1 and webhook_id = $2 order by id desc limit 100', [c.ws, id(c.params)]); });

/* ---- public ---- */
route('GET', '/public/book/:slug', 'public', async (c) => B.publicCalendar(c.params.slug, c.query), { public: true });
route('POST', '/public/book/:slug', 'public', async (c) => B.book(c.params.slug, c.body), { public: true });
route('GET', '/public/forms/:slug', 'public', async (c) => B.publicForm(c.params.slug), { public: true });
route('POST', '/public/forms/:slug', 'public', async (c) => B.submitForm(c.params.slug, c.body), { public: true });
