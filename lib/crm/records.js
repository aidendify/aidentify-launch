// Businesses, contacts, channel handles, tags, custom fields, dedupe, merge, CSV export.
import { q, one, tx } from './db.js';
import { CrmError, bad, notFound, str, int, pick, dateIso, HANDLE_KINDS, VALIDITY, normHandle, cleanPhoneText, domainOf, csvCell } from './util.js';
import { dispatch } from './webhooks.js';

export const PRIORITIES = ['High', 'Medium', 'Low'];
const TEXT = { name: 200, category: 120, city: 120, area: 200, website: 300, pain_signal: 2000, opener: 4000, contact_signals: 2000, source: 120, owner_email: 200, notes: 20000, next_action: 500, status_raw: 120 };

export function cleanBusiness(b, { partial = false } = {}) {
  const f = {};
  for (const [k, max] of Object.entries(TEXT)) { const v = str(b[k], max, k, { required: !partial && k === 'name' }); if (v !== undefined) f[k] = v; else if (b[k] === '' && partial && k !== 'name') f[k] = ''; }
  if (partial && 'name' in b && !f.name) throw bad('name cannot be empty.');
  if (b.priority !== undefined) f.priority = b.priority === '' ? '' : pick(b.priority, PRIORITIES, 'priority');
  if (b.added_on !== undefined) f.added_on = b.added_on ? dateIso(b.added_on, 'added_on').slice(0, 10) : null;
  if (f.website !== undefined) f.domain = domainOf(f.website);
  return f;
}
export function cleanHandles(list) {
  if (list == null) return [];
  if (!Array.isArray(list) || list.length > 40) throw bad('handles must be a list (at most 40).');
  return list.map((h, i) => {
    if (!h || typeof h !== 'object') throw bad(`handles[${i}] must be an object.`);
    const kind = pick(h.kind, HANDLE_KINDS, `handles[${i}].kind`); if (!kind) throw bad(`handles[${i}].kind is required.`);
    const raw = str(h.value, 300, `handles[${i}].value`, { required: true }), value = ['phone', 'whatsapp'].includes(kind) ? cleanPhoneText(raw) : raw, norm = normHandle(kind, value);
    if (!norm) throw bad(`handles[${i}] is not a valid ${kind}: ${value.slice(0, 60)}`);
    return { kind, value, norm, validity: h.validity ? pick(h.validity, VALIDITY, `handles[${i}].validity`) : 'unknown', note: str(h.note, 500, 'note') || '' };
  });
}
const PHONEY = new Set(['phone', 'whatsapp']);
// → { id, by } of an existing business that matches any handle, the domain, or name + city
export async function findDuplicate(t, ws, f, handles, skipId = 0) {
  for (const h of handles) {
    const kinds = PHONEY.has(h.kind) ? ['phone', 'whatsapp'] : [h.kind];
    const r = await t.one('select business_id from handle where workspace_id = $1 and kind = any($2) and norm = $3 and business_id <> $4 limit 1', [ws, kinds, h.norm, skipId]);
    if (r) return { id: Number(r.business_id), by: h.kind };
  }
  if (f.domain) { const r = await t.one('select id from business where workspace_id = $1 and domain = $2 and id <> $3 limit 1', [ws, f.domain, skipId]); if (r) return { id: Number(r.id), by: 'domain' }; }
  if (f.name) { const r = await t.one('select id from business where workspace_id = $1 and lower(name) = lower($2) and lower(city) = lower($3) and id <> $4 limit 1', [ws, f.name, f.city || '', skipId]); if (r) return { id: Number(r.id), by: 'name' }; }
  return null;
}
export async function addHandles(t, ws, bid, handles) {
  const skipped = []; skipped.added = 0;
  for (const h of handles) {
    const r = await t.one('insert into handle (workspace_id, business_id, kind, value, norm, validity, note) values ($1,$2,$3,$4,$5,$6,$7) on conflict (workspace_id, kind, norm) do nothing returning id', [ws, bid, h.kind, h.value, h.norm, h.validity, h.note]);
    if (r) skipped.added++;
    else { const o = await t.one('select business_id from handle where workspace_id = $1 and kind = $2 and norm = $3', [ws, h.kind, h.norm]); if (o && Number(o.business_id) !== bid) skipped.push({ ...h, owner: Number(o.business_id) }); }
  }
  return skipped;
}
export async function defaultPipeline(t, ws) {
  const p = await t.one('select id from pipeline where workspace_id = $1 order by is_default desc, id limit 1', [ws]);
  if (!p) throw new CrmError(500, 'no_pipeline', 'This workspace has no pipeline.');
  return Number(p.id);
}
export async function stageByName(t, ws, name, pipelineId) {
  const pid = pipelineId || await defaultPipeline(t, ws);
  const s = await t.one('select * from stage where workspace_id = $1 and pipeline_id = $2 and lower(name) = lower($3)', [ws, pid, name]);
  return s;
}
export async function setTags(t, ws, bid, add = [], remove = []) {
  for (const name of add) {
    const tg = await t.one('insert into tag (workspace_id, name, name_lc) values ($1,$2,lower($2)) on conflict (workspace_id, name_lc) do update set name = tag.name returning id', [ws, name]);
    await t.q('insert into business_tag (business_id, tag_id) values ($1,$2) on conflict do nothing', [bid, tg.id]);
  }
  if (remove.length) await t.q('delete from business_tag bt using tag g where bt.tag_id = g.id and bt.business_id = $1 and g.workspace_id = $2 and g.name_lc = any($3)', [bid, ws, remove.map((x) => x.toLowerCase())]);
}
export function cleanTags(v, name = 'tags') {
  if (v == null) return [];
  const list = Array.isArray(v) ? v : String(v).split(',');
  if (list.length > 30) throw bad(`${name}: at most 30.`);
  return list.map((x) => String(x).trim().slice(0, 60)).filter(Boolean);
}
async function cleanFields(t, ws, fields) {
  if (fields == null) return null;
  if (typeof fields !== 'object' || Array.isArray(fields)) throw bad('fields must be an object of key: value.');
  const defs = new Map((await t.q('select * from field_def where workspace_id = $1', [ws])).map((d) => [d.key, d]));
  const out = {};
  for (const [k, v] of Object.entries(fields)) {
    const d = defs.get(k); if (!d) throw bad(`Unknown custom field "${k}". Add it in Settings first.`);
    if (v === null || v === '') { out[k] = null; continue; }
    if (d.type === 'number') { const n = Number(v); if (!Number.isFinite(n)) throw bad(`${d.label} must be a number.`); out[k] = n; }
    else if (d.type === 'date') out[k] = dateIso(v, d.label).slice(0, 10);
    else if (d.type === 'select') { if (!d.options.includes(String(v))) throw bad(`${d.label} must be one of: ${d.options.join(', ')}.`); out[k] = String(v); }
    else if (d.type === 'url') { if (!/^https?:\/\/\S+$/i.test(String(v))) throw bad(`${d.label} must be a web address.`); out[k] = String(v).slice(0, 500); }
    else out[k] = String(v).slice(0, 4000);
  }
  return out;
}
const COLS = Object.keys(TEXT).concat(['priority', 'domain', 'added_on']);

