// Demo booking calendars (public slot picker), lead forms (public, embeddable), and their public HTML pages.
import { q, one, tx } from './db.js';
import { CrmError, bad, notFound, str, int, normHandle } from './util.js';
import { createBusiness } from './records.js';
import { advanceStage, createTask } from './outreach.js';
import { dispatch } from './webhooks.js';
import { createEvent } from './calsync.js';

const SLUG = /^[a-z0-9][a-z0-9-]{1,58}[a-z0-9]$/;
export function cleanCalendar(b, partial = false) {
  const f = {};
  if (!partial || b.slug !== undefined) { f.slug = str(b.slug, 60, 'slug', { required: true }).toLowerCase(); if (!SLUG.test(f.slug)) throw bad('slug: 3 to 60 lower-case letters, digits or dashes.'); }
  if (!partial || b.name !== undefined) f.name = str(b.name, 120, 'name', { required: true });
  for (const [k, min, max] of [['duration_min', 5, 240], ['buffer_min', 0, 120], ['start_min', 0, 1439], ['end_min', 1, 1440], ['min_notice_h', 0, 336], ['horizon_days', 1, 90], ['tz_offset_min', -720, 840]]) if (b[k] !== undefined) f[k] = int(b[k], k, { min, max });
  if (b.days !== undefined) { if (!Array.isArray(b.days) || !b.days.length || b.days.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) throw bad('days: weekdays 0 (Sunday) to 6 (Saturday).'); f.days = [...new Set(b.days)]; }
  if (f.start_min != null && f.end_min != null && f.end_min <= f.start_min) throw bad('end_min must be after start_min.');
  if (b.active !== undefined) f.active = !!b.active;
  return f;
}
// Slots for one local date (YYYY-MM-DD in the calendar's time zone) → [{ start, end, label }]
export async function slotsFor(cal, date, now = new Date()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) throw bad('date must be YYYY-MM-DD.');
  const off = cal.tz_offset_min * 60e3, dayStartUtc = Date.parse(date + 'T00:00:00Z') - off;
  if (!Number.isFinite(dayStartUtc)) throw bad('date is not a real date.');
  const wd = new Date(Date.parse(date + 'T12:00:00Z')).getUTCDay();
  if (!cal.days.includes(wd)) return [];
  const earliest = now.getTime() + cal.min_notice_h * 3600e3, latest = now.getTime() + cal.horizon_days * 864e5;
  const taken = new Set((await q("select start_at from booking where calendar_id = $1 and status = 'booked' and start_at >= $2 and start_at < $3", [cal.id, new Date(dayStartUtc), new Date(dayStartUtc + 864e5)])).map((r) => new Date(r.start_at).getTime()));
  const out = [];
  for (let m = cal.start_min; m + cal.duration_min <= cal.end_min; m += cal.duration_min + cal.buffer_min) {
    const s = dayStartUtc + m * 60e3; if (s < earliest || s > latest || taken.has(s)) continue;
    out.push({ start: new Date(s).toISOString(), end: new Date(s + cal.duration_min * 60e3).toISOString(), label: `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}` });
  }
  return out;
}
const activeCal = async (slug) => { const c = await one('select * from calendar where slug = $1 and active', [String(slug).toLowerCase()]); if (!c) throw notFound('Booking page'); return c; };
export async function publicCalendar(slug, query) {
  const c = await activeCal(slug);
  const out = { name: c.name, duration_min: c.duration_min, days: c.days, tz_offset_min: c.tz_offset_min };
  if (query.get('date')) out.slots = await slotsFor(c, query.get('date'));
  return out;
}
function contactFields(b) {
  const name = str(b.name, 120, 'name', { required: true });
  const email = (str(b.email, 200, 'email') || '').toLowerCase(), phone = str(b.phone, 30, 'phone') || '';
  if (email && !normHandle('email', email)) throw bad('Enter a valid email address.');
  if (phone && !normHandle('phone', phone)) throw bad('Enter a valid phone number.');
  if (!email && !phone) throw bad('Enter an email address or a phone number.');
  return { name, email, phone };
}
export async function book(slug, b) {
  const c = await activeCal(slug);
  if (b.website_url) throw bad('Something went wrong.'); // honeypot
  const { name, email, phone } = contactFields(b);
  const start = Date.parse(b.start); if (!Number.isFinite(start)) throw bad('Pick a time slot.');
  const date = new Date(start + c.tz_offset_min * 60e3).toISOString().slice(0, 10);
  if (!(await slotsFor(c, date)).some((s) => Date.parse(s.start) === start)) throw new CrmError(409, 'slot_taken', 'That time is no longer available. Pick another slot.');
  const ws = Number(c.workspace_id), bizName = str(b.business, 200, 'business') || name;
  const biz = await createBusiness(ws, 'public:booking', { name: bizName, source: 'Booking: ' + c.name, handles: [email && { kind: 'email', value: email }, phone && { kind: 'phone', value: phone }].filter(Boolean), tags: ['demo-booked'] }, { upsert: true });
  let bk;
  try {
    bk = await tx(async (t) => {
      const r = await t.one('insert into booking (workspace_id, calendar_id, business_id, start_at, end_at, name, email, phone) values ($1,$2,$3,$4,$5,$6,$7,$8) returning *', [ws, c.id, biz.id, new Date(start), new Date(start + c.duration_min * 60e3), name, email, phone]);
      await t.q("insert into activity (workspace_id, business_id, type, channel, direction, body, meta, created_by) values ($1,$2,'booking','web','in',$3,$4,'public:booking')", [ws, biz.id, `${c.name} booked for ${new Date(start).toISOString()}`, JSON.stringify({ booking_id: Number(r.id) })]);
      await advanceStage(t, ws, biz.id, 'Demo booked', 'public:booking', { force: false });
      await t.q("update enrollment set status = 'stopped', stopped_reason = 'booked', next_due_at = null where business_id = $1 and status = 'active'", [biz.id]);
      await createTask(ws, 'public:booking', { business_id: biz.id, title: `Prepare ${c.name} with ${name}`, due_at: new Date(start - 3600e3).toISOString() }, t);
      return r;
    });
  } catch (e) { if (e.code === '23505') throw new CrmError(409, 'slot_taken', 'That time was just booked. Pick another slot.'); throw e; }
  const sync = await createEvent({ title: `${c.name}: ${name}`, start: bk.start_at, end: bk.end_at, email, phone }).catch(() => ({ status: 'failed', id: '' }));
  await q('update booking set sync_status = $2, external_event_id = $3 where id = $1', [bk.id, sync.status, sync.id || '']);
  dispatch(ws, 'booking.created', { booking_id: Number(bk.id), business_id: biz.id, start: bk.start_at }).catch(() => {});
  return { ok: true, booking_id: Number(bk.id), start: bk.start_at, end: bk.end_at };
}

