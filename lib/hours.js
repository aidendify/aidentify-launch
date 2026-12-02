// Business hours: one source of truth (v2.19.3). Front Desk availability (as_book:<email>) holds them. When the owner
// has not set them there, the hours on the owner's published website (its Contact section) are used, and the other way
// round: a site's contact hours are saved into Front Desk availability on publish, and Front Desk changes flow back into
// the site's Contact section. The chat, booking times and the site therefore always agree. Never a made-up default for
// what the chat tells a visitor.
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
  const d = t.match(new RegExp(names + '\\s*(?:-|to|through|thru)\\s*' + names, 'i'));
  if (d) days = range(dayIdx(d[1]), dayIdx(d[2]));
  else if (/\b(daily|every ?day|7 days|all days)\b/i.test(t)) days = [0, 1, 2, 3, 4, 5, 6];
  else { const list = [...t.matchAll(new RegExp('\\b' + names + '\\b', 'gi'))].map((x) => dayIdx(x[1])); if (list.length) days = [...new Set(list)].sort(); }
  return { start, end, days };
}
const ampm = (s) => { const [h, m] = String(s).split(':').map(Number); return `${(h % 12) || 12}${m ? ':' + pad(m) : ''} ${h < 12 ? 'am' : 'pm'}`; };
export function fmtHours(b) {
  const days = [...new Set((b.days || []).map(Number))].sort();
  const run = days.length === 7 ? 'Every day' : days.length === 6 && !days.includes(0) ? 'Mon–Sat' : days.length === 5 && !days.includes(0) && !days.includes(6) ? 'Mon–Fri' : days.map((x) => DAYS[x][0].toUpperCase() + DAYS[x].slice(1)).join(', ');
  return `${run} ${ampm(b.start)} – ${ampm(b.end)}`;
}
const parse = (v, d) => { try { return v == null ? d : (JSON.parse(v) ?? d); } catch { return d; } };

// { start, end, days, source: 'frontdesk' | 'website' } or null when nobody has said what the hours are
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
  const row = parse((await st.get('as_book:' + email))?.v, null);
  if (ownerSetRow(row)) return { start: row.start, end: row.end, days: Array.isArray(row.days) && row.days.length ? row.days : [1, 2, 3, 4, 5, 6], source: 'frontdesk' };
  try {
    const S = await import('./sites/store.js');
    const sites = (await S.listSites(st, email)).filter((s) => s.profileMatch !== false);
    sites.sort((a, b) => (b.status === 'live') - (a.status === 'live') || (b.updatedAt || 0) - (a.updatedAt || 0));
    for (const s of sites) for (const pg of s.pages || []) for (const sec of pg.sections || []) if (sec.type === 'contact') { const h = parseHours(sec.props && sec.props.hours); if (h) return { ...h, source: 'website' }; }
  } catch { /* no sites */ }
  return null;
}
// When a visitor names a day and time ("Saturday 11am"): is it inside the hours?
export function requestedSlot(text, hours, now = Date.now()) {
  const t = String(text || '');
  const dm = t.match(/\b(sun|mon|tue|wed|thu|fri|sat)[a-z]*\b/i);
  const tm = t.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)\b/i) || t.match(/\bat\s+(\d{1,2})(?::(\d{2}))?\b/i) || t.match(/\b(\d{1,2}):(\d{2})\b/);
  if (!dm && !tm) return null;
  const out = {};
  if (dm) { out.day = FULL[dayIdx(dm[1])]; out.dayOpen = hours ? hours.days.includes(dayIdx(dm[1])) : null; }
  if (tm) { const k = clock(tm[1], tm[2], tm[3]); if (k) { out.time = k; out.timeOpen = hours ? k >= hours.start && k < hours.end : null; } }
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
// Publishing a site: its Contact hours become the Front Desk hours (when they can be read); with none written there,
// the Front Desk hours fill the Contact section. Returns what the site should show.
export async function syncHoursOnPublish(st, email, site) {
  if (site.profileMatch === false) return;
  const contacts = []; for (const pg of site.pages || []) for (const sec of pg.sections || []) if (sec.type === 'contact') contacts.push(sec);
  if (!contacts.length) return;
  const own = contacts.map((c) => parseHours(c.props.hours)).find(Boolean);
  const row = parse((await st.get('as_book:' + email))?.v, null) || {};
  if (own) {
    if (!row.hoursSet || row.start !== own.start || row.end !== own.end || JSON.stringify(row.days) !== JSON.stringify(own.days)) await st.put('as_book:' + email, JSON.stringify({ ...row, ...own, hoursSet: true }), Date.now());
    for (const c of contacts) c.props.hours = fmtHours(own);
  } else if (ownerSetRow(row)) {
    for (const c of contacts) c.props.hours = fmtHours({ start: row.start, end: row.end, days: row.days || [1, 2, 3, 4, 5, 6] });
  }
}
