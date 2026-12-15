// Business hours: the owner's Settings › Business hours (per-day open and close) is the setting they can see and edit.
// Prefill only from Address, Front Desk (when the owner set it), or a *live, matching* website — never from a site draft.
// A draft's hours belong to that site only and are never written to the account, Front Desk, booking grid or other sites' chats.
// Account hours change only when the owner explicitly edits Settings or Front Desk. Never a hidden 09:00–19:00 default.
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const FULL = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const pad = (n) => String(n).padStart(2, '0');
function clock(h, m, ap) {
  let H = Number(h); const M = Number(m || 0);
  if (ap) { const a = ap.toLowerCase().replace(/\./g, ''); if (a === 'pm' && H < 12) H += 12; if (a === 'am' && H === 12) H = 0; }
  return H > 23 || M > 59 ? null : pad(H) + ':' + pad(M);
}
const dayIdx = (w) => { const t = String(w || '').toLowerCase().slice(0, 3); return DAYS.indexOf(t); };
function range(a, b) { const out = []; let i = a; for (let n = 0; n < 8; n++) { out.push(i); if (i === b) break; i = (i + 1) % 7; } return out; }

// "Mon–Sat 10am–8pm", "Open 10 am to 8 pm Monday to Saturday", "daily 9:00-19:00" -> { start, end, days } or null
export function parseHours(text) {
  const t = String(text || '').replace(/[\u2013\u2014]/g, '-').replace(/\s+/g, ' ');
  if (!t || /^\s*\[.*\]\s*$/.test(t)) return null;
  const T = '(\\d{1,2})(?::(\\d{2}))?\\s*(a\\.?m\\.?|p\\.?m\\.?)?';
  const m = t.match(new RegExp(T + '\\s*(?:-|to|till|until)\\s*' + T, 'i'));
  if (!m) return null;
  let [, h1, m1, a1, h2, m2, a2] = m;
  if (!a1 && a2) a1 = Number(h1) <= Number(h2) || Number(h1) === 12 ? (a2.toLowerCase().startsWith('p') && Number(h1) > Number(h2) ? 'am' : a2) : 'am';
  if (a1 && !a2) a2 = a1;
  let start = clock(h1, m1, a1), end = clock(h2, m2, a2);
  if (!a1 && !a2 && start && end && end <= start && Number(h2) < 12) end = clock(Number(h2) + 12, m2); // "9-6" means 9 to 6 pm
  if (!start || !end || start >= end) return null;
  let days = [1, 2, 3, 4, 5, 6];
  const names = '(sun|mon|tue|wed|thu|fri|sat)[a-z]*';
  // "closed on Tuesdays", "Tuesday closed", "except Sunday", "Sunday holiday": those are the days it is NOT open
  const CLOSED = '(?:closed|shut|except|excluding|but not|holiday|off)';
  const closed = new Set();
  for (const x of t.matchAll(new RegExp('\\b' + CLOSED + '\\s*(?:on\\s+|all\\s+|every\\s+)?' + names + '(?:\\s*(?:,|and|&|\\/)\\s*' + names + ')?', 'gi'))) { closed.add(dayIdx(x[1])); if (x[2]) closed.add(dayIdx(x[2])); }
  for (const x of t.matchAll(new RegExp('\\b' + names + '\\s*(?:is\\s+|are\\s+|:\\s*|-\\s*)?' + CLOSED + '\\b', 'gi'))) closed.add(dayIdx(x[1]));
  const open = t.replace(new RegExp('\\b' + CLOSED + '\\s*(?:on\\s+|all\\s+|every\\s+)?' + names + '(?:\\s*(?:,|and|&|\\/)\\s*' + names + ')?', 'gi'), ' ').replace(new RegExp('\\b' + names + '\\s*(?:is\\s+|are\\s+|:\\s*|-\\s*)?' + CLOSED + '\\b', 'gi'), ' ');
  const d = open.match(new RegExp(names + '\\s*(?:-|to|through|thru)\\s*' + names, 'i'));
  if (d) days = range(dayIdx(d[1]), dayIdx(d[2]));
  else if (/\b(daily|every ?day|7 days|all days)\b/i.test(open) || closed.size) days = [0, 1, 2, 3, 4, 5, 6];
  else { const list = [...open.matchAll(new RegExp('\\b' + names + '\\b', 'gi'))].map((x) => dayIdx(x[1])); if (list.length) days = [...new Set(list)].sort(); }
  if (closed.size) {
    const named = [...open.matchAll(new RegExp('\\b' + names + '\\b', 'gi'))].map((x) => dayIdx(x[1]));
    if (!d && named.length) days = [...new Set(named)].sort();
    days = days.filter((x) => !closed.has(x));
    if (!days.length) return null;
  }
  return { start, end, days };
}
const ampm = (s) => { const [h, m] = String(s).split(':').map(Number); return `${(h % 12) || 12}${m ? ':' + pad(m) : ''} ${h < 12 ? 'am' : 'pm'}`; };
export function fmtHours(b) {
  const days = [...new Set((b.days || []).map(Number))].sort();
  const run = days.length === 7 ? 'Every day' : days.length === 6 && !days.includes(0) ? 'Mon–Sat' : days.length === 5 && !days.includes(0) && !days.includes(6) ? 'Mon–Fri' : days.map((x) => DAYS[x][0].toUpperCase() + DAYS[x].slice(1)).join(', ');
  return `${run} ${ampm(b.start)} – ${ampm(b.end)}`;
}
const parse = (v, d) => { try { return v == null ? d : (JSON.parse(v) ?? d); } catch { return d; } };

