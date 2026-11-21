// Custom domains. Shows the exact DNS records, checks them, then asks a provider adapter
// to attach the name. Vercel Domains API is the first adapter. Cloudflare for SaaS is a stub.
import dns from 'node:dns/promises';
import { hostOf } from '../agency.js';

export function platformDomain() {
  return String(process.env.PLATFORM_DOMAIN || 'localhost').trim().toLowerCase().replace(/^\.+|\.+$/g, '') || 'localhost';
}
export function cnameTarget() {
  const set = String(process.env.PLATFORM_CNAME_TARGET || '').trim().toLowerCase();
  if (set) return set.replace(/\.$/, '');
  return 'sites.' + platformDomain();
}
export function apexAddress() {
  return String(process.env.PLATFORM_APEX_IP || '76.76.21.21').trim();
}

function labels(host) { return String(host || '').split('.').filter(Boolean); }
export function isApexName(host) {
  const n = labels(host).length;
  if (n <= 2) return true;
  const tail = labels(host).slice(-2).join('.');
  return ['co.uk', 'com.au', 'co.in', 'co.nz', 'com.br'].includes(tail) && n <= 3;
}

export function dnsRecords(domain) {
  const host = hostOf(domain, { required: true });
  const target = cnameTarget();
  const ip = apexAddress();
  if (isApexName(host)) {
    return {
      domain: host,
      apex: true,
      records: [
        { type: 'CNAME', host: 'www', name: 'www.' + host, value: target, purpose: 'Sends www to your published site.' },
        { type: 'A', host: '@', name: host, value: ip, purpose: 'Sends the bare domain to your published site.' },
        { type: 'ALIAS', host: '@', name: host, value: target, purpose: 'Use this instead of the A record when your DNS host offers ALIAS or ANAME.' },
      ],
    };
  }
  const left = host.slice(0, host.lastIndexOf('.'));
  return {
    domain: host,
    apex: false,
    records: [
      { type: 'CNAME', host: left, name: host, value: target, purpose: 'Sends this name to your published site.' },
    ],
  };
}

async function realLookup(name) {
  const out = { cname: [], a: [] };
  try { out.cname = (await dns.resolveCname(name)).map((x) => x.replace(/\.$/, '').toLowerCase()); } catch { /* no cname */ }
  try { out.a = await dns.resolve4(name); } catch { /* no A */ }
  return out;
}
export async function lookupHost(name) {
  const host = String(name || '').toLowerCase();
  const raw = process.env.NODE_ENV === 'production' ? '' : String(process.env.LAUNCH_DNS_FIXTURE || '');
  if (raw) {
    try {
      const map = JSON.parse(raw);
      if (map && map[host]) return { cname: (map[host].cname || []).map((x) => String(x).toLowerCase()), a: map[host].a || [] };
    } catch { /* ignore a bad fixture and use live DNS */ }
  }
  return realLookup(host);
}

export async function verifyDns(domain) {
  const guide = dnsRecords(domain);
  const target = cnameTarget();
  const ip = apexAddress();
  const checks = [];
  for (const rec of guide.records) {
    if (rec.type === 'ALIAS') continue;
    const found = await lookupHost(rec.name);
    let ok = false;
    if (rec.type === 'CNAME') ok = found.cname.some((c) => c === target || c.endsWith('.' + platformDomain()));
    if (rec.type === 'A') ok = found.a.includes(ip) || found.cname.some((c) => c === target);
    checks.push({ ...rec, found, ok });
  }
  const required = checks.filter((c) => c.type === 'CNAME' || c.type === 'A');
  const apexOk = !guide.apex || required.some((c) => c.type === 'A' && c.ok);
  const nameOk = required.some((c) => c.type === 'CNAME' && c.ok);
  return { domain: guide.domain, verified: Boolean(nameOk && apexOk), checks, target, ip };
}

export async function attachDomain(domain, { fetchImpl = globalThis.fetch, env = process.env } = {}) {
  const host = hostOf(domain, { required: true });
  const choice = String(env.DOMAIN_PROVIDER || '').trim().toLowerCase();
  const provider = choice || (env.VERCEL_TOKEN && env.VERCEL_PROJECT_ID ? 'vercel' : env.CLOUDFLARE_API_TOKEN ? 'cloudflare' : 'manual');
  if (provider === 'vercel') return vercelAttach(host, { fetchImpl, env });
  if (provider === 'cloudflare') return cloudflareAttach(host, { env });
  return { provider: 'manual', configured: false, status: 'dns_only', domain: host, message: 'Add the DNS records at your registrar. This app serves the site after they match. SSL is terminated by your host.' };
}

async function vercelAttach(domain, { fetchImpl, env }) {
  if (!env.VERCEL_TOKEN || !env.VERCEL_PROJECT_ID) {
    return { provider: 'vercel', configured: false, status: 'unconfigured', domain, message: 'Set VERCEL_TOKEN and VERCEL_PROJECT_ID to attach the domain on Vercel. DNS records still work without them.' };
  }
  const base = String(env.VERCEL_API_BASE || 'https://api.vercel.com').replace(/\/$/, '');
  const team = env.VERCEL_TEAM_ID ? '?teamId=' + encodeURIComponent(env.VERCEL_TEAM_ID) : '';
  const url = `${base}/v10/projects/${encodeURIComponent(env.VERCEL_PROJECT_ID)}/domains${team}`;
  const r = await fetchImpl(url, { method: 'POST', headers: { Authorization: 'Bearer ' + env.VERCEL_TOKEN, 'content-type': 'application/json' }, body: JSON.stringify({ name: domain }) });
  const data = await r.json().catch(() => ({}));
  return {
    provider: 'vercel', configured: true, domain, http: r.status,
    status: r.ok ? 'attached' : 'error',
    verified: !!data.verified,
    ssl: r.ok ? 'pending' : 'unknown',
    message: (data.error && data.error.message) || (r.ok ? 'Domain added on Vercel. SSL is issued after DNS verifies.' : 'Vercel did not accept the domain.'),
  };
}

function cloudflareAttach(domain, { env }) {
  const configured = !!(env.CLOUDFLARE_API_TOKEN && env.CLOUDFLARE_ZONE_ID);
  return {
    provider: 'cloudflare', configured, domain, status: 'stub', ssl: 'stub',
    message: configured
      ? 'Cloudflare for SaaS custom hostnames is stubbed. The token is not sent anywhere. DNS verification still runs here.'
      : 'Cloudflare for SaaS is not configured. Set CLOUDFLARE_API_TOKEN and CLOUDFLARE_ZONE_ID later. This adapter does not call Cloudflare.',
  };
}
