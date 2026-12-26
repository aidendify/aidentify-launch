// Website builder HTTP API (/api/sites…), public pages (/s/<slug>[/<page>], custom domains) and the lead form.
import crypto from 'node:crypto';
import { cleanPages, cleanTheme, cleanPage, cleanSection, clip, SECTION_TYPES, FONTS, ICONS, sid } from './schema.js';
import { NICHES, templateSite, pickNiche, guessFacts } from './templates.js';
import { renderPage } from './render.js';
import { generateSite, editSection, makePage, editPage, aiAvailable, finishClaims } from './ai.js';
import { scrubSite, scrubSection, cleanContact, ownerForPrompt, applyDescriptionWins } from './claims.js';
import { syncHoursOnPublish } from '../hours.js';
import { reach } from '../tenancy.js';
import * as S from './store.js';
import { creditsFor } from '../pricing.js';
import { cleanDomain, addDomain, domainStatus, removeDomain, customDomainsReady, hostingTargets, isApex, dnsRecords } from './domains.js';

function cleanWebsiteLead(body) {
  const b = body || {};
  if (b.website_url) { const e = new Error('Something went wrong.'); e.status = 400; e.code = 'spam'; throw e; }
  const name = clip(b.name, 120);
  const email = clip(b.email, 160).toLowerCase();
  const phone = clip(b.phone, 40);
  const message = clip(b.message, 2000);
  if (!name) { const e = new Error('Add your name.'); e.status = 400; e.code = 'bad_lead'; throw e; }
  if (!email && !phone) { const e = new Error('Add an email or a phone number.'); e.status = 400; e.code = 'bad_lead'; throw e; }
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { const e = new Error('That email does not look right.'); e.status = 400; e.code = 'bad_lead'; throw e; }
  return { name, email, phone, message, business: clip(b.business, 120) };
}

const parse = (v, d) => { try { return v == null ? d : (JSON.parse(v) ?? d); } catch { return d; } };
export const sitesDomain = () => String(process.env.SITES_DOMAIN || '').trim().toLowerCase().replace(/^\.+|\.+$/g, '');
export const siteSig = (secret, id) => crypto.createHmac('sha256', String(secret || '')).update('wb:' + id).digest('hex').slice(0, 32);
function sigOk(secret, id, sig) {
  const want = siteSig(secret, id), got = String(sig || '');
  return got.length === want.length && crypto.timingSafeEqual(Buffer.from(want), Buffer.from(got));
}
const appOrigin = () => String(process.env.APP_URL || '').replace(/\/$/, '');

function urlsFor(site) {
  const out = { path: site.slug ? '/s/' + site.slug : '' };
  if (out.path && appOrigin()) out.pathUrl = appOrigin() + out.path;
  if (site.slug && sitesDomain()) out.subdomain = `https://${site.slug}.${sitesDomain()}`;
  if (site.domain && site.domain.status === 'live') out.custom = 'https://' + site.domain.name;
  out.primary = out.custom || out.subdomain || out.pathUrl || out.path;
  return out;
}
const summary = (s) => ({ id: s.id, name: s.name, niche: s.niche, slug: s.slug, status: s.status, pages: s.pages.length, theme: s.theme, updatedAt: s.updatedAt, publishedAt: s.publishedAt || null, dirty: !!s.dirty, urls: urlsFor(s), domain: s.domain ? { name: s.domain.name, status: s.domain.status } : null });
const full = (s, versions) => ({ ...summary(s), profileMatch: s.profileMatch !== false, prompt: s.prompt, pages: s.pages, settings: s.settings || {}, domain: s.domain || null, versions: (versions || []).slice().reverse().map((v) => ({ id: v.id, at: v.at, note: v.note })) });