// An Address line often carries hours ("Banjara Hills, Hyderabad. Open 10am-8pm Mon-Sat"): split them so the
// contact address is only the place, and the hours line (and the hours setting) gets the times.
export function splitPlaceHours(text) {
  const raw = String(text || '').replace(/[\u2013\u2014]/g, '-').replace(/\s+/g, ' ').trim();
  const hours = parseHours(raw);
  if (!hours) return { address: raw, hours: null };
  let address = raw
    .replace(/\s*[,.]?\s*\b(?:open(?:ing)?(?:\s+hours?)?|hours?|timings?)\b[:\s-]*[\s\S]*$/i, '')
    .replace(/\s*[,.]?\s*(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*\s*(?:-|to)\s*(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*\s+\d[\s\S]*$/i, '')
    .replace(/\s*[,.]?\s*(?:daily|every\s*day)\s+\d[\s\S]*$/i, '')
    .replace(/\s*[,.]?\s*\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)?\s*(?:-|to)\s*\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)?\s*$/i, '')
    .replace(/[.,;\s]+$/, '')
    .trim();
  return { address, hours };
}

// Per-day open/close. A uniform Mon–Sat 10–8 is still { start, end, days } plus a week map.
export function weekOf(h) {
  const week = { 0: null, 1: null, 2: null, 3: null, 4: null, 5: null, 6: null };
  if (h && h.week && typeof h.week === 'object') {
    for (let d = 0; d < 7; d++) {
      const v = h.week[d] ?? h.week[String(d)];
      if (v && /^\d\d:\d\d$/.test(v.start || '') && /^\d\d:\d\d$/.test(v.end || '') && v.start < v.end) week[d] = { start: v.start, end: v.end };
    }
    return week;
  }
  if (h && /^\d\d:\d\d$/.test(h.start || '') && /^\d\d:\d\d$/.test(h.end || '')) {
    for (const d of (Array.isArray(h.days) ? h.days : [1, 2, 3, 4, 5, 6])) week[Number(d)] = { start: h.start, end: h.end };
  }
  return week;
}
export function fromWeek(weekOrHours) {
  const w = weekOf(weekOrHours);
  const days = [0, 1, 2, 3, 4, 5, 6].filter((d) => w[d]);
  const first = days.length ? w[days[0]] : { start: '10:00', end: '18:00' };
  const uniform = days.every((d) => w[d].start === first.start && w[d].end === first.end);
  return { start: first.start, end: first.end, days, week: w, uniform };
}
export function cleanBizHours(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const f = fromWeek(raw);
  const set = raw.set === true || (raw.set !== false && f.days.length > 0 && (raw.week || raw.start));
  return f.days.length ? { ...f, set } : { ...f, set: false };
}
export function hoursOn(h, day) {
  if (!h) return null;
  const w = h.week ? weekOf(h) : null;
  if (w) return w[Number(day)] || null;
  if (Array.isArray(h.days) && h.days.map(Number).includes(Number(day))) return { start: h.start, end: h.end };
  return null;
}