// Create one business (with handles, contacts, tags, fields, opportunity). upsert: merge into a duplicate instead of 409.
export async function createBusiness(ws, actor, b, { upsert = false, stage = null, t: outer = null } = {}) {
  const run = async (t) => {
    const f = cleanBusiness(b), handles = cleanHandles(b.handles), tags = cleanTags(b.tags);
    if (f.website && !handles.some((h) => h.kind === 'website') && domainOf(f.website)) handles.push({ kind: 'website', value: f.website, norm: domainOf(f.website), validity: 'unknown', note: '' });
    const dupe = await findDuplicate(t, ws, f, handles);
    if (dupe && !upsert) throw new CrmError(409, 'duplicate', `This looks like an existing business (matched on ${dupe.by}).`, { id: dupe.id, matched_by: dupe.by });
    let id, created = true;
    if (dupe) {
      id = dupe.id; created = false;
      const cur = await t.one('select * from business where id = $1', [id]);
      const fill = Object.entries(f).filter(([k, v]) => v && !cur[k] && COLS.includes(k));
      if (fill.length) await t.q(`update business set ${fill.map(([k], i) => `${k} = $${i + 2}`).join(', ')}, updated_at = now() where id = $1`, [id, ...fill.map(([, v]) => v)]);
    } else {
      const keys = Object.keys(f);
      const r = await t.one(`insert into business (workspace_id, ${keys.join(', ')}) values ($1, ${keys.map((_, i) => '$' + (i + 2)).join(', ')}) returning id`, [ws, ...keys.map((k) => f[k])]);
      id = Number(r.id);
      const st = stage ? await stageByName(t, ws, stage) : null;
      const first = st || await t.one('select s.* from stage s join pipeline p on p.id = s.pipeline_id where s.workspace_id = $1 order by p.is_default desc, s.position limit 1', [ws]);
      await t.q('insert into opportunity (workspace_id, business_id, pipeline_id, stage_id) values ($1,$2,$3,$4)', [ws, id, first.pipeline_id, first.id]);
    }
    const skipped = await addHandles(t, ws, id, handles);
    if (tags.length) await setTags(t, ws, id, tags);
    const fields = await cleanFields(t, ws, b.fields);
    if (fields) await t.q("update business set fields = fields || $2::jsonb where id = $1", [id, JSON.stringify(fields)]);
    if (Array.isArray(b.contacts)) for (const c of b.contacts.slice(0, 20)) await addContact(t, ws, id, c);
    return { id, created, matched_by: dupe ? dupe.by : null, skipped_handles: skipped };
  };
  const out = outer ? await run(outer) : await tx(run);
  if (out.created) dispatch(ws, 'business.created', { id: out.id }).catch(() => {});
  return out;
}
async function addContact(t, ws, bid, c) {
  const name = str(c && c.name, 200, 'contact name', { required: true });
  const email = str(c.email, 200, 'contact email') || '', phone = str(c.phone, 40, 'contact phone') || '';
  if (email && !normHandle('email', email)) throw bad('contact email is not valid.');
  return t.one('insert into contact (workspace_id, business_id, name, role, email, phone) values ($1,$2,$3,$4,$5,$6) returning *', [ws, bid, name, str(c.role, 120, 'role') || '', email.toLowerCase(), phone]);
}
export async function getBusiness(ws, id, t = { one, q }) {
  const b = await t.one('select * from business where workspace_id = $1 and id = $2', [ws, id]);
  if (!b) throw notFound('Business');
  const [handles, contacts, tags, opp] = await Promise.all([
    t.q('select id, kind, value, norm, validity, note from handle where business_id = $1 order by kind, id', [id]),
    t.q('select * from contact where business_id = $1 order by id', [id]),
    t.q('select g.name from business_tag bt join tag g on g.id = bt.tag_id where bt.business_id = $1 order by g.name', [id]),
    t.one('select o.id, o.stage_id, s.name stage, s.kind stage_kind, o.pipeline_id, o.stage_changed_at, o.value from opportunity o join stage s on s.id = o.stage_id where o.business_id = $1 order by o.id limit 1', [id]),
  ]);
  return { ...b, id: Number(b.id), workspace_id: undefined, handles, contacts, tags: tags.map((x) => x.name), opportunity: opp };
}

