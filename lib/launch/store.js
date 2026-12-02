// Per-account Launch records in the existing key-value store.
import crypto from 'node:crypto';

const parse = (v, d) => { try { return v == null ? d : (JSON.parse(v) ?? d); } catch { return d; } };
export const siteKey = (email) => 'as_launch_site:' + email;
export const planKey = (email) => 'as_launch_plan:' + email;
export const leadKey = (email) => 'as_launch_leads:' + email;
export const hostKey = (host) => 'as_launch_host:' + host;
export const slugKey = (slug) => 'as_launch_slug:' + slug;
export const useKey = (email, month) => 'as_launch_ai:' + email + ':' + month;
export const cacheKey = (hash) => 'as_launch_cache:' + hash;

export const monthOf = (t = Date.now()) => new Date(t).toISOString().slice(0, 7);

export async function readSite(st, email) { return parse((await st.get(siteKey(email)))?.v, null); }
export async function writeSite(st, email, site) { await st.put(siteKey(email), JSON.stringify(site), Date.now()); return site; }
export async function readPlan(st, email) {
  const id = parse((await st.get(planKey(email)))?.v, null);
  return id === 'team' ? 'team' : 'website';
}
export async function writePlan(st, email, id) { await st.put(planKey(email), JSON.stringify(id === 'team' ? 'team' : 'website'), Date.now()); }

export async function readLeads(st, email) { return parse((await st.get(leadKey(email)))?.v, []) || []; }
export async function pushLead(st, email, lead) {
  const all = await readLeads(st, email);
  all.unshift(lead);
  await st.put(leadKey(email), JSON.stringify(all.slice(0, 200)), Date.now());
  return lead;
}

export async function aiUsed(st, email) {
  const row = parse((await st.get(useKey(email, monthOf())))?.v, null) || { n: 0 };
  return Number(row.n) || 0;
}
export async function bumpAi(st, email) {
  const k = useKey(email, monthOf());
  const row = parse((await st.get(k))?.v, null) || { n: 0 };
  row.n = (Number(row.n) || 0) + 1;
  await st.put(k, JSON.stringify(row), Date.now());
  return row.n;
}

export async function readCache(st, hash) { return parse((await st.get(cacheKey(hash)))?.v, null); }
export async function writeCache(st, hash, content) { await st.put(cacheKey(hash), JSON.stringify(content), Date.now()); }

const RESERVED = new Set(['www', 'app', 'api', 'sites', 'publish', 'crm', 'studio', 'dashboard', 'start', 'mail', 'admin']);
export function slugify(name) {
  const s = String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32);
  return s.length >= 2 ? s : 'site';
}
export async function claimSlug(st, email, base) {
  let slug = slugify(base);
  if (RESERVED.has(slug)) slug = slug + '-site';
  for (let i = 0; i < 20; i++) {
    const trySlug = i ? slug + '-' + (i + 1) : slug;
    const owner = parse((await st.get(slugKey(trySlug)))?.v, '');
    if (!owner || owner === email) { await st.put(slugKey(trySlug), JSON.stringify(email), Date.now()); return trySlug; }
  }
  const fallback = slug + '-' + crypto.randomBytes(2).toString('hex');
  await st.put(slugKey(fallback), JSON.stringify(email), Date.now());
  return fallback;
}
export async function emailForSlug(st, slug) { return parse((await st.get(slugKey(slug)))?.v, '') || ''; }
export async function emailForHost(st, host) { return parse((await st.get(hostKey(host)))?.v, '') || ''; }
export async function bindHost(st, host, email) { await st.put(hostKey(host), JSON.stringify(email), Date.now()); }
export async function unbindHost(st, host) { await st.put(hostKey(host), null, Date.now()); }

// Account deleted: its Launch website, slug, custom host and leads go too, so /s/<slug> 404s.
export async function forgetLaunch(st, email) {
  const site = await readSite(st, email);
  if (site) {
    if (site.slug) {
      const owner = parse((await st.get(slugKey(site.slug)))?.v, "");
      if (!owner || owner === email) await st.put(slugKey(site.slug), null, Date.now());
    }
    for (const h of [site.domain, site.host, ...(site.hosts || [])].filter(Boolean)) {
      try { if ((await emailForHost(st, h)) === email) await unbindHost(st, h); } catch { /* already gone */ }
    }
  }
  const keys = [siteKey(email), planKey(email), leadKey(email), useKey(email, monthOf())];
  if (st.delMany) await st.delMany(keys);
  else for (const k of keys) { if (st.del) await st.del(k); else await st.put(k, null, Date.now()); }
}
