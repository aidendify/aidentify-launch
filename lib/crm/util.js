// Shared helpers: input validation, normalisation of handles, IST dates.
export class CrmError extends Error { constructor(status, code, message, extra) { super(message || code); this.status = status; this.code = code; this.extra = extra || null; } }
export const bad = (msg, extra) => new CrmError(400, 'invalid', msg, extra);
export const notFound = (what = 'Record') => new CrmError(404, 'not_found', what + ' not found.');

export const IST_MIN = 330;
export const istDay = (d = new Date()) => new Date(new Date(d).getTime() + IST_MIN * 60e3).toISOString().slice(0, 10);
export const istDayStart = (day) => new Date(Date.parse(day + 'T00:00:00Z') - IST_MIN * 60e3);

export function str(v, max, name, { required = false } = {}) {
  if (v == null || v === '') { if (required) throw bad(`${name} is required.`); return undefined; }
  if (typeof v !== 'string' && typeof v !== 'number') throw bad(`${name} must be text.`);
  const s = String(v).trim();
  if (required && !s) throw bad(`${name} is required.`);
  if (s.length > max) throw bad(`${name} is too long (max ${max} characters).`);
  return s;
}
export function int(v, name, { min = 1, max = Number.MAX_SAFE_INTEGER } = {}) {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw bad(`${name} must be a whole number${min === 1 ? ' (an id)' : ''}.`);
  return n;
}
export function pick(v, list, name) {
  if (v == null || v === '') return undefined;
  const hit = list.find((x) => x.toLowerCase() === String(v).trim().toLowerCase());
  if (!hit) throw bad(`${name} must be one of: ${list.join(', ')}.`);
  return hit;
}
export function dateIso(v, name) {
  if (v == null || v === '') return undefined;
  const t = Date.parse(v); if (!Number.isFinite(t)) throw bad(`${name} must be a date, e.g. 2026-11-21 or 2026-11-21T10:00:00+05:30.`);
  return new Date(t).toISOString();
}
export const obj = (b) => { if (!b || typeof b !== 'object' || Array.isArray(b)) throw bad('Send a JSON object.'); return b; };

export const HANDLE_KINDS = ['email', 'phone', 'whatsapp', 'instagram', 'facebook', 'linkedin', 'x', 'website'];
export const VALIDITY = ['unknown', 'verified', 'guessed', 'bounced', 'bad', 'cant_message'];
export const digits = (s) => String(s || '').replace(/\D/g, '');
export const cleanPhoneText = (s) => String(s ?? '').trim().replace(/^(\+?[\d\s-]{6,})\.0+$/, '$1'); // spreadsheet number cells arrive as 917799888879.0
export function normPhone(s) {
  let d = digits(cleanPhoneText(s)); if (!d) return '';
  if (d.length === 10) d = '91' + d; // Indian mobile without country code
  if (d.startsWith('0') && d.length === 11) d = '91' + d.slice(1);
  return d.length >= 8 && d.length <= 15 ? d : '';
}
export function domainOf(u) {
  const s = String(u || '').trim().toLowerCase(); if (!s) return '';
  try { return new URL(/^https?:\/\//.test(s) ? s : 'https://' + s).hostname.replace(/^www\./, ''); } catch { return ''; }
}
const SOCIAL_HOST = { instagram: /(^|\.)instagram\.com$/, facebook: /(^|\.)(facebook\.com|fb\.com)$/, linkedin: /(^|\.)linkedin\.com$/, x: /(^|\.)(x\.com|twitter\.com)$/ };
export function normHandle(kind, value) {
  const v = String(value || '').trim();
  if (!v) return '';
  if (kind === 'email') { const e = v.toLowerCase(); return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e) && e.length <= 200 ? e : ''; }
  if (kind === 'phone' || kind === 'whatsapp') return normPhone(v);
  if (kind === 'website') return domainOf(v);
  if (kind in SOCIAL_HOST) {
    if (/^@?[A-Za-z0-9_.-]{1,80}$/.test(v)) return v.replace(/^@/, '').toLowerCase();
    try {
      const u = new URL(/^https?:\/\//i.test(v) ? v : 'https://' + v);
      if (!SOCIAL_HOST[kind].test(u.hostname.toLowerCase())) return '';
      const parts = u.pathname.split('/').filter(Boolean);
      if (!parts.length) return '';
      if (kind === 'linkedin') return parts.slice(0, 2).join('/').toLowerCase();
      if (kind === 'facebook' && parts[0] === 'profile.php') return 'id:' + (u.searchParams.get('id') || '');
      if (kind === 'facebook' && ['p', 'people', 'pages', 'pg'].includes(parts[0].toLowerCase()) && parts[1]) return (parts[0].toLowerCase() === 'p' || parts[0].toLowerCase() === 'pg' ? parts[1] : parts.slice(1).join('/')).toLowerCase();
      return parts[0].replace(/^@/, '').toLowerCase();
    } catch { return ''; }
  }
  return '';
}
export const KIND_LABEL = { instagram: 'Instagram', facebook: 'Facebook', linkedin: 'LinkedIn', x: 'X', email: 'Email', whatsapp: 'WhatsApp', phone: 'Phone', website: 'Website' };
export const csvCell = (v) => { const s = v == null ? '' : String(v); return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
export function parseCsv(text) {
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; continue; }
    if (ch === '"') q = true; else if (ch === ',') { row.push(cell); cell = ''; } else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
