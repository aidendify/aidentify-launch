// Custom domains for published sites, through the Vercel Domains API on this same project.
// Needs VERCEL_TOKEN (+ VERCEL_PROJECT_ID, VERCEL_TEAM_ID for a team). Without them the app still shows the DNS
// records and checks DNS itself, but Vercel will not issue SSL until the domain is added on the project.
import dns from 'node:dns/promises';

export const VERCEL_A = '76.76.21.21';
export const VERCEL_CNAME = 'cname.vercel-dns.com';
const MULTI = ['co.in', 'net.in', 'org.in', 'firm.in', 'gen.in', 'ind.in', 'co.uk', 'org.uk', 'com.au', 'co.nz', 'com.br', 'com.sg'];

export function cleanDomain(input) {
  let h = String(input || '').trim().toLowerCase();
  h = h.replace(/^[a-z]+:\/\//, '').split('/')[0].split('?')[0].replace(/:\d+$/, '').replace(/\.$/, '');
  if (!/^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/.test(h)) { const e = new Error('Enter a domain like mybusiness.in or www.mybusiness.com.'); e.status = 400; e.code = 'bad_domain'; throw e; }
  if (/(^|\.)(vercel\.app|vercel\.com|aidentify\.[a-z]+|localhost)$/.test(h) && !process.env.SITES_ALLOW_TEST_HOSTS) { const e = new Error('Use a domain you own.'); e.status = 400; e.code = 'bad_domain'; throw e; }
  return h;
}
export function apexOf(host) {
  const parts = host.split('.');
  const tail2 = parts.slice(-2).join('.');
  return parts.slice(MULTI.includes(tail2) ? -3 : -2).join('.');
}
export const isApex = (host) => apexOf(host) === host;

// The records the owner adds at their registrar. Vercel's own answer wins when we have it.
export function dnsRecords(host, { cname = VERCEL_CNAME, ip = VERCEL_A, verification = [] } = {}) {
  const apex = apexOf(host);
  const recs = [];
  if (host === apex) {
    recs.push({ type: 'A', name: '@', host, value: ip, why: 'Points your main domain to your website.' });
    recs.push({ type: 'CNAME', name: 'www', host: 'www.' + host, value: cname, why: 'Makes www.' + host + ' work too.' });
  } else {
    recs.push({ type: 'CNAME', name: host.slice(0, -(apex.length + 1)), host, value: cname, why: 'Points ' + host + ' to your website.' });
  }
  for (const v of verification || []) if (v && v.type && v.value) recs.push({ type: String(v.type).toUpperCase(), name: String(v.domain || '').replace('.' + apex, '').replace(apex, '@') || '@', host: v.domain, value: v.value, why: 'Proves you own the domain (only needed because it is used elsewhere on Vercel).' });
  return recs;
}

export function vercelConfigured(env = process.env) { return !!(env.VERCEL_TOKEN && env.VERCEL_PROJECT_ID); }
function api(env, fetchImpl) {
  const base = String(env.VERCEL_API_BASE || 'https://api.vercel.com').replace(/\/$/, '');
  const team = env.VERCEL_TEAM_ID ? 'teamId=' + encodeURIComponent(env.VERCEL_TEAM_ID) : '';
  const proj = encodeURIComponent(env.VERCEL_PROJECT_ID || '');
  return async (method, path, body) => {
    const url = base + path.replace('{p}', proj) + (team ? (path.includes('?') ? '&' : '?') + team : '');
    const r = await fetchImpl(url, { method, headers: { Authorization: 'Bearer ' + env.VERCEL_TOKEN, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const data = await r.json().catch(() => ({}));
    return { ok: r.ok, status: r.status, data };
  };
}
function vercelError(res) {
  const code = (res.data && res.data.error && res.data.error.code) || 'vercel_error';
  const msg = (res.data && res.data.error && res.data.error.message) || 'Vercel did not accept that.';
  const nice = { domain_already_in_use: 'That domain is connected to another Vercel account. Add the TXT record below to prove it is yours, then press Check.', forbidden: 'The Vercel token cannot change this project.', domain_taken: 'That domain is already used by another project.', too_many_domains: 'This Vercel plan has reached its domain limit (50 on Hobby). Upgrade the team to Pro for unlimited domains.' }[code];
  const e = new Error(nice || msg); e.status = res.status === 401 || res.status === 403 ? 502 : 400; e.code = code; return e;
}

// Add host (and www for an apex) to the project. Returns Vercel's view of it.
export async function addDomain(host, { env = process.env, fetchImpl = globalThis.fetch } = {}) {
  if (!vercelConfigured(env)) return { provider: 'manual', configured: false, records: dnsRecords(host) };
  const call = api(env, fetchImpl);
  const res = await call('POST', '/v10/projects/{p}/domains', { name: host });
  if (!res.ok && !(res.status === 409 && res.data?.error?.code === 'domain_already_in_project')) throw vercelError(res);
  if (isApex(host)) {
    const w = await call('POST', '/v10/projects/{p}/domains', { name: 'www.' + host, redirect: host, redirectStatusCode: 308 });
    if (!w.ok && w.status !== 409) console.error('Vercel www add:', w.status, w.data?.error?.code);
  }
  return domainStatus(host, { env, fetchImpl });
}

// Ask Vercel whether the domain is verified (ownership) and correctly pointed (DNS), and which records it wants.
export async function domainStatus(host, { env = process.env, fetchImpl = globalThis.fetch } = {}) {
  if (!vercelConfigured(env)) {
    const d = await checkDns(host);
    return { provider: 'manual', configured: false, verified: d.ok, misconfigured: !d.ok, records: dnsRecords(host), dns: d };
  }
  const call = api(env, fetchImpl);
  const p = await call('GET', `/v9/projects/{p}/domains/${encodeURIComponent(host)}`);
  if (!p.ok) throw vercelError(p);
  let verified = !!p.data.verified;
  if (!verified) { const v = await call('POST', `/v9/projects/{p}/domains/${encodeURIComponent(host)}/verify`); if (v.ok && v.data.verified) verified = true; }
  const c = await call('GET', `/v6/domains/${encodeURIComponent(host)}/config`);
  const conf = c.ok ? c.data : {};
  const rank1 = (list) => (Array.isArray(list) ? list.slice().sort((a, b) => (a.rank || 0) - (b.rank || 0))[0] : null);
  const ip = (rank1(conf.recommendedIPv4)?.value || [])[0] || VERCEL_A;
  const cname = String(rank1(conf.recommendedCNAME)?.value || VERCEL_CNAME).replace(/\.$/, '');
  const misconfigured = conf.misconfigured !== false;
  return { provider: 'vercel', configured: true, verified, misconfigured, live: verified && !misconfigured, records: dnsRecords(host, { ip, cname, verification: verified ? [] : p.data.verification }), configuredBy: conf.configuredBy || null };
}

export async function removeDomain(host, { env = process.env, fetchImpl = globalThis.fetch } = {}) {
  if (!vercelConfigured(env)) return { ok: true, provider: 'manual' };
  const call = api(env, fetchImpl);
  const r = await call('DELETE', `/v9/projects/{p}/domains/${encodeURIComponent(host)}`);
  if (isApex(host)) await call('DELETE', `/v9/projects/{p}/domains/${encodeURIComponent('www.' + host)}`);
  return { ok: r.ok || r.status === 404, provider: 'vercel' };
}

// Our own DNS check (used when no Vercel token is set, and shown as a hint either way).
export async function checkDns(host, { resolver = dns } = {}) {
  const out = { a: [], cname: [] };
  try { out.a = await resolver.resolve4(host); } catch { /* none */ }
  try { out.cname = (await resolver.resolveCname(host)).map((x) => x.replace(/\.$/, '').toLowerCase()); } catch { /* none */ }
  const ok = out.a.some((ip) => ip === VERCEL_A || /^216\.198\.79\.\d+$/.test(ip)) || out.cname.some((c) => c === VERCEL_CNAME || /(^|\.)vercel-dns(-\d+)?\.com$/.test(c));
  return { ...out, ok };
}
