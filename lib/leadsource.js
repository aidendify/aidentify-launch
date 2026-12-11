// LSR-1: the Lead Sourcing agent. Finds businesses that could become clients (for example "dental clinics" in "Pune") and reads each
// business's OWN public website for a phone number and an email. No AI call is made, so no AI credits are used.
//
//   search   web_search (lib/web.js) → result sites → home page + one contact page of each site (readRaw: public addresses only,
//            robots.txt honoured, 300 KB per page, 8 s per request) → phone and email → one row per business, with the page it came from
//   limits   per search (hard max 25) · searches a day · leads a month per user, by plan (lib/pricing.js SAAS_PLANS[].leads)
//   storage  as_lsrc:<email>  the last 20 searches and up to 500 found leads (server only)
//            as_lsq:<owner>   the monthly counter. <owner> is the wallet owner, so an agency's client workspaces share one counter
// Only leads that have a phone or an email count against the limit. Before a search starts, the server RESERVES the leads it may find
// (never more than what is left), and at the end it settles to the real number and gives the rest back, so two tabs, two client
// workspaces or a crash cannot overspend. Nothing here ever contacts a lead: "Add to CRM" files them as consent Unknown, and any
// outreach is a separate step that goes through the approval queue.
import crypto from 'node:crypto';
import { webSearch, readRaw, webOn } from './web.js';
import { mockOn } from './llm.js';
import { stripTags, findEmails, findPhones, isEmail } from './text.js';
import { creditsOn, readWallet, walletOwnerOf, monthOf } from './credits.js';
import { planById } from './pricing.js';
import { reach } from './tenancy.js';
import { csvCell } from './leads.js';

const env = (k, d = '') => String(process.env[k] ?? d).trim();
const posInt = (k, d) => { const v = Math.floor(Number(env(k))); return env(k) !== '' && Number.isFinite(v) && v > 0 ? v : d; };
const parse = (s, d) => { try { return s == null ? d : (JSON.parse(s) ?? d); } catch { return d; } };
const clip = (s, n) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n);
export const ROWS = 'as_lsrc:', QUOTA = 'as_lsq:';
export const MAX_PER_SEARCH = 25; // the hard ceiling; LEADSRC_MAX_PER_SEARCH can only lower it
export const CHOICES = [5, 10, 15, 25];

export const limits = () => ({
  perSearch: Math.min(MAX_PER_SEARCH, posInt('LEADSRC_MAX_PER_SEARCH', MAX_PER_SEARCH)),
  perDay: posInt('LEADSRC_PER_DAY', 10),
  flatMonthly: posInt('LEADSRC_MONTHLY', 200), // accounts whose AI credits are not enforced (self-hosted, own key)
  budgetMs: posInt('LEADSRC_BUDGET_MS', process.env.VERCEL ? 35000 : 45000), // a serverless request ends at 60 s: leave room for a page in flight
  maxPages: posInt('LEADSRC_MAX_PAGES', 30),
  keepJobs: 20, keepLeads: 500, holdMs: 10 * 60e3, runningMs: 120e3,
});
export const clampLimit = (n) => { const L = limits().perSearch, v = Math.floor(Number(n)); return Number.isFinite(v) && v > 0 ? Math.min(v, L) : Math.min(10, L); };

// ---------------------------------------------------------------- sites we never read
// Directories, marketplaces and social networks: their contact details are not the business's own, and their terms forbid scraping.
const BLOCK = ['linkedin.com', 'facebook.com', 'fb.com', 'instagram.com', 'twitter.com', 'x.com', 'youtube.com', 'youtu.be', 'tiktok.com', 'pinterest.com', 'snapchat.com', 'threads.net',
  'wikipedia.org', 'wikimedia.org', 'quora.com', 'reddit.com', 'medium.com', 'justdial.com', 'indiamart.com', 'tradeindia.com', 'exportersindia.com', 'sulekha.com', 'practo.com', 'lybrate.com',
  'yelp.com', 'yellowpages.com', 'yellowpages.in', 'tripadvisor.com', 'zomato.com', 'swiggy.com', 'clutch.co', 'goodfirms.co', 'crunchbase.com', 'glassdoor.com', 'indeed.com', 'naukri.com',
  'flipkart.com', 'olx.in', 'magicbricks.com', '99acres.com', 'housing.com', 'bing.com', 'duckduckgo.com', 'apple.com', 'facebook.net', 'whatsapp.com', 'wa.me', 't.me', 'bit.ly', 'maps.app.goo.gl', 'goo.gl'];
const BLOCK_RE = /(^|\.)(google|amazon|yahoo)\.[a-z.]{2,}$/;
export function blockedHost(host) {
  const h = String(host || '').toLowerCase().replace(/^www\./, '');
  if (!h || !h.includes('.')) return true;
  const extra = env('LEADSRC_BLOCK').toLowerCase().split(/[\s,]+/).filter(Boolean);
  return [...BLOCK, ...extra].some((d) => h === d || h.endsWith('.' + d)) || BLOCK_RE.test(h);
}
const hostOf = (u) => { try { return new URL(u).hostname.toLowerCase().replace(/^www\./, ''); } catch { return ''; } };