function freshSite(email, model, prompt) {
  return { claimsV: 2, id: S.newId(), email, name: clip(model.name, 60) || 'My Funnel', niche: model.niche, prompt: clip(prompt, 2000), theme: cleanTheme(model.theme), pages: cleanPages(model.pages), status: 'draft', slug: '', hosts: [], domain: null, settings: { chat: true }, createdAt: Date.now(), dirty: true };
}

// Bring a site from the first Launch builder (one per account) into the new builder, once.
async function importLegacy(st, email) {
  const old = parse((await st.get('as_launch_site:' + email))?.v, null);
  if (!old || !old.content || old.importedTo) return null;
  const c = old.content;
  const niche = { clinic: 'clinic', coach: 'coach', property: 'realestate', studio: 'agency', cafe: 'local', local: 'local' }[c.template] || pickNiche(old.prompt);
  const t = templateSite(niche, { name: c.businessName, city: c.city });
  const home = t.pages[0].sections;
  const hero = home.find((s) => s.type === 'hero'); if (hero) Object.assign(hero.props, { title: c.headline || hero.props.title, subtitle: c.subhead || hero.props.subtitle });
  const feat = home.find((s) => s.type === 'features'); if (feat && Array.isArray(c.services) && c.services.length) feat.props.items = c.services.map((x, i) => ({ icon: feat.props.items[i % feat.props.items.length].icon, title: x.title, text: x.text }));
  const about = home.find((s) => s.type === 'about'); if (about && c.about) about.props.text = c.about;
  const contact = home.find((s) => s.type === 'contact'); if (contact) Object.assign(contact.props, { phone: c.phone || '', email: c.email || '', address: c.address || '', hours: c.hours || contact.props.hours });
  if (/^#[0-9a-f]{6}$/i.test(c.primary || '')) t.theme.primary = c.primary;
  const site = freshSite(email, t, old.prompt || '');
  site.claimsV = 0; // the old builder's copy is checked for invented claims on its first publish
  site.note = 'Imported from your first Funnel';
  await S.addSite(st, email, site);
  old.importedTo = site.id;
  await st.put('as_launch_site:' + email, JSON.stringify(old), Date.now());
  return site;
}

// The owner's own facts (business profile): the only facts a generated site may state.
export async function ownerFacts(st, email) {
  const c = parse((await st.get('as_clinic:' + email))?.v, null) || {};
  const p = c.profile || {};
  const { realPhone } = await import('../sitechat.js');
  let hours = '', address = clip(p.address, 200);
  try { const H = await import('../hours.js'); const h = await H.resolveHours(st, email); if (h) hours = H.fmtHours(h); address = clip(H.splitPlaceHours(p.address || '').address || p.address, 200); } catch { hours = hours; }
  const cat = (Array.isArray(c.catalogue) ? c.catalogue : []).filter((x) => x && x.title && Number(x.price) > 0).map((x) => ({ name: String(x.title), price: Number(x.price) }));
  return {
    role: c.role || '', business: clip(c.biz, 60), city: clip(c.city, 120), address, phone: realPhone(c.phone), email: clip(p.contactEmail || p.frontDeskEmail, 120),
    services: String(p.services || '').split(',').map((x) => clip(x, 60)).filter(Boolean).slice(0, 20), servicePrices: cat, prices: clip(p.prices, 400), hours,
  };
}

async function creditInfo(st, email) {
  try {
    // with credit metering on, the balance is the metering one (plan + top-ups), read after the charge (QA 12 Dec, M6)
    const G = await import('../gateway.js');
    if (G.meteringOn()) { const M = await import('../metering.js'); const sub = await M.getSub(st, email); return sub ? { balance: Math.floor(M.balanceOf(sub).total * 100) / 100 } : null; }
    const CR = await import('../credits.js');
    if (!CR.creditsOn()) return null;
    const a = await CR.getAccount(st, email);
    return a ? { balance: Math.round((a.balance || 0) * 100) / 100 } : null;
  } catch { return null; }
}

async function chatScript(st, email, site, { create = false } = {}) {
  if (site.settings && site.settings.chat === false) return '';
  const idx = parse((await st.get('as_chidx:' + email))?.v, null) || {};
  let token = (idx.widgets || [])[0] || '';
  if (!token && create) {
    try { const { rememberWidget } = await import('../channels.js'); token = crypto.randomBytes(16).toString('hex'); await rememberWidget(st, email, token); } catch { token = ''; }
  }
  return /^[a-f0-9]{32}$/.test(token) ? token : ''; // render.js draws a themed launcher that talks to the Front Desk (/c/<token>/message)
}

function findPage(site, pageId) {
  const page = site.pages.find((p) => p.id === pageId) || (pageId ? null : site.pages[0]);
  if (!page) { const e = new Error('That page is not here.'); e.status = 404; e.code = 'no_page'; throw e; }
  return page;
}

export async function publishSite(st, site, secret) {
  if (!site.slug) site.slug = await S.claimSlug(st, site.id, site.name);
  const chat = await chatScript(st, site.email, site, { create: true });
  const sig = siteSig(secret, site.id);
  const canon = urlsFor({ ...site, status: 'live' }).primary;
  const pages = {};
  for (const p of site.pages) {
    const base = '';
    pages[p.slug] = renderPage(site, p, { live: { sig, leadUrl: '/api/sites/public/lead', base, canonical: /^https?:/.test(canon) ? canon + (p.slug ? '/' + p.slug : '') : '' }, chat });
  }
  await S.writePublished(st, site.id, { at: Date.now(), pages });
  if (sitesDomain()) await S.bindHost(st, `${site.slug}.${sitesDomain()}`, site);
  site.status = 'live'; site.publishedAt = Date.now(); site.dirty = false;
  await S.writeSite(st, site);
  return urlsFor(site);
}

// Links inside a page published under /s/<slug> must keep the prefix; on a domain they are root-relative.
function rebase(html, prefix) {
  if (!prefix) return html;
  return html.replace(/href="\/(?!\/|api\/|c\/|s\/)([^"]*)"/g, (m, rest) => `href="${prefix}${rest ? '/' + rest : ''}"`).replace(/href="\/"/g, `href="${prefix}"`);
}

