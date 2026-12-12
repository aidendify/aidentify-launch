// Web access for agents, with no key needed: web_search (Tavily when TAVILY_API_KEY is set, otherwise DuckDuckGo's
// HTML results page) and read_webpage (fetch a page and keep its readable text). WEB_SEARCH=off turns both off.
import dns from 'node:dns/promises';
import net from 'node:net';
import { stripTags } from './text.js';

const env = (k, d = '') => (process.env[k] ?? d).toString().trim();
const clip = (s, n) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36 AaaS';
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', deg: '°', rsquo: "'", lsquo: "'", rdquo: '"', ldquo: '"', mdash: '—', ndash: '–' };
function ent(s) {
  return String(s).replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, body) => {
    if (body[0] === '#') {
      const n = body[1] === 'x' || body[1] === 'X' ? Number.parseInt(body.slice(2), 16) : Number.parseInt(body.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : m;
    }
    const k = body.toLowerCase();
    return Object.prototype.hasOwnProperty.call(NAMED, k) ? NAMED[k] : m;
  });
}
const between = (s, a, b) => { const i = s.indexOf(a), j = i < 0 ? -1 : s.indexOf(b, i + a.length); return j < 0 ? '' : s.slice(i + a.length, j); };
const strip = (h) => ent(stripTags(h, ' '));
export const webOn = () => env('WEB_SEARCH').toLowerCase() !== 'off';

