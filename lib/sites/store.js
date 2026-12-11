// Website builder rows in the app's key-value store (Postgres/Neon on Vercel, a file locally).
//   as_wb_idx:<email>  → [siteId]            as_wb_site:<id> → site (theme, pages, domain, status)
//   as_wb_ver:<id>     → [version snapshots]  as_wb_pub:<id>  → { at, pages: { slug: html } } (what visitors get)
//   as_wb_slug:<slug>  → siteId               as_wb_host:<host> → siteId (custom domains, platform subdomains)
import crypto from 'node:crypto';
import { slugify } from './schema.js';

const parse = (v, d) => { try { return v == null ? d : (JSON.parse(v) ?? d); } catch { return d; } };
const get = async (st, k, d) => parse((await st.get(k))?.v, d);
const put = (st, k, v) => st.put(k, v == null ? null : JSON.stringify(v), Date.now());
export const MAX_SITES = 10;
export const MAX_VERSIONS = 25;

export const K = { idx: (e) => 'as_wb_idx:' + e, site: (id) => 'as_wb_site:' + id, ver: (id) => 'as_wb_ver:' + id, pub: (id) => 'as_wb_pub:' + id, slug: (s) => 'as_wb_slug:' + s, host: (h) => 'as_wb_host:' + h };
export const newId = () => 'w' + crypto.randomBytes(5).toString('hex');

export async function listIds(st, email) { return (await get(st, K.idx(email), [])) || []; }
export async function readSite(st, id) { return /^w[a-f0-9]{10}$/.test(String(id || '')) ? get(st, K.site(id), null) : null; }
export async function ownSite(st, email, id) {
  const site = await readSite(st, id);
  if (!site || site.email !== email) { const e = new Error('That website is not in your account.'); e.status = 404; e.code = 'no_site'; throw e; }
  return site;
}
export async function writeSite(st, site) { site.updatedAt = Date.now(); await put(st, K.site(site.id), site); return site; }
export async function listSites(st, email) {
  const ids = await listIds(st, email);
  const out = [];
  for (const id of ids) { const s = await readSite(st, id); if (s && s.email === email) out.push(s); }
  return out;
}
export async function addSite(st, email, site) {
  const ids = await listIds(st, email);
  if (ids.length >= MAX_SITES) { const e = new Error(`You can have up to ${MAX_SITES} websites. Delete one first.`); e.status = 409; e.code = 'too_many_sites'; throw e; }
  await writeSite(st, site);
  await put(st, K.idx(email), [site.id, ...ids]);
  return site;
}
export async function removeSite(st, email, id) {
  const site = await ownSite(st, email, id);
  await put(st, K.idx(email), (await listIds(st, email)).filter((x) => x !== id));
  if (site.slug && (await get(st, K.slug(site.slug), '')) === id) await put(st, K.slug(site.slug), null);
  for (const h of site.hosts || []) if ((await get(st, K.host(h), '')) === id) await put(st, K.host(h), null);
  await put(st, K.site(id), null); await put(st, K.ver(id), null); await put(st, K.pub(id), null);
  return site;
}

export async function claimSlug(st, id, base) {
  const root = slugify(base, 32) || 'site';
  for (let i = 0; i < 50; i++) {
    const slug = i === 0 ? root : `${root}-${i + 1}`;
    if (!/^[a-z0-9-]{2,40}$/.test(slug) || ['api', 'app', 'www', 'admin', 'static'].includes(slug)) continue;
    const owner = await get(st, K.slug(slug), '');
    const legacy = await get(st, 'as_launch_slug:' + slug, '');
    if ((!owner || owner === id) && !legacy) { await put(st, K.slug(slug), id); return slug; }
  }
  const slug = root.slice(0, 28) + '-' + crypto.randomBytes(3).toString('hex');
  await put(st, K.slug(slug), id);
  return slug;
}
export async function siteForSlug(st, slug) { const id = await get(st, K.slug(slug), ''); return id ? readSite(st, id) : null; }
export async function siteForHost(st, host) { const id = await get(st, K.host(host), ''); return id ? readSite(st, id) : null; }
export async function bindHost(st, host, site) {
  const cur = await get(st, K.host(host), '');
  if (cur && cur !== site.id) { const e = new Error('That domain is already connected to another website.'); e.status = 409; e.code = 'host_taken'; throw e; }
  await put(st, K.host(host), site.id);
  site.hosts = [...new Set([...(site.hosts || []), host])];
}
export async function unbindHost(st, host, site) {
  if ((await get(st, K.host(host), '')) === site.id) await put(st, K.host(host), null);
  site.hosts = (site.hosts || []).filter((h) => h !== host);
}

export async function versions(st, id) { return (await get(st, K.ver(id), [])) || []; }
export async function snapshot(st, site, note) {
  const all = await versions(st, site.id);
  const v = { id: 'v' + crypto.randomBytes(4).toString('hex'), at: Date.now(), note: String(note || 'Saved').slice(0, 80), name: site.name, theme: site.theme, pages: site.pages };
  all.push(v);
  await put(st, K.ver(site.id), all.slice(-MAX_VERSIONS));
  return v;
}
export async function readPublished(st, id) { return get(st, K.pub(id), null); }
export async function writePublished(st, id, pub) { await put(st, K.pub(id), pub); }
// Account deleted: every website of this owner goes (pages, versions, published copies, slugs and domains).
export async function forgetSites(st, email) {
  for (const id of await listIds(st, email)) { try { await removeSite(st, email, id); } catch { /* already gone */ } }
  if (st.delMany) await st.delMany([K.idx(email)]); else if (st.del) await st.del(K.idx(email)); else await put(st, K.idx(email), null);
}