export async function publicPage(st, site, pageSlug, prefix) {
  if (!site || site.status !== 'live') return null;
  const pub = await S.readPublished(st, site.id);
  if (!pub || !pub.pages) return null;
  const html = pub.pages[pageSlug || ''];
  return html == null ? null : rebase(html, prefix);
}

const hits = new Map();
function throttle(key, max = 8, ms = 60000) {
  const now = Date.now(), list = (hits.get(key) || []).filter((t) => now - t < ms);
  list.push(now); hits.set(key, list);
  if (hits.size > 5000) hits.clear();
  return list.length <= max;
}

// Public: /s/<slug>[/<page>], /api/site-host/<page> (a custom domain or platform subdomain, rewritten by middleware.js), lead form.
export async function sitesPublic({ method, pathname, body, headers, ip, query, st, secret, HttpError, withDataLock }) {
  const m = pathname.match(/^\/s\/([a-z0-9-]{2,40})(?:\/([a-z0-9-]{1,40}))?\/?$/);
  if (method === 'GET' && m) {
    const site = await S.siteForSlug(st, m[1]);
    if (!site) throw new HttpError(404, 'not_found', 'That page is not published.');
    const html = await publicPage(st, site, m[2] || '', '/s/' + m[1]);
    if (!html) throw new HttpError(404, 'not_found', 'That page is not published.');
    return { __html: html, __cache: 'public, max-age=0, s-maxage=60, stale-while-revalidate=600' };
  }
  if (pathname === '/api/sites/tls-ask' && method === 'GET') { // Caddy on_demand_tls "ask": 200 only for a connected, verified domain
    const d = String((query && query.get('domain')) || '').trim().toLowerCase().replace(/\.$/, '');
    const site = /^[a-z0-9.-]{4,253}$/.test(d) ? await S.siteForHost(st, d) : null;
    if (!site || site.status !== 'live') throw new HttpError(404, 'unknown_domain', 'Not a connected domain.');
    return { ok: true };
  }
  const h = pathname.match(/^\/api\/site-host(?:\/([a-z0-9-]{0,40}))?\/?$/);
  if (h && (method === 'GET' || method === 'HEAD')) {
    const host = String(headers['x-forwarded-host'] || headers.host || '').split(',')[0].trim().toLowerCase().replace(/:\d+$/, '');
    const site = await S.siteForHost(st, host);
    const html = site && await publicPage(st, site, h[1] || '', '');
    if (!html) return { __html: notFoundHtml(host), __status: 404 };
    return { __html: html, __cache: 'public, max-age=0, s-maxage=60, stale-while-revalidate=600' };
  }
  if (pathname === '/api/sites/public/lead' && method === 'POST') {
    let b = {};
    try { b = typeof body === 'string' ? JSON.parse(body || '{}') : (body || {}); } catch { throw new HttpError(400, 'bad_json', 'Send JSON.'); }
    if (!throttle('lead:' + (ip || '') + ':' + b.site)) throw new HttpError(429, 'slow_down', 'Too many messages. Try again in a minute.');
    const site = await S.readSite(st, b.site);
    if (!site || site.status !== 'live' || !sigOk(await secret(), site.id, b.sig)) throw new HttpError(404, 'not_found', 'This form is not live.');
    let lead;
    try { lead = cleanWebsiteLead(b); } catch (e) { throw new HttpError(e.status || 400, e.code || 'bad_lead', e.message); }
    const page = site.pages.find((p) => p.slug === String(b.page || ''));
    lead.message = clip(lead.message + (page && page.slug ? `\n(From page: ${page.title})` : ''), 2000);
    const tenantSt = await reach(st, site.email, 'website public lead');
    // a double click or a resend of the same form within 2 minutes is one enquiry, not two (QA 12 Dec, M8)
    const dupKey = 'as_leadseen:' + String(site.email).toLowerCase() + ':' + site.id + ':' + crypto.createHash('sha256').update([lead.name, lead.phone, lead.email, lead.message].map((x) => String(x || '').trim().toLowerCase()).join('|')).digest('hex').slice(0, 32);
    let dup = false;
    try {
      const t0 = Date.now();
      if (typeof tenantSt.update === 'function') await tenantSt.update(dupKey, (v) => { dup = false; if (v && t0 - Number(v) < 120e3) { dup = true; return undefined; } return String(t0); }); // atomic: two clicks at once are one lead
      else { const seen = await tenantSt.get(dupKey); if (seen && t0 - Number(seen.v || 0) < 120e3) dup = true; else await tenantSt.put(dupKey, String(t0), t0); }
    } catch { /* dedupe never blocks a lead */ }
    if (dup) return { ok: true, crm: true, duplicate: true };
    let desk = null; // lands directly in the unified Dashboard CRM (CRM › Contacts + Front Desk enquiry & pipeline)
    try { const { addWebsiteEnquiry } = await import('../clinic.js'); desk = await addWebsiteEnquiry(tenantSt, site.email, lead, withDataLock, site.name); } catch (e) { console.error('site lead → desk:', e.message); }
    // price list: a new website lead saved to the CRM is lead_capture (2 credits). Charged only after it is saved, and a
    // lead is never refused or lost for credits: an empty balance just skips the charge.
    if (desk) {
      try {
        const G = await import('../gateway.js');
        if (G.meteringOn()) await G.runAgentAction(tenantSt, { account: site.email, action: 'lead_capture', idempotencyKey: 'lead:' + site.id + ':' + crypto.createHash('sha256').update([lead.name, lead.phone, lead.email, lead.message].join('|')).digest('hex').slice(0, 24) + ':' + Math.floor(Date.now() / 60e3), meta: { site: site.id } }, async () => null);
      } catch (e) { if (e && e.code !== 'no_credits') console.error('site lead metering:', e.message); }
    }
    return { ok: true, crm: !!desk };
  }
  return undefined;
}
function notFoundHtml(host) {
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Not published</title><body style="font:16px/1.6 system-ui;display:grid;place-items:center;min-height:90vh;margin:0;color:#14142b;background:#f7f7fb"><div style="text-align:center;max-width:420px;padding:24px"><h1 style="font-size:24px">This site is not published yet</h1><p style="color:#4a4b65">${String(host).replace(/[^a-z0-9.-]/g, '')} is connected to AIdentify but has no live page.</p></div></body>`;
}

export async function sitesRoutes({ method, pathname, json, query, st, email, secret, HttpError, withDataLock }) {
  if (!pathname.startsWith('/api/sites')) return undefined;
  const fail = (e) => {
    if (e instanceof HttpError) throw e;
    if (['no_credits', 'ai_paused', 'monthly_cap'].includes(e.code)) throw new HttpError(402, e.code, e.message || "You're out of AI credits. Recharge in Settings › AI credits.", { recharge: e.code === 'no_credits' });
    throw new HttpError(e.status || 400, e.code || 'bad_request', e.message || 'Could not do that.');
  };
  const parts = pathname.split('/').filter(Boolean); // api, sites, :id, ...
  const id = parts[2];
  try {
    if (parts.length === 2 && method === 'GET') {
      let sites = await S.listSites(st, email);
      if (!sites.length) { const imp = await importLegacy(st, email); if (imp) sites = [imp]; }
      return {
        sites: sites.map(summary), ai: aiAvailable(), credits: await creditInfo(st, email), buildCredits: creditsFor('website_build'), editCredits: creditsFor('website_edit'), role: await (async () => { try { const C = await import('../clinic.js'); const c = await C.load(st, email); return (c && c.role) || ''; } catch { return ''; } })(),
        niches: Object.entries(NICHES).map(([k, v]) => ({ id: k, label: v.label })),
        sectionTypes: SECTION_TYPES, fonts: Object.fromEntries(Object.entries(FONTS).map(([k, v]) => [k, v.label])), icons: ICONS,
        hosting: { path: true, subdomain: sitesDomain() || null, customDomains: customDomainsReady(), target: hostingTargets(), max: S.MAX_SITES },
      };
    }
    if (parts.length === 2 && method === 'POST') {
      const b = json();
      const prompt = clip(b.prompt, 2000);
      if (prompt && prompt.length >= 8) {
        const existing = (await S.listSites(st, email)).find((s) => s.prompt === prompt && (Date.now() - (s.createdAt || 0)) < 45000);
        if (existing) return { site: full(existing, await S.versions(st, existing.id)), ai: { used: false, reason: 'already_started' }, credits: await creditInfo(st, email) };
      }
      let model;
      const g = guessFacts(prompt);
      // the description wins over the account profile when it names a different business or place
      const got = ownerForPrompt(prompt, await ownerFacts(st, email), g, (t) => pickNiche(t, b.niche));
      const owner = got.owner; let match = got.match;
      if (b.template) { model = { ...finishClaims(templateSite(NICHES[b.template] ? b.template : pickNiche(prompt), { ...g, name: g.name || owner.business, city: g.city || owner.city, phone: owner.phone }), owner), ai: { used: false, reason: 'template' } }; }
      else {
        if (prompt.length < 8) throw new HttpError(400, 'short_prompt', 'Describe the business in a sentence or two.');
        model = await generateSite(prompt, { niche: b.niche, owner });
      }
      const facts = await ownerFacts(st, email);
      applyDescriptionWins(model, { prompt, owner: facts, match, guess: g }); // every fill path: contact, footer, body
      if (model.profileMatch === false) match = false;
      const make = async () => {
        const existing = prompt && prompt.length >= 8 ? (await S.listSites(st, email)).find((s) => s.prompt === prompt && (Date.now() - (s.createdAt || 0)) < 45000) : null;
        if (existing) return { site: full(existing, await S.versions(st, existing.id)), ai: { used: false, reason: 'already_started' }, credits: await creditInfo(st, email) };
        const site = freshSite(email, model, prompt);
        site.profileMatch = match;
        await S.addSite(st, email, site);
        await S.snapshot(st, site, model.ai.used ? 'First AI draft' : 'First draft');
        return { site: full(site, await S.versions(st, site.id)), ai: model.ai, credits: await creditInfo(st, email) };
      };
      const { accountPlanId } = await import('../aikeys.js');
      const { isByokPlan, planLimits } = await import('../pricing.js');
      const activePlan = await accountPlanId(st, email);
      if (isByokPlan(activePlan)) {
        const lim = planLimits(activePlan);
        const have = (await S.listSites(st, email)).length;
        if (have >= lim.maxSites) throw new HttpError(403, 'plan_limit', 'The Free (BYOK) starter plan includes ' + lim.maxSites + ' website on a free /s/ link. Upgrade to Standard to add more.');
      }
      return withDataLock ? withDataLock(email, make) : make();
    }
    if (!id) return undefined;
    const site = await S.ownSite(st, email, id);
    const sub = parts.slice(3).join('/');
    if (!sub && method === 'GET') return { site: full(site, await S.versions(st, id)), credits: await creditInfo(st, email) };
    if (!sub && (method === 'PUT' || method === 'POST')) {
      const b = json();
      if (b.snapshot) await S.snapshot(st, site, b.note || 'Saved');
      if (typeof b.name === 'string' && b.name.trim()) site.name = clip(b.name, 60);
      if (b.theme) site.theme = cleanTheme({ ...site.theme, ...b.theme });
      if (Array.isArray(b.pages)) {
        const ids = new Map(site.pages.map((p) => [p.id, p]));
        site.pages = cleanPages(b.pages.map((p) => ({ ...(ids.get(p.id) || {}), ...p })));
      }
      if (b.settings && typeof b.settings === 'object') site.settings = { ...(site.settings || {}), chat: b.settings.chat !== false };
      site.dirty = true;
      await S.writeSite(st, site);
      return { site: full(site, await S.versions(st, id)) };
    }
    if (!sub && method === 'DELETE') {
      if (site.domain && site.domain.name) await removeDomain(site.domain.name).catch(() => {});
      await S.removeSite(st, email, id);
      return { ok: true };
    }
    if (sub === 'preview' && method === 'GET') {
      const page = site.pages.find((p) => p.slug === String(query?.get?.('page') || '')) || site.pages[0];
      return { __html: renderPage(site, page, { edit: query?.get?.('edit') === '1' }) };
    }
    if (sub === 'section/ai' && method === 'POST') {
      const b = json();
      const page = findPage(site, b.pageId);
      const i = page.sections.findIndex((s) => s.id === b.sectionId);
      if (i < 0) throw new HttpError(404, 'no_section', 'That section is not here.');
      await S.snapshot(st, site, 'Before AI edit');
      page.sections[i] = await editSection(site, page.sections[i], b.instruction);
      site.dirty = true;
      await S.writeSite(st, site);
      return { site: full(site, await S.versions(st, id)), section: page.sections[i], credits: await creditInfo(st, email) };
    }
    if (sub === 'section' && method === 'POST') { // add a blank section of a type, from the template for this niche
      const b = json();
      const page = findPage(site, b.pageId);
      if (!SECTION_TYPES[b.type]) throw new HttpError(400, 'bad_type', 'Pick a section type.');
      const t = templateSite(site.niche, { name: site.name }).pages[0].sections.find((s) => s.type === b.type);
      const extra = { gallery: { title: 'Gallery', images: [{ caption: 'Our space' }, { caption: 'At work' }, { caption: 'Happy customers' }] }, team: { title: 'Meet the team', members: [{ name: 'Your name', role: 'Founder' }, { name: 'Team member', role: 'Specialist' }, { name: 'Team member', role: 'Front desk' }] }, pricing: { title: 'Prices', subtitle: 'Simple and clear.', plans: [{ name: 'Basic', price: '₹999', features: ['What is included'], cta: 'Choose' }, { name: 'Popular', price: '₹1,999', features: ['Everything in Basic', 'More'], cta: 'Choose', featured: true }] } }[b.type];
      const sec = scrubSection(cleanSection({ type: b.type, props: (t && t.props) || extra || {} }), site.profileMatch === false ? { business: site.name } : await ownerFacts(st, email), { fresh: true });
      const at = Number.isInteger(b.index) ? Math.max(0, Math.min(page.sections.length, b.index)) : Math.max(0, page.sections.length - 1);
      page.sections.splice(at, 0, sec);
      site.dirty = true;
      await S.writeSite(st, site);
      return { site: full(site, await S.versions(st, id)), section: sec };
    }
    if (sub === 'page/ai' && method === 'POST') {
      const b = json();
      const page = findPage(site, b.pageId);
      await S.snapshot(st, site, 'Before AI page edit');
      const out = await editPage(site, page, b.instruction);
      site.pages[site.pages.indexOf(page)] = out.page;
      if (out.theme) site.theme = out.theme;
      site.dirty = true;
      await S.writeSite(st, site);
      return { site: full(site, await S.versions(st, id)), credits: await creditInfo(st, email) };
    }
    if (sub === 'pages' && method === 'POST') {
      const b = json();
      if (site.pages.length >= 8) throw new HttpError(409, 'too_many_pages', 'A site can have up to 8 pages.');
      let page, ai = { used: false };
      if (b.blank) page = cleanPage({ title: clip(b.title, 40) || 'New page', slug: b.slug || b.title, sections: [site.pages[0].sections.find((s) => s.type === 'nav'), { type: 'hero', props: { variant: 'center', title: clip(b.title, 80) || 'New page', subtitle: 'Say what this page is about.' } }, site.pages[0].sections.find((s) => s.type === 'contact'), site.pages[0].sections.find((s) => s.type === 'footer')].filter(Boolean).map((s) => ({ type: s.type, props: s.props })) }, 1);
      else { if (clip(b.prompt, 1200).length < 4) throw new HttpError(400, 'short_prompt', 'Say what the landing page is for.'); ({ page, ai } = await makePage(site, b.prompt)); }
      page.id = sid('p');
      page.sections.forEach((s) => { s.id = sid('s'); });
      await S.snapshot(st, site, 'Before new page');
      site.pages = cleanPages([...site.pages, page]);
      site.dirty = true;
      await S.writeSite(st, site);
      return { site: full(site, await S.versions(st, id)), pageId: page.id, ai, credits: await creditInfo(st, email) };
    }
    const pm = sub.match(/^pages\/(p[a-f0-9]{8})$/);
    if (pm && method === 'DELETE') {
      const i = site.pages.findIndex((p) => p.id === pm[1]);
      if (i <= 0) throw new HttpError(400, 'cannot_delete', i === 0 ? 'The home page cannot be deleted.' : 'That page is not here.');
      await S.snapshot(st, site, 'Before deleting a page');
      site.pages.splice(i, 1); site.dirty = true;
      await S.writeSite(st, site);
      return { site: full(site, await S.versions(st, id)) };
    }
    if (sub === 'restore' && method === 'POST') {
      const v = (await S.versions(st, id)).find((x) => x.id === json().versionId);
      if (!v) throw new HttpError(404, 'no_version', 'That version is not here.');
      await S.snapshot(st, site, 'Before restore');
      site.pages = cleanPages(v.pages); site.theme = cleanTheme(v.theme); site.dirty = true;
      await S.writeSite(st, site);
      return { site: full(site, await S.versions(st, id)) };
    }
    if (sub === 'publish' && method === 'POST') {
      // Sites made before v2.19.2 may carry invented stats, ratings, testimonials and contact details: removed once
      // (a version is kept, so Restore brings it back), then the owner's edits are theirs.
      const owner = site.profileMatch === false ? { business: site.name } : await ownerFacts(st, email);
      if ((site.claimsV || 0) < 2) {
        await S.snapshot(st, site, 'Before removing unverified claims');
        scrubSite(site, owner, { fresh: !site.claimsV });
        for (const pg of site.pages) pg.sections = pg.sections.filter((x) => x.type !== 'stats' || (x.props.items || []).length);
        site.claimsV = 2;
      }
      for (const pg of site.pages) for (const x of pg.sections) if (x.type === 'contact') cleanContact(x, owner);
      await syncHoursOnPublish(st, email, site); // one source of truth for hours: Front Desk and the site agree
      await S.snapshot(st, site, 'Published');
      const urls = await publishSite(st, site, await secret());
      return { site: full(site, await S.versions(st, id)), urls };
    }
    if (sub === 'unpublish' && method === 'POST') {
      site.status = 'draft'; site.dirty = true;
      await S.writeSite(st, site);
      return { site: full(site, await S.versions(st, id)) };
    }
    if (sub === 'domain' && method === 'POST') {
      const { accountPlanId } = await import('../aikeys.js');
      const { isByokPlan } = await import('../pricing.js');
      if (isByokPlan(await accountPlanId(st, email))) throw new HttpError(403, 'plan_limit', 'Custom domains are part of the paid plans. Free (BYOK) publishes on a free /s/ link.');
      const host = cleanDomain(json().domain);
      if (site.domain && site.domain.name && site.domain.name !== host) { await removeDomain(site.domain.name).catch(() => {}); for (const h of [site.domain.name, 'www.' + site.domain.name]) await S.unbindHost(st, h, site); }
      const owner = await S.siteForHost(st, host);
      if (owner && owner.id !== site.id) throw new HttpError(409, 'host_taken', 'That domain is already connected to another Funnel.');
      const v = await addDomain(host);
      site.domain = { name: host, status: v.live ? 'live' : 'pending', provider: v.provider, verified: !!v.verified, misconfigured: v.misconfigured !== false, records: v.records || dnsRecords(host), addedAt: Date.now(), checkedAt: Date.now() };
      if (v.live) await bindDomain(st, site, host);
      await S.writeSite(st, site);
      return { site: full(site, await S.versions(st, id)), domain: site.domain };
    }
    if (sub === 'domain' && method === 'GET') {
      if (!site.domain) return { domain: null };
      const v = await domainStatus(site.domain.name);
      Object.assign(site.domain, { verified: !!v.verified, misconfigured: v.misconfigured !== false, records: v.records, provider: v.provider, checkedAt: Date.now() });
      const live = !!v.live;
      if (live && site.domain.status !== 'live') { await bindDomain(st, site, site.domain.name); site.domain.status = 'live'; }
      if (!live && site.domain.status === 'live') site.domain.status = 'pending';
      if (site.status === 'live' && live) await publishSite(st, site, await secret()); // canonical URLs now use the domain
      await S.writeSite(st, site);
      return { domain: site.domain, urls: urlsFor(site) };
    }
    if (sub === 'domain' && method === 'DELETE') {
      if (site.domain && site.domain.name) {
        await removeDomain(site.domain.name).catch(() => {});
        for (const h of [site.domain.name, 'www.' + site.domain.name]) await S.unbindHost(st, h, site);
      }
      site.domain = null;
      await S.writeSite(st, site);
      return { site: full(site, await S.versions(st, id)) };
    }
  } catch (e) { fail(e); }
  return undefined;
}
async function bindDomain(st, site, host) {
  await S.bindHost(st, host, site);
  if (isApex(host)) await S.bindHost(st, 'www.' + host, site);
}