// Hours written on one site (draft or live). Used only for that site's chat and Contact line.
export function hoursFromSite(site) {
  if (!site) return null;
  for (const pg of site.pages || []) for (const sec of pg.sections || []) if (sec.type === 'contact') {
    const h = parseHours(sec.props && sec.props.hours);
    if (h) return { ...fromWeek(h), source: 'site' };
  }
  return null;
}
// { start, end, days, week, source } or null when nobody has said what the hours are
// A saved availability row counts as the owner's own hours when they marked it so, or (older accounts) when it differs
// from the two defaults the app used to write into every row.
export function ownerSetRow(row) {
  if (!row || !/^\d\d:\d\d$/.test(row.start || '') || !/^\d\d:\d\d$/.test(row.end || '')) return false;
  if (row.hoursSet) return true;
  const d = JSON.stringify(row.days || []);
  const isDefault = (row.start === '10:00' && row.end === '18:00' && d === '[1,2,3,4,5]') || (row.start === '09:00' && row.end === '19:00' && d === '[1,2,3,4,5,6]');
  return !isDefault;
}
export async function resolveHours(st, email) {
  const clinic = parse((await st.get('as_clinic:' + email))?.v, null) || {};
  const p = clinic.profile || {};
  const saved = cleanBizHours(p.bizHours);
  if (saved && saved.set && saved.days.length) return { ...saved, source: 'settings' };
  const row = parse((await st.get('as_book:' + email))?.v, null);
  if (ownerSetRow(row)) return { ...fromWeek({ start: row.start, end: row.end, days: Array.isArray(row.days) && row.days.length ? row.days : [1, 2, 3, 4, 5, 6] }), source: 'frontdesk' };
  try {
    const S = await import('./sites/store.js');
    const sites = (await S.listSites(st, email)).filter((s) => s.profileMatch !== false && s.status === 'live');
    sites.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    for (const s of sites) { const h = hoursFromSite(s); if (h) return { ...h, source: 'website' }; }
  } catch { /* no sites */ }
  const fromText = parseHours([p.hours, p.address].filter(Boolean).join('. '));
  if (fromText) return { ...fromWeek(fromText), source: 'address' };
  return null;
}
// Persist the hours setting (Settings or Front Desk) as both profile.bizHours and Front Desk availability.
export async function writeHours(st, email, hours, clinicRow) {
  const f = cleanBizHours({ ...hours, set: true }) || fromWeek(hours);
  f.set = true;
  const c = clinicRow || parse((await st.get('as_clinic:' + email))?.v, null) || {};
  c.profile = { ...(c.profile || {}), bizHours: { set: true, week: f.week, start: f.start, end: f.end, days: f.days } };
  if (!clinicRow) await st.put('as_clinic:' + email, JSON.stringify(c), Date.now());
  const row = parse((await st.get('as_book:' + email))?.v, null) || {};
  await st.put('as_book:' + email, JSON.stringify({ ...row, start: f.start, end: f.end, days: f.days, week: f.week, hoursSet: true }), Date.now());
  return f;
}
// When a visitor names a day and time ("Saturday 11am"): is it inside the hours?
export function requestedSlot(text, hours, now = Date.now()) {
  const t = String(text || '');
  const dm = t.match(/\b(sun|mon|tue|wed|thu|fri|sat)[a-z]*\b/i);
  const tm = t.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)\b/i) || t.match(/\bat\s+(\d{1,2})(?::(\d{2}))?\b/i) || t.match(/\b(\d{1,2}):(\d{2})\b/);
  if (!dm && !tm) return null;
  const out = {};
  if (dm) {
    const di = dayIdx(dm[1]); out.day = FULL[di];
    const on = hours ? hoursOn(hours, di) : null;
    out.dayOpen = hours ? !!on : null;
    if (on) { out.opens = on.start; out.closes = on.end; }
  }
  if (tm) {
    const k = clock(tm[1], tm[2], tm[3]);
    if (k) {
      out.time = k;
      const on = hours ? (dm ? hoursOn(hours, dayIdx(dm[1])) : { start: hours.start, end: hours.end }) : null;
      out.timeOpen = on ? k >= on.start && k < on.end : (hours ? k >= hours.start && k < hours.end : null);
    }
  }
  return out;
}

// Front Desk hours changed: the Contact section of the owner's own sites follows (drafts get "unpublished changes").
export async function pushHoursToSites(st, email, hours) {
  const S = await import('./sites/store.js');
  const text = fmtHours(hours);
  for (const site of await S.listSites(st, email)) {
    if (site.profileMatch === false) continue;
    let changed = false;
    for (const pg of site.pages || []) for (const sec of pg.sections || []) if (sec.type === 'contact' && sec.props.hours !== text) { sec.props.hours = text; changed = true; }
    if (changed) { site.dirty = true; await S.writeSite(st, site); }
  }
}
// Publishing a site: never write this site's hours into the account. If this is the owner's own (matching) site
// and Contact has no hours yet, fill them from the account setting. A mismatched draft keeps its own hours.
export async function syncHoursOnPublish(st, email, site) {
  if (site.profileMatch === false) return;
  const contacts = []; for (const pg of site.pages || []) for (const sec of pg.sections || []) if (sec.type === 'contact') contacts.push(sec);
  if (!contacts.length) return;
  const own = contacts.map((c) => parseHours(c.props.hours)).find(Boolean);
  if (own) { for (const c of contacts) c.props.hours = fmtHours(own); return; }
  const acc = await resolveHours(st, email);
  if (acc) for (const c of contacts) c.props.hours = fmtHours(acc);
}
