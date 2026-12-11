// Custom domains for published sites, self-hosted mode (no Vercel Domains API).
// The owner points their domain at our server; we check DNS ourselves and, once it points at us, the app serves
// that Host (host routing in middleware.js on Vercel and in server.js on a plain Node server). TLS for customer
// domains is issued by Caddy "on demand", which asks GET /api/sites/tls-ask?domain=… before it gets a certificate.
// Env: SITES_SERVER_IP (the A record target, IPv4) and SITES_CNAME_TARGET (the CNAME target, e.g. sites.example.com).
import dns from 'node:dns/promises';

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

// Where customer domains must point. Empty until the platform runs on its own server.
export function hostingTargets(env = process.env) {
  const ip = /^\d{1,3}(\.\d{1,3}){3}$/.test(String(env.SITES_SERVER_IP || '').trim()) ? String(env.SITES_SERVER_IP).trim() : '';
  const cname = String(env.SITES_CNAME_TARGET || '').trim().toLowerCase().replace(/\.$/, '');
  return { ip, cname: /^[a-z0-9.-]+\.[a-z]{2,}$/.test(cname) ? cname : '', ready: !!(ip || cname) };
}
export const customDomainsReady = (env = process.env) => hostingTargets(env).ready;

// The records the owner adds at their registrar.
export function dnsRecords(host, env = process.env) {
  const t = hostingTargets(env);
  const ip = t.ip || 'Server IP (shown once custom domains open)';
  const cname = t.cname || (t.ip ? '' : 'Server name (shown once custom domains open)');
  const apex = apexOf(host);
  const recs = [];
  if (host === apex) {
    recs.push({ type: 'A', name: '@', host, value: ip, why: 'Points your main domain to your website.' });
    if (cname) recs.push({ type: 'CNAME', name: 'www', host: 'www.' + host, value: cname, why: 'Makes www.' + host + ' work too.' });
    else recs.push({ type: 'A', name: 'www', host: 'www.' + host, value: ip, why: 'Makes www.' + host + ' work too.' });
  } else if (cname) {
    recs.push({ type: 'CNAME', name: host.slice(0, -(apex.length + 1)), host, value: cname, why: 'Points ' + host + ' to your website.' });
  } else {
    recs.push({ type: 'A', name: host.slice(0, -(apex.length + 1)), host, value: ip, why: 'Points ' + host + ' to your website.' });
  }
  return recs;
}

// Does the domain point at our server? A record equal to SITES_SERVER_IP, or a CNAME to SITES_CNAME_TARGET
// (or one that resolves to the same IP as the target).
export async function checkDns(host, { resolver = dns, env = process.env } = {}) {
  const t = hostingTargets(env);
  const out = { a: [], cname: [] };
  try { out.a = await resolver.resolve4(host); } catch { /* none */ }
  try { out.cname = (await resolver.resolveCname(host)).map((x) => x.replace(/\.$/, '').toLowerCase()); } catch { /* none */ }
  let targetIps = t.ip ? [t.ip] : [];
  if (t.cname) { try { targetIps = targetIps.concat(await resolver.resolve4(t.cname)); } catch { /* none */ } }
  const ok = t.ready && (out.a.some((ip) => targetIps.includes(ip)) || (t.cname && out.cname.includes(t.cname)));
  return { ...out, ok: !!ok };
}

export async function addDomain(host, opts = {}) { return domainStatus(host, opts); }
export async function domainStatus(host, { resolver, env = process.env } = {}) {
  const ready = customDomainsReady(env);
  const d = ready ? await checkDns(host, { resolver, env }) : { a: [], cname: [], ok: false };
  return { provider: 'self', ready, verified: d.ok, misconfigured: !d.ok, live: d.ok, records: dnsRecords(host, env), dns: d };
}
export async function removeDomain() { return { ok: true, provider: 'self' }; }