// List filter shared by GET /businesses and smart lists. → { where, params }
export function buildFilter(ws, f = {}) {
  const w = ['b.workspace_id = $1'], p = [ws]; const add = (sql, v) => { p.push(v); w.push(sql.replace(/\?/g, '$' + p.length)); };
  if (f.q) add('(b.name ilike ? or b.notes ilike ? or exists (select 1 from handle h where h.business_id = b.id and h.value ilike ?))', '%' + String(f.q).slice(0, 100) + '%');
  if (f.category) add('b.category ilike ?', '%' + String(f.category).slice(0, 100) + '%');
  if (f.city) add('(b.city ilike ? or b.area ilike ?)', '%' + String(f.city).slice(0, 100) + '%');
  if (f.priority) add('b.priority = ?', pick(f.priority, PRIORITIES, 'priority'));
  if (f.source) add('b.source ilike ?', '%' + String(f.source).slice(0, 100) + '%');
  if (f.stage) { const s = String(f.stage); if (/^\d+$/.test(s)) add('o.stage_id = ?', Number(s)); else add('lower(s.name) = lower(?)', s.slice(0, 100)); }
  if (f.tag) add('exists (select 1 from business_tag bt join tag g on g.id = bt.tag_id where bt.business_id = b.id and g.name_lc = lower(?))', String(f.tag).slice(0, 60));
  if (f.has) add('exists (select 1 from handle h where h.business_id = b.id and h.kind = ? and h.validity not in (\'bad\',\'bounced\',\'cant_message\'))', pick(f.has, HANDLE_KINDS, 'has'));
  if (f.not_contacted === true || f.not_contacted === 'true' || f.not_contacted === '1') w.push("not exists (select 1 from activity a where a.business_id = b.id and a.direction = 'out')");
  if (f.replied === true || f.replied === 'true' || f.replied === '1') w.push("exists (select 1 from activity a where a.business_id = b.id and a.direction = 'in' and a.type <> 'email_auto' and a.type <> 'email_bounce')");
  if (f.no_first_dm === true || f.no_first_dm === 'true' || f.no_first_dm === '1') w.push("not exists (select 1 from activity a where a.business_id = b.id and a.type = 'dm_first')");
  if (f.warmed_days != null && f.warmed_days !== '') { const n = int(f.warmed_days, 'warmed_days', { min: 0, max: 365 }); add("exists (select 1 from activity a where a.business_id = b.id and a.type = 'warm' and a.at <= now() - (? || ' days')::interval)", String(n)); }
  if (f.created_after) add('b.created_at >= ?', dateIso(f.created_after, 'created_after'));
  if (f.field) { const m = String(f.field).match(/^([a-z][a-z0-9_]{0,39}):(.{1,200})$/); if (!m) throw bad('field filter must look like key:value.'); p.push(m[1]); p.push(m[2]); w.push(`b.fields->>$${p.length - 1} = $${p.length}`); }
  return { where: w.join(' and '), params: p };
}
export const FILTER_KEYS = ['field', 'q', 'category', 'city', 'priority', 'source', 'stage', 'tag', 'has', 'not_contacted', 'replied', 'no_first_dm', 'warmed_days', 'created_after'];
export async function listBusinesses(ws, f, { limit = 50, offset = 0, sort = 'recent' } = {}) {
  const { where, params } = buildFilter(ws, f);
  const order = { recent: 'b.created_at desc, b.id desc', name: 'lower(b.name), b.id', priority: "case b.priority when 'High' then 0 when 'Medium' then 1 when 'Low' then 2 else 3 end, b.id", stage: 's.position, b.id', touched: 'last_touch desc nulls last, b.id' }[sort];
  if (!order) throw bad('sort must be one of: recent, name, priority, stage, touched.');
  const from = 'from business b left join opportunity o on o.business_id = b.id left join stage s on s.id = o.stage_id';
  const [rows, cnt] = await Promise.all([
    q(`select b.id, b.name, b.category, b.city, b.area, b.priority, b.source, b.next_action, b.created_at, s.name stage, s.id stage_id,
       (select max(a.at) from activity a where a.business_id = b.id and a.direction = 'out') last_touch,
       (select coalesce(json_agg(g.name order by g.name), '[]') from business_tag bt join tag g on g.id = bt.tag_id where bt.business_id = b.id) tags,
       (select coalesce(json_agg(distinct h.kind), '[]') from handle h where h.business_id = b.id) channels
       ${from} where ${where} order by ${order} limit ${limit} offset ${offset}`, params),
    one(`select count(*)::int n ${from} where ${where}`, params),
  ]);
  return { items: rows.map((r) => ({ ...r, id: Number(r.id), stage_id: r.stage_id && Number(r.stage_id) })), total: cnt.n, limit, offset };
}
export async function patchBusiness(ws, id, b) {
  return tx(async (t) => {
    const cur = await t.one('select id from business where workspace_id = $1 and id = $2 for update', [ws, id]); if (!cur) throw notFound('Business');
    const f = cleanBusiness(b, { partial: true });
    const keys = Object.keys(f);
    if (keys.length) await t.q(`update business set ${keys.map((k, i) => `${k} = $${i + 3}`).join(', ')}, updated_at = now() where workspace_id = $1 and id = $2`, [ws, id, ...keys.map((k) => f[k])]);
    const fields = await cleanFields(t, ws, b.fields);
    if (fields) await t.q("update business set fields = (fields || $2::jsonb), updated_at = now() where id = $1", [id, JSON.stringify(fields)]);
    if (b.tags !== undefined) { const want = cleanTags(b.tags); const have = (await t.q('select g.name_lc from business_tag bt join tag g on g.id = bt.tag_id where bt.business_id = $1', [id])).map((x) => x.name_lc); await setTags(t, ws, id, want, have.filter((h) => !want.map((x) => x.toLowerCase()).includes(h))); }
    return getBusiness(ws, id, t);
  });
}
const MOVE = ['contact', 'activity', 'task', 'draft', 'thread', 'message', 'form_submission', 'booking', 'trigger_event'];
export async function mergeBusinesses(ws, intoId, fromId, actor) {
  if (intoId === fromId) throw bad('Pick two different businesses to merge.');
  return tx(async (t) => {
    const into = await t.one('select * from business where workspace_id = $1 and id = $2 for update', [ws, intoId]);
    const from = await t.one('select * from business where workspace_id = $1 and id = $2 for update', [ws, fromId]);
    if (!into || !from) throw notFound('Business');
    const fill = COLS.filter((k) => !into[k] && from[k]);
    if (fill.length) await t.q(`update business set ${fill.map((k, i) => `${k} = $${i + 2}`).join(', ')} where id = $1`, [intoId, ...fill.map((k) => from[k])]);
    await t.q("update business set fields = $2::jsonb || fields, notes = case when $3 = '' then notes when notes = '' then $3 else notes || E'\\n' || $3 end, updated_at = now() where id = $1", [intoId, JSON.stringify(from.fields || {}), from.notes === into.notes ? '' : from.notes || '']);
    await t.q('update handle set business_id = $1 where business_id = $2', [intoId, fromId]);
    for (const tb of MOVE) await t.q(`update ${tb} set business_id = $1 where business_id = $2`, [intoId, fromId]);
    await t.q('insert into business_tag (business_id, tag_id) select $1, tag_id from business_tag where business_id = $2 on conflict do nothing', [intoId, fromId]);
    await t.q('update enrollment e set business_id = $1 where business_id = $2 and not exists (select 1 from enrollment x where x.sequence_id = e.sequence_id and x.business_id = $1)', [intoId, fromId]);
    // keep the further-along stage
    const oi = await t.one('select o.id, s.position from opportunity o join stage s on s.id = o.stage_id where o.business_id = $1 order by o.id limit 1', [intoId]);
    const of = await t.one('select o.stage_id, o.pipeline_id, s.position from opportunity o join stage s on s.id = o.stage_id where o.business_id = $1 order by o.id limit 1', [fromId]);
    if (oi && of && of.position > oi.position) await t.q('update opportunity set stage_id = $2, stage_changed_at = now() where id = $1', [oi.id, of.stage_id]);
    await t.q('delete from business where id = $1', [fromId]);
    await t.q("insert into activity (workspace_id, business_id, type, body, created_by) values ($1,$2,'merge',$3,$4)", [ws, intoId, `Merged "${from.name}" (#${fromId}) into this record.`, actor]);
    return getBusiness(ws, intoId, t);
  });
}
export async function exportCsv(ws) {
  const rows = await q(`select b.*, s.name stage,
    (select string_agg(value, ' ') from handle h where h.business_id = b.id and h.kind = 'email') email,
    (select string_agg(value, ' ') from handle h where h.business_id = b.id and h.kind in ('phone','whatsapp')) phone,
    (select string_agg(value, ' ') from handle h where h.business_id = b.id and h.kind = 'instagram') instagram,
    (select string_agg(value, ' ') from handle h where h.business_id = b.id and h.kind = 'facebook') facebook,
    (select string_agg(value, ' ') from handle h where h.business_id = b.id and h.kind = 'linkedin') linkedin,
    (select max(at) from activity a where a.business_id = b.id and a.direction = 'out') last_touch,
    (select string_agg(g.name, ', ') from business_tag bt join tag g on g.id = bt.tag_id where bt.business_id = b.id) tags
    from business b left join opportunity o on o.business_id = b.id left join stage s on s.id = o.stage_id where b.workspace_id = $1 order by b.id`, [ws]);
  const defs = (await q('select key from field_def where workspace_id = $1 order by id', [ws])).map((d) => d.key);
  const cols = ['id', 'added_on', 'name', 'category', 'city', 'area', 'priority', 'stage', 'email', 'phone', 'instagram', 'facebook', 'linkedin', 'website', 'last_touch', 'next_action', 'tags', 'pain_signal', 'notes'];
  const val = (r, c) => { const v = r[c]; return v instanceof Date ? (c === 'added_on' ? v.toISOString().slice(0, 10) : v.toISOString()) : v; };
  return [[...cols, ...defs.map((d) => 'field:' + d)].join(','), ...rows.map((r) => [...cols.map((c) => csvCell(val(r, c))), ...defs.map((d) => csvCell((r.fields || {})[d]))].join(','))].join('\n') + '\n';
}
export { addContact };