function ipv4Private(ip) {
  const p = ip.split('.').map((n) => Number(n));
  if (p.length !== 4 || p.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return true;
  const [a, b] = p;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a >= 224) return true;
  return false;
}
function ipPrivate(ip) {
  const s = String(ip || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (s.includes(':')) {
    if (s === '::1' || s === '::') return true;
    if (s.startsWith('fe80') || s.startsWith('fc') || s.startsWith('fd')) return true;
    const mapped = s.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    return mapped ? ipv4Private(mapped[1]) : false;
  }
  return ipv4Private(s);
}
const BAD_HOST = /^(localhost|.*\.local|.*\.internal|metadata\.google\.internal|metadata)$/i;

// Refuse private, link-local and loopback targets. Used by page reading and the agent browser.
export async function assertPublicHttpUrl(raw) {
  let u;
  try { u = new URL(String(raw || '').trim()); } catch { throw new Error('Give a full http(s) link.'); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('Only http and https links are allowed.');
  if (u.username || u.password) throw new Error('Links with a username or password are not allowed.');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (!host || BAD_HOST.test(host)) throw new Error('That address is not allowed.');
  const ips = net.isIP(host) ? [host] : (await dns.lookup(host, { all: true }).catch(() => [])).map((x) => x.address);
  if (!ips.length) throw new Error('Could not look up that address.');
  if (ips.some(ipPrivate)) throw new Error('Private and internal addresses are not allowed.');
  return u;
}

// Web search, first provider that answers wins: Tavily (TAVILY_API_KEY) → OpenRouter web search with the app's own
// OPENROUTER_API_KEY (the "web" plugin: real pages with url citations, its extra cost logged as usage of this request)
// → DuckDuckGo HTML (often refused from cloud hosts). Throws only when every provider failed, so the gateway can
// leave a request whose searches all failed uncharged (lib/gateway.js).
export async function webSearch(query, n = 6) {
  query = String(query || '').trim().slice(0, 300); if (!query) return [];
  const errs = [];
  if (env('TAVILY_API_KEY')) { try { return await tavilySearch(query, n); } catch (e) { errs.push(e.message); } }
  if (env('OPENROUTER_API_KEY') && env('WEB_SEARCH_OPENROUTER') !== 'off') { try { const r = await openrouterSearch(query, n); if (r.length) return r; errs.push('OpenRouter web search found nothing'); } catch (e) { errs.push(e.message); } }
  try { const r = await ddgSearch(query, n); if (r.length || !errs.length) return r; errs.push('DuckDuckGo found nothing'); } catch (e) { errs.push(e.message); }
  throw new Error(errs.join('; '));
}
async function tavilySearch(query, n) {
  const r = await fetch('https://api.tavily.com/search', { method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(15000), body: JSON.stringify({ api_key: env('TAVILY_API_KEY'), query, max_results: n }) });
  if (!r.ok) throw new Error('web search answered ' + r.status + (r.status === 401 || r.status === 403 ? ' (the Tavily key was refused)' : r.status === 429 || r.status === 432 ? ' (the Tavily plan limit was reached)' : ''));
  const j = await r.json().catch(() => ({}));
  return (j.results || []).map((x) => ({ title: clip(x.title, 160), url: x.url, text: clip(x.content, 900) }));
}
// OpenRouter's web plugin: a small model reads the live results and every source comes back as a url_citation annotation.
export async function openrouterSearch(query, n = 6) {
  const base = (env('OPENROUTER_BASE_URL') || 'https://openrouter.ai/api/v1').replace(/\/+$/, '');
  const model = env('OPENROUTER_WEB_MODEL', 'openai/gpt-4o-mini');
  const r = await fetch(base + '/chat/completions', { method: 'POST', signal: AbortSignal.timeout(45000),
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + env('OPENROUTER_API_KEY'), 'x-title': 'AIdentify web research' },
    body: JSON.stringify({ model, max_tokens: 700, usage: { include: true }, plugins: [{ id: 'web', max_results: Math.min(Math.max(n, 1), 8) }],
      messages: [{ role: 'user', content: 'Search the web for: ' + query + '\nList the most relevant sources. For each, give one or two factual sentences from that page. Cite every source.' }] }) });
  if (!r.ok) throw new Error('OpenRouter web search answered ' + r.status + (r.status === 401 || r.status === 403 ? ' (the OpenRouter key was refused)' : r.status === 402 ? ' (the OpenRouter account is out of credit)' : ''));
  const j = await r.json().catch(() => ({}));
  const msg = (j.choices && j.choices[0] && j.choices[0].message) || {}, text = String(msg.content || '');
  const u = j.usage || {};
  try { const { noteUsage } = await import('./llm.js'); noteUsage({ model: 'openrouter-web:' + model, in: u.prompt_tokens || 0, out: u.completion_tokens || 0, costUsd: Number(u.cost) || 0, meta: { agent: 'web_search' } }); } catch { /* logging never blocks a search */ }
  const out = [], seen = new Set();
  for (const a of msg.annotations || []) {
    const c = a && a.type === 'url_citation' && a.url_citation; if (!c || !/^https?:\/\//.test(c.url || '') || seen.has(c.url)) continue;
    seen.add(c.url);
    const near = typeof c.start_index === 'number' ? text.slice(Math.max(0, c.start_index - 300), c.end_index || c.start_index) : '';
    out.push({ title: clip(strip(c.title || c.url), 160), url: c.url, text: clip(strip(c.content || near.replace(/\[[^\]]*\]\([^)]*\)/g, '') || ''), 900) });
    if (out.length >= n) break;
  }
  return out;
}
async function ddgSearch(query, n) {
  const base = env('WEB_SEARCH_URL', 'https://html.duckduckgo.com/html/');
  const r = await fetch(base, { method: 'POST', signal: AbortSignal.timeout(15000), headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': UA, accept: 'text/html' }, body: new URLSearchParams({ q: query, kl: 'wt-wt' }) });
  if (!r.ok) throw new Error('web search answered ' + r.status);
  const html = await r.text(), out = [];
  const parts = html.split(/<a[^>]+class="[^"]*result__a[^"]*"/).slice(1);
  for (const part of parts) {
    if (out.length >= n) break;
    const href = (part.match(/href="([^"]+)"/) || [])[1] || '', title = between(part, '>', '</a>');
    const snip = (part.match(/class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/(?:a|div|td)>/) || [])[1] || '';
    let url = ent(href);
    const ud = url.match(/[?&]uddg=([^&]+)/); if (ud) url = decodeURIComponent(ud[1]);
    if (url.startsWith('//')) url = 'https:' + url;
    if (!/^https?:\/\//.test(url) || /duckduckgo\.com\/y\.js/.test(url)) continue;
    out.push({ title: clip(strip(title), 160), url, text: clip(strip(snip), 600) });
  }
  return out;
}

async function fetchPublic(url, maxRedirects = 3, timeoutMs = 20000) {
  let current = String(url || '').trim();
  for (let hop = 0; hop <= maxRedirects; hop++) {
    await assertPublicHttpUrl(current);
    const r = await fetch(current, { redirect: 'manual', signal: AbortSignal.timeout(timeoutMs), headers: { 'user-agent': UA, accept: 'text/html,text/plain,application/json;q=0.9,*/*;q=0.5' } });
    if (r.status >= 300 && r.status < 400) {
      const loc = r.headers.get('location');
      if (!loc) throw new Error('The page redirected without a destination.');
      current = new URL(loc, current).toString();
      continue;
    }
    return r;
  }
  throw new Error('Too many redirects.');
}

export async function readPage(url, max = 8000) {
  const r = await fetchPublic(url);
  if (!r.ok) throw new Error('The page answered ' + r.status);
  const type = r.headers.get('content-type') || '', raw = (await r.text()).slice(0, 2_000_000);
  if (!/html|xml/.test(type)) return { title: url, text: clip(raw, max) };
  const title = clip(strip((raw.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || url), 200);
  let body = (raw.match(/<(main|article)[^>]*>([\s\S]*?)<\/\1>/i) || [])[2] || raw;
  body = body.replace(/<(script|style|noscript|svg|nav|footer|header|form|iframe)[^>]*>[\s\S]*?<\/\1>/gi, ' ').replace(/<br\s*\/?>|<\/(p|div|li|h\d|tr)>/gi, '\n');
  return { title, text: strip(body).replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim().slice(0, max) };
}

// LSR-1: the raw HTML (or text) of one public page, for pulling contact details out of it. Unlike readPage it keeps the header,
// footer and nav (where phone numbers and emails usually sit) and stops reading at maxBytes. Every redirect hop is re-checked
// by the same public-address guard as readPage. Returns { status, type, body, url }; never throws on a non-200 answer.
export async function readRaw(url, { timeoutMs = 8000, maxBytes = 300_000 } = {}) {
  const r = await fetchPublic(url, 3, timeoutMs);
  const type = r.headers.get('content-type') || '';
  let body = '';
  if (r.body && r.status === 200 && /html|xml|text|json/.test(type || 'text/html')) {
    const reader = r.body.getReader(), dec = new TextDecoder('utf-8', { fatal: false });
    let got = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      got += value.length; body += dec.decode(value, { stream: true });
      if (got >= maxBytes) { await reader.cancel().catch(() => {}); break; }
    }
  } else if (r.body) await r.body.cancel().catch(() => {});
  return { status: r.status, type, body: body.slice(0, maxBytes), url: r.url || String(url) };
}