// ---------------------------------------------------------------- robots.txt
// The rules for "User-agent: *" only. The longest matching rule wins and Allow beats Disallow on a tie; no file means allowed.
// one robots.txt path rule against a path: "*" matches anything, a trailing "$" pins the end, otherwise it is a prefix match
function ruleMatches(rule, path) {
  const end = rule.endsWith('$'), parts = (end ? rule.slice(0, -1) : rule).split('*');
  let pos = 0;
  for (let i = 0; i < parts.length; i++) {
    const at = path.indexOf(parts[i], pos);
    if (at < 0 || (i === 0 && at !== 0)) return false;
    pos = at + parts[i].length;
  }
  return !end || pos === path.length;
}
export function robotsAllows(txt, path) {
  const rules = []; let agents = [], afterAgent = false, star = false;
  for (const raw of String(txt || '').split(String.fromCharCode(10))) {
    const line = raw.replace(/#.*$/, '').trim(); if (!line) continue;
    const i = line.indexOf(':'); if (i < 0) continue;
    const k = line.slice(0, i).trim().toLowerCase(), v = line.slice(i + 1).trim();
    if (k === 'user-agent') { if (!afterAgent) agents = []; agents.push(v.toLowerCase()); afterAgent = true; star = agents.includes('*'); continue; }
    afterAgent = false;
    if (star && (k === 'disallow' || k === 'allow') && v) rules.push({ allow: k === 'allow', p: v });
  }
  let best = null;
  for (const r of rules) {
    if (ruleMatches(r.p, path) && (!best || r.p.length > best.p.length || (r.p.length === best.p.length && r.allow))) best = r;
  }
  return !best || best.allow;
}

// ---------------------------------------------------------------- reading contact details out of a page
const cp = (n, d) => { try { return String.fromCodePoint(n); } catch { return d; } };
const ENT = { commat: '@', period: '.', amp: '&', lt: '<', gt: '>', quot: '"', nbsp: ' ', plus: '+', lpar: '(', rpar: ')', hyphen: '-', dash: '-' };
export const decodeEnt = (s) => String(s)
  .replace(/&#x([0-9a-f]+);/gi, (m, h) => cp(parseInt(h, 16), m)).replace(/&#(\d+);/g, (m, d) => cp(Number(d), m))
  .replace(/&([a-z]+);/gi, (m, k) => (Object.prototype.hasOwnProperty.call(ENT, k.toLowerCase()) ? ENT[k.toLowerCase()] : m));
// Cloudflare "email protection": one hex byte of key, then every address byte XORed with it
export function cfDecode(hex) {
  const h = String(hex || ''); if (h.length < 4 || h.length % 2 || !/^[0-9a-f]+$/i.test(h)) return '';
  const key = parseInt(h.slice(0, 2), 16); let out = '';
  for (let i = 2; i < h.length; i += 2) out += String.fromCharCode(parseInt(h.slice(i, i + 2), 16) ^ key);
  try { return decodeURIComponent(escape(out)); } catch { return out; }
}
const ASSET_TLD = new Set(['png', 'jpg', 'jpeg', 'gif', 'svg', 'webp', 'css', 'js', 'ico', 'woff', 'woff2', 'ttf', 'mp4', 'pdf', 'map']);
const PLACEHOLDER = /(^|\.)(example\.(com|org|net)|domain\.com|email\.com|yourdomain\.com|yoursite\.com|mysite\.com|sentry\.io|sentry-next\.wixpress\.com|wixpress\.com|sentry\.wixpress\.com)$/;
const FAKE_LOCAL = new Set(['name', 'yourname', 'your-name', 'youremail', 'your.email', 'email', 'user', 'username', 'test', 'john.doe', 'johndoe', 'example', 'someone', 'mail']);
export const FREEMAIL = new Set(['gmail.com', 'googlemail.com', 'yahoo.com', 'yahoo.in', 'yahoo.co.in', 'ymail.com', 'hotmail.com', 'outlook.com', 'live.com', 'rediffmail.com', 'rediff.com', 'aol.com', 'icloud.com', 'me.com', 'proton.me', 'protonmail.com', 'gmx.com', 'zoho.com']);
export function cleanEmail(raw) {
  let e = decodeEnt(String(raw || '')).trim().toLowerCase().replace(/^mailto:/, '').replace(/[\s.,;:)>\]]+$/, '').replace(/^[(<[]+/, '');
  if (!isEmail(e) || e.length > 200) return '';
  const [local, dom] = e.split('@'), tld = dom.split('.').pop();
  if (ASSET_TLD.has(tld) || PLACEHOLDER.test(dom) || FAKE_LOCAL.has(local) || /^[0-9a-f]{20,}$/.test(local) || /^(no-?reply|do-?not-?reply|donotreply)/.test(local)) return '';
  if (!/^[a-z]{2,}$/.test(tld)) return '';
  return e;
}
// A phone number kept only when it can be a real one, and always in the shape the CRM accepts (+<country><number>)
export function cleanPhone(raw, cc = '91') {
  let s = String(raw || '');
  try { s = decodeURIComponent(s); } catch { /* keep as is */ }
  s = decodeEnt(s).replace(/^tel:/i, '').split(/[;,?]|x\d|ext/i)[0].trim();
  if (/^(19|20)\d\d[\s.-]/.test(s)) return null; // "2024 - 2025"
  const plus = s.startsWith('+') || s.startsWith('00');
  let d = s.replace(/\D/g, ''); if (s.startsWith('00')) d = d.slice(2);
  if (d.length < 10 || d.length > 13 || /^(\d)\1+$/.test(d)) return null;
  if (!plus && /^1\d{9}$/.test(d)) return null; // looks like a timestamp, not a number
  let out;
  if (plus) out = '+' + d;
  else if (d.length === 10) out = '+' + cc + d;
  else if (d.length === 11 && d[0] === '0') out = '+' + cc + d.slice(1);
  else if (d.length === 12 && d.startsWith(cc)) out = '+' + d;
  else return null;
  if (out.startsWith('+91') && !/^\+91[2-9]\d{9}$/.test(out)) return null; // Indian numbers: 10 digits after +91, first digit 2-9
  return out.length <= 16 ? out : null;
}

const SKIP_BLOCKS = /<(script|style|noscript|svg|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;
const TYPE_OK = /Organization|Business|Store|Dentist|Physician|Clinic|Hospital|Salon|Restaurant|Hotel|School|Attorney|Agency|Contractor|Realty|Firm|Company|Gym|Service|Shop|Practice/i;
function walkLd(x, out, depth = 0) {
  if (!x || typeof x !== 'object' || depth > 6) return;
  if (Array.isArray(x)) { for (const v of x.slice(0, 40)) walkLd(v, out, depth + 1); return; }
  const t = [].concat(x['@type'] || []).join(' ');
  if (TYPE_OK.test(t) || x.telephone || x.email) out.push(x);
  for (const k of ['@graph', 'mainEntity', 'publisher', 'provider', 'contactPoint']) if (x[k]) walkLd(x[k], out, depth + 1);
}
const titleOf = (html) => decodeEnt(stripTags((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '', ' ')).replace(/\s+/g, ' ').trim();
const metaOf = (html, prop) => {
  const a = html.match(new RegExp('<meta[^>]+(?:property|name)=["\']' + prop + '["\'][^>]*content=["\']([^"\']+)', 'i')) || html.match(new RegExp('<meta[^>]+content=["\']([^"\']+)["\'][^>]*(?:property|name)=["\']' + prop + '["\']', 'i'));
  return a ? decodeEnt(a[1]).trim() : '';
};
const GENERIC = /^(home|homepage|welcome|welcome to|contact( us)?|about( us)?|index|official (web)?site)$/i;
export function nameFrom({ ld, html, host }) {
  const fromLd = ld.map((o) => clip(o.name, 120)).find(Boolean);
  if (fromLd) return fromLd;
  const site = clip(metaOf(html, 'og:site_name'), 120); if (site) return site;
  const parts = titleOf(html).split(/\s[|\-–—·•:]\s/).map((p) => p.trim()).filter((p) => p && !GENERIC.test(p));
  return clip(parts[0] || host, 120);
}

// → { name, emails, phones, jsonld, contactHref } for one page. Phones and emails from structured places (tel:, mailto:, JSON-LD,
// Cloudflare-hidden) come first, then the ones visible in the text.
export function extractContacts(html, pageUrl, { cc = '91' } = {}) {
  html = String(html || '');
  const host = hostOf(pageUrl), emails = [], phones = [];
  const addE = (r) => { const e = cleanEmail(r); if (e && !emails.includes(e)) emails.push(e); };
  const addP = (r) => { const p = cleanPhone(r, cc); if (p && !phones.some((x) => x.replace(/\D/g, '').slice(-10) === p.replace(/\D/g, '').slice(-10))) phones.push(p); };
  const ld = [];
  for (const m of html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) walkLd(parse(decodeEnt(m[1]).trim(), null), ld);
  for (const o of ld) { for (const t of [].concat(o.telephone || [])) addP(t); for (const m of [].concat(o.email || [])) addE(m); }
  for (const m of html.matchAll(/href=["']\s*mailto:([^"'?]+)/gi)) { try { addE(decodeURIComponent(m[1])); } catch { addE(m[1]); } }
  for (const m of html.matchAll(/data-cfemail=["']([0-9a-f]{6,})["']/gi)) addE(cfDecode(m[1]));
  for (const m of html.matchAll(/email-protection#([0-9a-f]{6,})/gi)) addE(cfDecode(m[1]));
  for (const m of html.matchAll(/href=["']\s*tel:([^"']+)/gi)) addP(m[1]);
  const text = decodeEnt(stripTags(html.replace(SKIP_BLOCKS, ' '), ' ')).replace(/\s+/g, ' ')
    .replace(/\s*[[(]\s*at\s*[\])]\s*/gi, '@').replace(/\s*[[(]\s*dot\s*[\])]\s*/gi, '.');
  for (const x of findEmails(text)) addE(x.email);
  for (const x of findPhones(text)) addP(text.slice(x.start, x.end));
  // the contact / about page of this same site, if the page links one
  let contactHref = '', best = 9;
  for (const m of html.matchAll(/<a\b[^>]*?\shref=["']([^"'#]+)["']/gi)) {
    let u; try { u = new URL(decodeEnt(m[1]), pageUrl); } catch { continue; }
    if (!/^https?:$/.test(u.protocol) || hostOf(u.href) !== host || u.href === pageUrl) continue;
    const rank = /contact|reach-us|get-in-touch|enquir/i.test(u.pathname) ? 0 : /about/i.test(u.pathname) ? 1 : 9;
    if (rank < best) { best = rank; contactHref = u.origin + u.pathname + u.search; }
  }
  return { name: nameFrom({ ld, html, host }), emails, phones, contactHref };
}

// the address on the site's own domain first, then any non-free-mail address, then the rest
export function pickEmail(emails, host) {
  const own = (e) => { const d = e.split('@')[1]; return d === host || d.endsWith('.' + host) || host.endsWith('.' + d); };
  return emails.find(own) || emails.find((e) => !FREEMAIL.has(e.split('@')[1])) || emails[0] || '';
}

// ---------------------------------------------------------------- the search
export const queriesFor = (what, where) => [`${what} ${where}`, `${what} ${where} contact us`, `${what} near ${where} phone email`].map((q) => q.replace(/\s+/g, ' ').trim());
const keysOf = (l) => [l.host ? 'd:' + l.host : '', ...(l.emails || []).map((e) => 'e:' + e), ...(l.phones || []).map((p) => 'p:' + p.replace(/\D/g, '').slice(-10))].filter(Boolean);

// deps: { search(query, n), readRaw(url, opts), now() } so the tests and LEADSRC_STUB plug in without touching the network.
// → { leads, pages, candidates, note } with note one of: reached_limit, no_more_sites, time_up, page_cap, search_empty, search_failed
export async function runSearch({ what, where = '', limit = 10, cc = '91', skip = () => false }, deps = {}) {
  const L = limits(), search = deps.search || webSearch, raw = deps.readRaw || readRaw, now = deps.now || Date.now;
  const cap = clampLimit(limit), deadline = now() + (deps.budgetMs || L.budgetMs), maxPages = deps.maxPages || L.maxPages;
  const cands = [], seenHost = new Set(); let searchError = '', answered = 0, pages = 0;
  for (const q of queriesFor(what, where)) {
    if (cands.length >= cap * 3 || now() > deadline) break;
    let res = [];
    try { res = await search(q, 10); answered++; } catch (e) { searchError = e.message; continue; }
    for (const r of res || []) {
      const h = hostOf(r.url);
      if (!h || seenHost.has(h) || blockedHost(h) || !/^https?:/i.test(r.url)) continue;
      seenHost.add(h); cands.push({ url: r.url, host: h, title: r.title || '' });
    }
  }
  if (!cands.length) return { leads: [], pages, candidates: 0, note: answered ? 'search_empty' : 'search_failed', error: searchError };

  const robots = new Map(); // host → robots.txt text ('' when none or unreadable)
  const allowed = async (origin, path) => {
    if (!robots.has(origin)) { try { const r = await raw(origin + '/robots.txt', { timeoutMs: 5000, maxBytes: 60_000 }); robots.set(origin, r.status === 200 ? r.body : ''); } catch { robots.set(origin, ''); } }
    return robotsAllows(robots.get(origin), path);
  };
  const get = async (url) => {
    const u = new URL(url);
    if (!(await allowed(u.origin, u.pathname + u.search))) return null;
    pages++; const r = await raw(url, { timeoutMs: 8000, maxBytes: 300_000 });
    return r.status === 200 && r.body ? { url, body: r.body } : null;
  };
  const visit = async (c) => {
    const origin = new URL(c.url).origin, home = await get(origin + '/'); if (!home) return null;
    let a = extractContacts(home.body, home.url, { cc }), emailAt = a.emails.length ? home.url : '', phoneAt = a.phones.length ? home.url : '';
    if ((!a.emails.length || !a.phones.length) && a.contactHref && pages < maxPages) {
      const page = await get(a.contactHref).catch(() => null);
      if (page) {
        const b = extractContacts(page.body, page.url, { cc });
        if (!a.emails.length && b.emails.length) emailAt = page.url;
        if (!a.phones.length && b.phones.length) phoneAt = page.url;
        a = { ...a, emails: [...a.emails, ...b.emails.filter((e) => !a.emails.includes(e))], phones: [...a.phones, ...b.phones.filter((p) => !a.phones.some((x) => x.replace(/\D/g, '').slice(-10) === p.replace(/\D/g, '').slice(-10)))] };
      }
    }
    if (!a.emails.length && !a.phones.length) return null;
    const email = pickEmail(a.emails, c.host);
    return { name: a.name || c.host, website: origin, host: c.host, email, emails: a.emails.slice(0, 3), phones: a.phones.slice(0, 3), phone: a.phones[0] || '',
      source: (email && emailAt) || phoneAt || home.url, flag: email && FREEMAIL.has(email.split('@')[1]) ? 'freemail' : '' };
  };

  const leads = []; let next = 0, timeUp = false, pageCap = false;
  const worker = async () => {
    for (;;) {
      if (leads.length >= cap) return;
      if (now() > deadline) { timeUp = true; return; }
      if (pages >= maxPages) { pageCap = true; return; }
      const c = cands[next++]; if (!c) return;
      let lead = null; try { lead = await visit(c); } catch { /* an unreachable site is skipped */ }
      if (!lead || leads.length >= cap) continue;
      const mine = keysOf(lead);
      if (skip(lead) || leads.some((x) => keysOf(x).some((k) => mine.includes(k)))) continue;
      leads.push(lead);
    }
  };
  await Promise.all(Array.from({ length: deps.concurrency || 2 }, worker));
  const note = leads.length >= cap ? 'reached_limit' : timeUp ? 'time_up' : pageCap ? 'page_cap' : 'no_more_sites';
  return { leads, pages, candidates: cands.length, note };
}
export const NOTES = {
  reached_limit: 'Found as many as you asked for.',
  no_more_sites: 'That is every site the search returned. Try wider wording or a nearby area.',
  time_up: 'The time limit for one search was reached. These are the leads found so far.',
  page_cap: 'The page limit for one search was reached. These are the leads found so far.',
  search_empty: 'The search engine returned nothing. It may be limiting requests: setting TAVILY_API_KEY on the server helps.',
  search_failed: 'The search engine could not be reached. Try again in a minute.',
};

// LEADSRC_STUB='{"results":[{"url":"https://a.test/","title":"A"}],"pages":{"https://a.test/":"<html>…"}}' replaces the web in tests.
// Honoured only with the mock AI, so a production server ignores it.
export function stubDeps() {
  const j = env('LEADSRC_STUB'); if (!j || !mockOn()) return null;
  const s = parse(j, null); if (!s) return null;
  return {
    search: async () => s.results || [],
    readRaw: async (url) => { const b = (s.pages || {})[url]; return b == null ? { status: 404, type: '', body: '', url } : { status: 200, type: 'text/html', body: String(b), url }; },
    budgetMs: s.budgetMs, maxPages: s.maxPages,
  };
}
const depsNow = () => stubDeps() || {};

// ---------------------------------------------------------------- the monthly quota (one row per wallet owner)
class LeadSrcError extends Error { constructor(status, code, message, extra) { super(message); this.leadsrc = true; this.status = status; this.code = code; this.extra = extra || null; } }
const tz = () => env('APP_TIMEZONE', 'Asia/Kolkata');
const dayOf = (t = Date.now()) => new Intl.DateTimeFormat('en-CA', { timeZone: tz(), year: 'numeric', month: '2-digit', day: '2-digit' }).format(t);
const resetLabel = (month) => { const [y, m] = month.split('-').map(Number), d = new Date(Date.UTC(y, m, 1)); return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(d); };
const queues = new Map(); // one change at a time per wallet owner, in this process; st.update guards other processes
const inQueue = (key, fn) => {
  const run = (queues.get(key) || Promise.resolve()).catch(() => {}).then(fn);
  const tail = run.catch(() => {}); queues.set(key, tail); tail.then(() => { if (queues.get(key) === tail) queues.delete(key); });
  return run;
};
const freshQuota = (now) => ({ v: 1, month: monthOf(now), used: 0, trial: { used: 0 }, day: dayOf(now), searches: 0, held: {} });
function settleQuota(x, now) {
  x = x && typeof x === 'object' ? x : freshQuota(now);
  x.trial = x.trial || { used: 0 }; x.held = x.held && typeof x.held === 'object' ? x.held : {};
  if (x.month !== monthOf(now)) { x.month = monthOf(now); x.used = 0; } // a new month: the allowance refills, the free trial does not
  if (x.day !== dayOf(now)) { x.day = dayOf(now); x.searches = 0; }
  for (const [id, h] of Object.entries(x.held)) if (!h || now - (h.at || 0) > limits().holdMs) delete x.held[id];
  return x;
}
export async function allowanceOf(st, owner) {
  if (!creditsOn()) return { plan: null, trial: 0, monthly: limits().flatMonthly };
  const w = await readWallet(st, owner), p = planById(w.plan) || planById('free');
  return { plan: p.id, trial: p.leads.trial, monthly: p.leads.monthly };
}
function leftOf(x, a) {
  const held = Object.values(x.held).reduce((s, h) => s + (h.n || 0), 0);
  const trial = Math.max(0, a.trial - x.trial.used), monthly = Math.max(0, a.monthly - x.used);
  return { trial, monthly, held, total: Math.max(0, trial + monthly - held) };
}
export async function quotaView(st, email, now = Date.now()) {
  const owner = await walletOwnerOf(st, email); st = await reach(st, owner, 'agency lead quota'); // TEN-1: a client's quota is its agency's
  const a = await allowanceOf(st, owner), L = limits();
  const x = settleQuota(parse((await st.get(QUOTA + owner))?.v, null), now), l = leftOf(x, a);
  const v = { plan: a.plan, perSearch: L.perSearch, choices: CHOICES.filter((n) => n <= L.perSearch),
    perDay: { limit: L.perDay, used: x.searches, left: Math.max(0, L.perDay - x.searches) },
    monthly: { limit: a.monthly, used: x.used, left: l.monthly, resetsOn: a.monthly ? resetLabel(x.month) : null },
    trial: { limit: a.trial, used: Math.min(a.trial, x.trial.used), left: l.trial },
    left: l.total, state: l.total > 0 ? 'ok' : 'exhausted' };
  if (v.state === 'exhausted') v.message = a.plan === 'free' ? 'You have used your free lead trial. Upgrade to keep finding leads.' : `Monthly lead limit reached (${a.monthly}). It resets on ${resetLabel(x.month)}.`;
  return v;
}
// reserves up to `want` leads for one search (never more than are left) and counts the search; throws when none can run
export async function reserve(st, email, want, jobId, now = Date.now()) {
  const owner = await walletOwnerOf(st, email); st = await reach(st, owner, 'agency lead quota'); // TEN-1: a client's quota is its agency's
  const a = await allowanceOf(st, owner), L = limits();
  let hold = 0;
  await inQueue('q:' + owner, () => st.update(QUOTA + owner, (cur) => {
    const x = settleQuota(parse(cur, null), now), l = leftOf(x, a);
    if (x.searches >= L.perDay) throw new LeadSrcError(429, 'daily_limit', `Daily search limit reached (${L.perDay} searches a day). It resets at midnight.`);
    if (l.total <= 0) throw new LeadSrcError(402, 'lead_limit', a.plan === 'free' ? 'You have used your free lead trial. Upgrade to keep finding leads.' : `Monthly lead limit reached (${a.monthly}). It resets on ${resetLabel(x.month)}.`, { plan: a.plan });
    hold = Math.min(Math.max(1, want), l.total); x.held[jobId] = { n: hold, at: now }; x.searches++;
    return JSON.stringify(x);
  }));
  return { hold, owner };
}
// replaces the reservation with what the search really kept: trial leads first, then the month's
export async function settle(st, owner, jobId, kept, now = Date.now()) {
  st = await reach(st, owner, 'agency lead quota');
  const a = await allowanceOf(st, owner);
  await inQueue('q:' + owner, () => st.update(QUOTA + owner, (cur) => {
    const x = settleQuota(parse(cur, null), now); delete x.held[jobId];
    let n = Math.max(0, Math.floor(kept)); const t = Math.min(n, Math.max(0, a.trial - x.trial.used)); x.trial.used += t; n -= t; x.used += n;
    return JSON.stringify(x);
  }));
}

// ---------------------------------------------------------------- stored results
const newRow = () => ({ v: 1, running: null, jobs: [], leads: [] });
const readRow = async (st, email) => { const r = parse((await st.get(ROWS + email))?.v, null); return r && typeof r === 'object' ? { ...newRow(), ...r, jobs: r.jobs || [], leads: r.leads || [] } : newRow(); };
const rowUpdate = (st, email, fn) => inQueue('r:' + email, () => st.update(ROWS + email, (cur) => { const r = { ...newRow(), ...(parse(cur, null) || {}) }; r.jobs = r.jobs || []; r.leads = r.leads || []; fn(r); return JSON.stringify(r); }));
const rid = (p) => p + crypto.randomBytes(5).toString('hex');

// phones and emails already in the CRM, so a lead the owner already has is not found again
async function crmKeys(st, email) {
  const d = parse((await st.get('as_data:' + email))?.v, null) || {}, set = new Set();
  const crm = (d.agents || []).find((a) => a && a.kind === 'crm');
  for (const l of (crm && crm.db && crm.db.lead) || []) {
    if (l.email) set.add('e:' + String(l.email).toLowerCase());
    if (l.phone) set.add('p:' + String(l.phone).replace(/\D/g, '').slice(-10));
  }
  return set;
}

// Starts one search. → { job, done } where `done` resolves to the finished job. Throws LeadSrcError (402/429/409/400/503).
export async function startSearch({ st, email, what, where = '', limit, cc }, deps) {
  what = clip(what, 120); where = clip(where, 80);
  if (what.length < 3) throw new LeadSrcError(400, 'bad_search', 'Say what kind of business to look for, for example "dental clinics".');
  if (!deps && !webOn()) throw new LeadSrcError(503, 'web_off', 'Web search is turned off on this server (WEB_SEARCH=off).');
  deps = deps || depsNow();
  const want = clampLimit(limit), id = rid('js_'), now = Date.now(), L = limits();
  await rowUpdate(st, email, (r) => {
    if (r.running && now - r.running.at < L.runningMs) throw new LeadSrcError(409, 'search_running', 'A search is already running. Wait for it to finish.');
    r.running = { id, at: now };
  });
  let owner, hold;
  try { ({ hold, owner } = await reserve(st, email, want, id, now)); }
  catch (e) { await rowUpdate(st, email, (r) => { if (r.running && r.running.id === id) r.running = null; }).catch(() => {}); throw e; }
  const job = { id, what, where, limit: want, reserved: hold, status: 'running', at: now, found: 0, pages: 0, note: '' };
  await rowUpdate(st, email, (r) => { r.jobs.unshift(job); r.jobs = r.jobs.slice(0, L.keepJobs); });
  const done = (async () => {
    let res = { leads: [], pages: 0, note: 'search_failed' }, status = 'done', error = '';
    try {
      const have = await crmKeys(st, email), before = await readRow(st, email);
      for (const l of before.leads) for (const k of keysOf(l)) have.add(k);
      res = await runSearch({ what, where, limit: Math.min(want, hold), cc: cc || env('LEADSRC_COUNTRY_CODE', '91'), skip: (l) => keysOf(l).some((k) => have.has(k)) }, deps);
    } catch (e) { status = 'error'; error = clip(e.message, 200); }
    const leads = res.leads.slice(0, hold).map((l) => ({ id: rid('ls_'), job: id, at: Date.now(), name: l.name, website: l.website, host: l.host, email: l.email, emails: l.emails, phone: l.phone, phones: l.phones, source: l.source, flag: l.flag }));
    try {
      await rowUpdate(st, email, (r) => {
        const j = r.jobs.find((x) => x.id === id);
        if (j) Object.assign(j, { status, found: leads.length, pages: res.pages, note: status === 'error' ? 'error' : res.note, error, endedAt: Date.now() });
        r.leads = [...leads, ...r.leads];
        if (r.leads.length > L.keepLeads) { // oldest dismissed or already-added ones go first, then the oldest
          const rank = (l) => (l.dismissed ? 0 : l.added ? 1 : 2);
          const drop = r.leads.map((l, i) => ({ l, i })).sort((a, b) => rank(a.l) - rank(b.l) || b.i - a.i).slice(0, r.leads.length - L.keepLeads).map((x) => x.l);
          r.leads = r.leads.filter((l) => !drop.includes(l));
        }
      });
    } finally {
      // the counter is settled before the "running" claim is released, so a page that sees the search end also sees the final count
      await settle(st, owner, id, leads.length).catch((e) => console.error('LeadSrc settle:', e.message));
      await rowUpdate(st, email, (r) => { if (r.running && r.running.id === id) r.running = null; }).catch((e) => console.error('LeadSrc release:', e.message));
    }
    return { ...job, status, found: leads.length, pages: res.pages, note: status === 'error' ? 'error' : res.note, error, leads };
  })();
  done.catch(() => {});
  return { job, done };
}

// Chief's tool: runs a search to the end and answers in a few lines. It reads the web and stores leads; it contacts nobody.
export async function chiefSearch({ st, email, input }, deps) {
  try {
    // in a chat turn the whole request, model calls included, must end in 50 s on a serverless host: keep the search short there
    const base = deps || stubDeps() || {}, d = process.env.VERCEL ? { ...base, budgetMs: Math.min(base.budgetMs || 20000, 20000) } : base;
    const { job, done } = await startSearch({ st, email, what: input.what, where: input.where, limit: input.limit }, d);
    const r = await done, q = await quotaView(st, email);
    const lines = r.leads.map((l, i) => `${i + 1}. ${l.name} · ${[l.email, l.phone].filter(Boolean).join(' · ')} · ${l.website}`);
    return `Lead search "${job.what}${job.where ? ' in ' + job.where : ''}": ${r.leads.length} lead${r.leads.length === 1 ? '' : 's'} found (limit ${job.limit}). ${r.status === 'error' ? 'The search failed: ' + r.error : NOTES[r.note] || ''}\n${lines.join('\n')}\nThey are saved in the Lead sourcing tab, where the user can add them to the CRM. Nothing was sent to anyone. ${q.left} lead${q.left === 1 ? '' : 's'} left this month.`;
  } catch (e) { if (e && e.leadsrc) return 'Lead search not started: ' + e.message; throw e; }
}

// ---------------------------------------------------------------- routes (/api/leadsrc…)
const leadView = (l) => ({ id: l.id, name: l.name, website: l.website, email: l.email || '', emails: l.emails || [], phone: l.phone || '', phones: l.phones || [], source: l.source, flag: l.flag || '', at: l.at, job: l.job, added: l.added || null, dismissed: !!l.dismissed });
export async function leadsrcRoutes({ method, pathname, query, b, st, email, HttpError }) {
  const m = pathname.match(/^\/api\/leadsrc(?:\/(search|add|dismiss|csv))?\/?$/); if (!m) return undefined;
  const what = m[1] || '', wrap = async (fn) => { try { return await fn(); } catch (e) { if (e && e.leadsrc) throw new HttpError(e.status, e.code, e.message, e.extra); throw e; } };
  const ids = () => (Array.isArray(b.ids) ? b.ids : []).map(String).slice(0, 100);
  if (!what && method === 'GET') {
    const r = await readRow(st, email), now = Date.now(), live = r.running && now - r.running.at < limits().runningMs;
    return { leads: r.leads.filter((l) => !l.dismissed).slice(0, limits().keepLeads).map(leadView), running: !!live,
      jobs: r.jobs.map((j) => ({ ...j, status: j.status === 'running' && !(live && r.running.id === j.id) ? 'stopped' : j.status, noteText: NOTES[j.note] || '' })),
      quota: await quotaView(st, email) };
  }
  if (what === 'search' && method === 'POST') return wrap(async () => {
    const { job, done } = await startSearch({ st, email, what: b.what, where: b.where, limit: b.limit });
    // a serverless host freezes the function once it has answered, so there the request stays open until the search ends
    if (process.env.VERCEL) await done;
    return { job, running: !process.env.VERCEL, quota: await quotaView(st, email) };
  });
  if (what === 'dismiss' && method === 'POST') {
    const want = new Set(ids()); let n = 0;
    await rowUpdate(st, email, (r) => { for (const l of r.leads) if (want.has(l.id) && !l.dismissed) { l.dismissed = true; n++; } });
    return { dismissed: n };
  }
  if (what === 'add' && method === 'POST') {
    const { leadRoutes } = await import('./leads.js'), { withDataLock } = await import('./backend.js');
    const want = new Set(ids()), r = await readRow(st, email), out = { added: 0, duplicates: 0, failed: [], stopped: '' }, mark = {};
    for (const l of r.leads.filter((x) => want.has(x.id) && !x.dismissed && !x.added)) {
      const notes = [`Found by Lead Sourcing on ${new Date(l.at).toISOString().slice(0, 10)}. Source: ${l.source}.`, l.emails && l.emails.length > 1 ? 'Other emails: ' + l.emails.filter((e) => e !== l.email).join(', ') + '.' : '',
        l.phones && l.phones.length > 1 ? 'Other phones: ' + l.phones.slice(1).join(', ') + '.' : '', 'Public business contact, consent unknown: check local rules before messaging and honour any opt-out.'].filter(Boolean).join(' ');
      const body = { first_name: clip(l.name, 80), company: clip(l.name, 120), ...(l.email ? { email: l.email } : {}), ...(l.phone ? { phone: l.phone } : {}), source: 'Cold outreach', consent: 'Unknown', tags: ['sourced'], notes, no_events: true };
      try {
        const res = await leadRoutes({ method: 'POST', pathname: '/api/leads', query: new URLSearchParams(), b: body, st, email, withDataLock, HttpError });
        out.added++; mark[l.id] = res.lead.id;
      } catch (e) {
        if (e && e.status === 409) { out.duplicates++; mark[l.id] = -1; }
        else if (e && e.status === 402) { out.stopped = e.message; break; }
        else out.failed.push({ id: l.id, error: clip(e && e.message, 160) });
      }
    }
    if (Object.keys(mark).length) await rowUpdate(st, email, (x) => { for (const l of x.leads) if (mark[l.id] != null) l.added = mark[l.id]; });
    return out;
  }
  if (what === 'csv' && method === 'GET') {
    const r = await readRow(st, email), head = ['Name', 'Website', 'Email', 'Other emails', 'Phone', 'Other phones', 'Source page', 'Note', 'Found', 'Status'];
    const lines = [head.map(csvCell).join(','), ...r.leads.map((l) => [l.name, l.website, l.email, (l.emails || []).filter((e) => e !== l.email).join('; '), l.phone, (l.phones || []).slice(1).join('; '), l.source,
      l.flag === 'freemail' ? 'Personal-type email address' : '', new Date(l.at).toISOString().slice(0, 10), l.dismissed ? 'Dismissed' : l.added ? 'In CRM' : 'New'].map(csvCell).join(','))];
    return { __bytes: Buffer.from('﻿' + lines.join('\r\n') + '\r\n', 'utf8'), __type: 'text/csv; charset=utf-8', __name: 'sourced-leads.csv' };
  }
  throw new HttpError(405, 'method_not_allowed', 'Use GET /api/leadsrc, or POST /api/leadsrc/search, /add or /dismiss, or GET /api/leadsrc/csv.');
}