/* ---- forms ---- */
const FIELD_KEYS = ['name', 'email', 'phone', 'business', 'city', 'category', 'message'];
export function cleanForm(b, partial = false) {
  const f = {};
  if (!partial || b.slug !== undefined) { f.slug = str(b.slug, 60, 'slug', { required: true }).toLowerCase(); if (!SLUG.test(f.slug)) throw bad('slug: 3 to 60 lower-case letters, digits or dashes.'); }
  if (!partial || b.name !== undefined) f.name = str(b.name, 120, 'name', { required: true });
  if (!partial || b.fields !== undefined) {
    if (!Array.isArray(b.fields) || !b.fields.length || b.fields.length > 12) throw bad('fields: a list of 1 to 12 fields.');
    f.fields = b.fields.map((x, i) => { const key = String(x && x.key || ''); if (!FIELD_KEYS.includes(key)) throw bad(`fields[${i}].key must be one of: ${FIELD_KEYS.join(', ')}.`); return { key, label: str(x.label, 120, `fields[${i}].label`) || key, required: !!x.required }; });
    if (!f.fields.some((x) => x.key === 'name')) throw bad('A form needs a name field.');
    if (!f.fields.some((x) => x.key === 'email' || x.key === 'phone')) throw bad('A form needs an email or phone field.');
  }
  if (b.tag !== undefined) f.tag = str(b.tag, 60, 'tag') || '';
  if (b.active !== undefined) f.active = !!b.active;
  return f;
}
const activeForm = async (slug) => { const f = await one('select * from form where slug = $1 and active', [String(slug).toLowerCase()]); if (!f) throw notFound('Form'); return f; };
export async function publicForm(slug) { const f = await activeForm(slug); return { name: f.name, fields: f.fields }; }
export async function submitForm(slug, b) {
  const f = await activeForm(slug), ws = Number(f.workspace_id);
  if (b.website_url) throw bad('Something went wrong.');
  const data = {};
  for (const fd of f.fields) { const v = str(b[fd.key], fd.key === 'message' ? 3000 : 200, fd.label); if (fd.required && !v) throw bad(`${fd.label} is required.`); if (v) data[fd.key] = v; }
  const { name, email, phone } = contactFields({ name: data.name, email: data.email, phone: data.phone });
  const biz = await createBusiness(ws, 'public:form', { name: data.business || name, city: data.city || '', category: data.category || '', source: 'Form: ' + f.name, notes: data.message || '', handles: [email && { kind: 'email', value: email }, phone && { kind: 'phone', value: phone }].filter(Boolean), tags: ['form-lead', f.tag].filter(Boolean) }, { upsert: true });
  await tx(async (t) => {
    const s = await t.one('insert into form_submission (workspace_id, form_id, business_id, data) values ($1,$2,$3,$4) returning id', [ws, f.id, biz.id, JSON.stringify(data)]);
    await t.q("insert into activity (workspace_id, business_id, type, channel, direction, body, meta, created_by) values ($1,$2,'form_submit','web','in',$3,$4,'public:form')", [ws, biz.id, (data.message || 'Form submitted: ' + f.name).slice(0, 3000), JSON.stringify({ form_id: Number(f.id), submission_id: Number(s.id) })]);
    await createTask(ws, 'public:form', { business_id: biz.id, title: `Answer ${f.name} from ${name}`, due_at: new Date(Date.now() + 4 * 3600e3).toISOString() }, t);
  });
  dispatch(ws, 'form.submitted', { form: f.slug, business_id: biz.id, created: biz.created }).catch(() => {});
  return { ok: true, business_id: biz.id, created: biz.created };
}

