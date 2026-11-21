// Host routing for published sites: <slug>.<platform domain>, plus a path /s/<slug>.
import crypto from 'node:crypto';
import { renderSite } from './templates.js';
import { platformDomain } from './domains.js';
import { readSite, emailForHost, emailForSlug } from './store.js';

export function hostName(header) {
  return String(header || '').split(',')[0].trim().toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '');
}
export function appHostSet() {
  const set = new Set(['localhost', '127.0.0.1', '0.0.0.0', '::1']);
  const app = String(process.env.APP_URL || '').trim();
  if (app) { try { set.add(new URL(app).hostname.toLowerCase()); } catch { /* ignore */ } }
  for (const h of String(process.env.APP_HOSTS || '').split(',')) if (h.trim()) set.add(h.trim().toLowerCase());
  set.add(platformDomain());
  return set;
}
export function isAppHost(host) { return appHostSet().has(hostName(host)); }
export function isPlatformSubdomain(host) {
  const h = hostName(host);
  const root = platformDomain();
  return !!h && h !== root && h.endsWith('.' + root);
}
export function publicHost(slug) { return slug + '.' + platformDomain(); }

export function siteSig(secret, email, slug) {
  return crypto.createHmac('sha256', String(secret || '')).update('site:' + email + ':' + slug).digest('hex').slice(0, 40);
}
export function sigOk(secret, email, slug, sig) {
  const want = siteSig(secret, email, slug);
  const got = String(sig || '');
  if (got.length !== want.length) return false;
  return crypto.timingSafeEqual(Buffer.from(want), Buffer.from(got));
}

export function renderPublished(site, secret) {
  return renderSite(site.content, { live: { slug: site.slug, sig: siteSig(secret, site.email, site.slug) } });
}
export function renderPreview(site) { return renderSite(site.content, { live: null }); }

export async function htmlForHost(st, hostHeader, secret) {
  const host = hostName(hostHeader);
  if (!host || isAppHost(host)) return null;
  const email = await emailForHost(st, host);
  if (!email) return null;
  const site = await readSite(st, email);
  if (!site || site.status !== 'live' || site.email !== email) return null;
  const sub = publicHost(site.slug);
  const custom = site.domain && site.domain.status === 'verified' ? site.domain.name : '';
  if (host !== sub && host !== 'www.' + (custom || '') && host !== custom) return null;
  return renderPublished(site, secret);
}
export async function htmlForSlug(st, slug, secret) {
  const email = await emailForSlug(st, slug);
  if (!email) return null;
  const site = await readSite(st, email);
  if (!site || site.slug !== slug || site.status !== 'live') return null;
  return renderPublished(site, secret);
}

export async function ownerForPublicLead(st, { hostHeader, slug, sig, secret }) {
  const host = hostName(hostHeader);
  if (host && !isAppHost(host)) {
    const email = await emailForHost(st, host);
    const site = email && await readSite(st, email);
    if (site && site.status === 'live') return { email, site };
  }
  const email = slug && await emailForSlug(st, slug);
  const site = email && await readSite(st, email);
  if (site && site.status === 'live' && sigOk(secret, email, site.slug, sig)) return { email, site };
  return null;
}