/* ---- public pages: /crm/book/:slug and /crm/f/:slug ---- */
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const shell = (title, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} · AIdentify</title>
<style>body{font:16px/1.5 system-ui,sans-serif;margin:0;background:#f6f7f9;color:#111}main{max-width:520px;margin:40px auto;background:#fff;border:1px solid #e3e5e8;border-radius:14px;padding:28px}h1{font-size:22px;margin:0 0 6px}p.s{color:#555;margin:0 0 18px}label{display:block;font-size:14px;margin:12px 0 4px}input,textarea{width:100%;box-sizing:border-box;padding:10px;border:1px solid #cfd3d8;border-radius:8px;font:inherit}button{margin-top:16px;padding:11px 18px;border:0;border-radius:8px;background:#1d4ed8;color:#fff;font:inherit;cursor:pointer}.slots{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}.slot{padding:8px 12px;border:1px solid #cfd3d8;border-radius:8px;background:#fff;color:#111;margin:0}.slot.on{background:#1d4ed8;color:#fff;border-color:#1d4ed8}.msg{margin-top:14px}.hp{position:absolute;left:-5000px}</style></head><body><main>${body}</main></body></html>`;
export async function publicPage(pathname) {
  const m = pathname.match(/^\/crm\/(book|f)\/([a-z0-9-]{3,60})$/); if (!m) return null;
  if (m[1] === 'f') {
    const f = await one('select * from form where slug = $1 and active', [m[2]]); if (!f) return null;
    const inputs = f.fields.map((x) => `<label for="f_${x.key}">${esc(x.label)}${x.required ? ' *' : ''}</label>${x.key === 'message' ? `<textarea id="f_${x.key}" name="${x.key}" rows="4"></textarea>` : `<input id="f_${x.key}" name="${x.key}" ${x.key === 'email' ? 'type="email"' : x.key === 'phone' ? 'type="tel"' : ''}>`}`).join('');
    return shell(f.name, `<h1>${esc(f.name)}</h1><p class="s">Leave your details and we will get back to you.</p><div id="form">${inputs}<input class="hp" name="website_url" tabindex="-1" autocomplete="off"><button id="go" type="button">Send</button></div><div class="msg" id="msg" role="status"></div>
<script>const slug=${JSON.stringify(f.slug)};document.getElementById('go').onclick=async()=>{const b={};document.querySelectorAll('#form [name]').forEach(e=>b[e.name]=e.value);const r=await fetch('/api/crm/v1/public/forms/'+slug,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(b)});const d=await r.json().catch(()=>({}));document.getElementById('msg').textContent=r.ok?'Thank you. We have your details.':(d.message||'Could not send. Try again.');if(r.ok)document.getElementById('form').remove();};</script>`);
  }
  const c = await one('select * from calendar where slug = $1 and active', [m[2]]); if (!c) return null;
  return shell(c.name, `<h1>${esc(c.name)}</h1><p class="s">${c.duration_min} minutes. Times are shown in India time (IST).</p><div id="form"><label for="d">Date</label><input id="d" type="date"><div class="slots" id="slots"></div>
<label for="n">Your name *</label><input id="n"><label for="b">Business</label><input id="b"><label for="e">Email</label><input id="e" type="email"><label for="p">Phone</label><input id="p" type="tel"><input class="hp" id="hp" tabindex="-1" autocomplete="off"><button id="go" type="button">Book</button></div><div class="msg" id="msg" role="status"></div>
<script>const slug=${JSON.stringify(c.slug)};let pick='';const $=i=>document.getElementById(i);const t=new Date(Date.now()+864e5+330*6e4);$('d').value=t.toISOString().slice(0,10);
async function load(){pick='';const r=await fetch('/api/crm/v1/public/book/'+slug+'?date='+$('d').value);const d=await r.json();$('slots').innerHTML='';(d.slots||[]).forEach(s=>{const b=document.createElement('button');b.type='button';b.className='slot';b.textContent=s.label;b.onclick=()=>{pick=s.start;document.querySelectorAll('.slot').forEach(x=>x.classList.remove('on'));b.classList.add('on');};$('slots').appendChild(b);});if(!(d.slots||[]).length)$('slots').textContent='No free times that day.';}
$('d').onchange=load;load();$('go').onclick=async()=>{if(!pick){$('msg').textContent='Pick a time first.';return;}const r=await fetch('/api/crm/v1/public/book/'+slug,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({start:pick,name:$('n').value,business:$('b').value,email:$('e').value,phone:$('p').value,website_url:$('hp').value})});const d=await r.json().catch(()=>({}));if(r.ok){$('form').remove();$('msg').textContent='Booked. See you then.';}else{$('msg').textContent=d.message||'Could not book. Try again.';load();}};</script>`);
}
