// SITE-1.0: Chief builds a one-page website for the owner's business and, after the owner approves the preview,
// the app publishes it to Vercel.
//
//   • The model only supplies words (cleanContent). It never writes HTML, CSS or code, and never supplies the
//     contact details: those come from the saved profile or from what the owner typed (resolveContact).
//   • renderSite is a fixed template: every value is escaped, there is no JavaScript, no outside file and a
//     locked-down Content-Security-Policy, so whatever text arrives, the page cannot run anything.
//   • The HTML is hashed when the owner is shown it; only that exact version can be published (runSiteDeploy).
//   • One platform token (VERCEL_TOKEN) publishes every account's site. Nothing here ever returns or logs it.
import crypto from 'node:crypto';
import './onboarding-rules.js'; // sets globalThis.OBRules (one source of truth for phone rules, CLAUDE.md rule 5)
import { isEmail } from './text.js';
import { canPublishSites } from './credits.js';
import * as SiteStore from './sites/store.js';

const parse = (v, d) => { try { return v == null ? d : (JSON.parse(v) ?? d); } catch { return d; } };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const one = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const many = (s, n) => String(s ?? '').replace(/[ \t]+/g, ' ').replace(/\n[ \t]+/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, n);
export const hashHtml = (html) => crypto.createHash('sha256').update(String(html)).digest('hex');

export const PLACEHOLDER = /\[[^\]]{2,40}\]/;
const HAS_LINK = /https?:\/\/|www\./i;
const HAS_EMAIL = /[^\s@]+@[^\s@]+\.[^\s@]+/;
// A phone number is 10 to 15 digits in one run with spaces, dots, brackets or hyphens between them. A price range such as
// "25000 - 45000" or "₹25000-45000" is two plain numbers joined by a hyphen, so it is allowed; prices and pin codes are shorter.
const HAS_PHONE = { test(s) { for (const m of String(s).matchAll(/\+?\d[\d\s().-]{8,}\d/g)) { const n = m[0].replace(/\D/g, '').length; if (n < 10 || n > 15) continue; if (/^\d{3,}\s*[-–]\s*\d{3,}$/.test(m[0])) continue; return true; } return false; } };
export const MAX = { headline: 80, tagline: 160, about: 700, sName: 60, sText: 160, hTitle: 50, hText: 140, faqQ: 120, faqA: 300, cta: 28, imgIdea: 160 };
// A page with no pictures stays under 40 KB. With three inlined JPEGs it may grow to this; over it, pictures are dropped (renderSiteFit).
export const MAX_PAGE = 700_000;
// only a JPEG data: URI can ever reach an <img src>, so no other kind of address can be put on the page
const DATA_JPEG = /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/;
export const IMG_CLASS = { hero: 'himg', about: 'aimg', banner: 'banner' };
const SLOT_SIZE = { hero: [1200, 900], about: [900, 900], banner: [1200, 440] };

// ---- 1. the words (from the model) ---------------------------------------------------------------
export function cleanContent(input) {
  const i = input && typeof input === 'object' ? input : {};
  const text = (name, v, max, { required = false, multi = false } = {}) => {
    const s = (multi ? many : one)(v, max + 200);
    if (!s) { if (required) throw new Error(`"${name}" is missing. Write it from the business knowledge, or ask the owner.`); return ''; }
    if (PLACEHOLDER.test(s)) throw new Error(`"${name}" still has a [placeholder]. Use the business knowledge, or ask the owner with ask_user. Do not publish placeholders.`);
    if (HAS_LINK.test(s) || HAS_EMAIL.test(s) || HAS_PHONE.test(s)) throw new Error(`"${name}" has a link, email address or phone number. Remove it: the app adds the contact section itself.`);
    return s.slice(0, max);
  };
  const list = (name, v, max) => (Array.isArray(v) ? v : []).filter((x) => x != null && x !== '').slice(0, max);
  try {
    const services = list('services', i.services, 8).map((s, n) => {
      const o = typeof s === 'string' ? { name: s } : s || {};
      return { name: text(`services[${n}].name`, o.name, MAX.sName, { required: true }), text: text(`services[${n}].text`, o.text, MAX.sText) };
    });
    if (!services.length) throw new Error('"services" is empty. List the services or products from the business knowledge (at least one).');
    const content = {
      headline: text('headline', i.headline, MAX.headline, { required: true }),
      tagline: text('tagline', i.tagline, MAX.tagline),
      about: text('about', i.about, MAX.about, { multi: true }),
      services,
      highlights: list('highlights', i.highlights, 4).map((h, n) => { const o = typeof h === 'string' ? { title: h } : h || {}; return { title: text(`highlights[${n}].title`, o.title, MAX.hTitle, { required: true }), text: text(`highlights[${n}].text`, o.text, MAX.hText) }; }),
      steps: list('steps', i.steps, 3).map((h, n) => { const o = typeof h === 'string' ? { title: h } : h || {}; return { title: text(`steps[${n}].title`, o.title, MAX.hTitle, { required: true }), text: text(`steps[${n}].text`, o.text, MAX.hText) }; }),
      faq: list('faq', i.faq, 5).map((f, n) => { const o = f || {}; return { q: text(`faq[${n}].q`, o.q, MAX.faqQ, { required: true }), a: text(`faq[${n}].a`, o.a, MAX.faqA, { required: true }) }; }),
      // one short line per picture saying what it shows; the picture prompt itself is built by lib/site-images.js
      imageIdeas: Object.fromEntries(['hero', 'about', 'banner'].map((s) => [s, text(`images.${s}`, (i.images && typeof i.images === 'object' ? i.images : {})[s], MAX.imgIdea)]).filter(([, v]) => v)),
      cta: text('cta', i.cta, MAX.cta) || 'Contact us',
      theme: Object.hasOwn(THEMES, i.theme) ? i.theme : 'warm',
    };
    return { ok: true, content };
  } catch (e) { return { ok: false, error: e.message }; }
}

// ---- 2. the contact (never from the model's free text) -------------------------------------------
// `said` is what the owner typed in this chat. A number or address is accepted only if it is the one saved in the
// profile or the owner typed it, and it passes the same rules as the rest of the app.
export function resolveContact({ channel, value = '', facts = {}, said = '' } = {}) {
  const ch = String(channel || '').toLowerCase(), R = globalThis.OBRules, typed = String(said || '');
  if (ch === 'whatsapp') {
    const cand = String(value || '').trim() || String(facts.phone || '').trim();
    if (!cand) return { ok: false, error: 'No WhatsApp number is saved. Ask the owner for it with ask_user.' };
    const v = R.phone(cand);
    if (!v.ok) return { ok: false, error: `"${one(cand, 30)}" is not a valid 10-digit mobile number. Ask the owner for the right one with ask_user.` };
    const full = v.value.replace(/\D/g, ''), last10 = full.slice(-10);
    const saved = String(facts.phone || '').replace(/\D/g, '').slice(-10) === last10;
    const owned = typed.replace(/[\s().-]/g, '').includes(last10);
    if (!saved && !owned) return { ok: false, error: 'That number is not the one saved in the profile and the owner did not type it. Ask the owner for it with ask_user.' };
    const hi = `Hi ${one(facts.biz, 60)}, I found your website and would like to know more.`;
    return { ok: true, channel: 'whatsapp', display: `+91 ${last10.slice(0, 5)} ${last10.slice(5)}`, label: 'Chat on WhatsApp', href: `https://wa.me/${full}?text=${encodeURIComponent(hi)}` };
  }
  if (ch === 'email') {
    const cand = String(value || '').trim() || String(facts.email || '').trim();
    if (!cand) return { ok: false, error: 'No contact email is saved. Ask the owner for it with ask_user.' };
    if (!isEmail(cand)) return { ok: false, error: `"${one(cand, 60)}" is not a valid email address. Ask the owner with ask_user.` };
    const saved = String(facts.email || '').trim().toLowerCase() === cand.toLowerCase();
    const owned = typed.toLowerCase().includes(cand.toLowerCase());
    if (!saved && !owned) return { ok: false, error: 'That email is not the one saved in the profile and the owner did not type it. Ask the owner with ask_user.' };
    return { ok: true, channel: 'email', display: cand, label: 'Email us', href: `mailto:${cand}?subject=${encodeURIComponent('Enquiry from your website')}` };
  }
  return { ok: false, error: 'contact_channel must be "whatsapp" or "email". Ask the owner which one with ask_user.' };
}

// ---- 3. the page ---------------------------------------------------------------------------------
export const THEMES = {
  warm:  { bg: '#fffaf5', ink: '#2b2118', mute: '#6b5b4d', brand: '#c2410c', on: '#ffffff', soft: '#fff1e6', line: '#f0dccb' },
  fresh: { bg: '#f7fbfa', ink: '#10231f', mute: '#4b6862', brand: '#0f766e', on: '#ffffff', soft: '#e6f4f1', line: '#cfe6e1' },
  bold:  { bg: '#0f1220', ink: '#f4f5fb', mute: '#a9aec6', brand: '#8b6cff', on: '#ffffff', soft: '#181c30', line: '#2a3050' },
  ocean: { bg: '#f5f9ff', ink: '#0f1c33', mute: '#4a5d7a', brand: '#1d4ed8', on: '#ffffff', soft: '#e8f0fe', line: '#cfdcf5' },
  rose:  { bg: '#fff7f9', ink: '#2a1620', mute: '#6e4b5a', brand: '#be185d', on: '#ffffff', soft: '#ffe8ef', line: '#f5cdd9' },
  forest: { bg: '#f6faf5', ink: '#13241a', mute: '#4c6655', brand: '#166534', on: '#ffffff', soft: '#e3f2e5', line: '#c9e2cd' },
};
const CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'";

export function renderSite({ content, contact, facts = {}, images = {} }) {
  const t = THEMES[content.theme] || THEMES.warm, biz = one(facts.biz, 80) || 'Our business';
  const img = (slot, cls, lazy) => { const p = images && images[slot]; return p && DATA_JPEG.test(String(p.uri || '')) ? `<img class="${cls}" src="${p.uri}" alt="${esc(one(p.alt, 160))}" width="${SLOT_SIZE[slot][0]}" height="${SLOT_SIZE[slot][1]}"${lazy ? ' loading="lazy"' : ''} decoding="async">` : ''; };
  const heroImg = img('hero', IMG_CLASS.hero, false), aboutImg = img('about', IMG_CLASS.about, true), bannerImg = img('banner', IMG_CLASS.banner, true);
  const paras = String(content.about || '').split(/\n\n/).filter(Boolean).map((p) => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`).join('');
  const place = [one(facts.address, 160), one(facts.city, 60)].filter(Boolean).join(', ');
  const css = `*{box-sizing:border-box}html{scroll-behavior:smooth}body{margin:0;background:${t.bg};color:${t.ink};font:16px/1.6 system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif}
a{color:inherit}.wrap{max-width:1040px;margin:0 auto;padding:0 20px}
header{position:sticky;top:0;background:${t.bg};border-bottom:1px solid ${t.line};z-index:2}header .wrap{display:flex;align-items:center;justify-content:space-between;gap:12px;height:62px}
.brand{font-weight:700;font-size:18px;letter-spacing:-.01em}.btn{display:inline-block;background:${t.brand};color:${t.on};text-decoration:none;font-weight:600;padding:12px 22px;border-radius:999px}
.btn.sm{padding:8px 16px;font-size:14px}.hero{padding-top:72px;padding-bottom:56px}.hero h1{font-size:clamp(32px,6vw,54px);line-height:1.1;margin:0 0 16px;letter-spacing:-.02em;max-width:18ch}
.hero p{font-size:clamp(17px,2.4vw,20px);color:${t.mute};max-width:44ch;margin:0 0 28px}section{padding:44px 0}h2{font-size:clamp(22px,3.4vw,30px);margin:0 0 20px;letter-spacing:-.01em}
.about p{max-width:62ch;margin:0 0 14px;color:${t.mute}}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:16px}
.card{background:${t.soft};border:1px solid ${t.line};border-radius:16px;padding:20px}.card b{display:block;font-size:17px;margin-bottom:6px}.card span{color:${t.mute};font-size:15px}
details{border-bottom:1px solid ${t.line};padding:14px 0}summary{cursor:pointer;font-weight:600}details p{margin:10px 0 0;color:${t.mute}}
img{display:block;max-width:100%;height:auto;border-radius:20px}.hero-grid{display:grid;gap:32px;align-items:center}.hero-grid.has-img{grid-template-columns:1.1fr .9fr}.himg{width:100%;aspect-ratio:4/3;object-fit:cover;box-shadow:0 18px 40px rgba(0,0,0,.14)}
.about-grid{display:grid;gap:32px;align-items:center}.about-grid.has-img{grid-template-columns:.8fr 1.2fr}.aimg{width:100%;aspect-ratio:1/1;object-fit:cover}.bannersec{padding:12px 0 44px}.banner{width:100%;aspect-ratio:1200/440;object-fit:cover}
@media(max-width:820px){.hero-grid.has-img,.about-grid.has-img{grid-template-columns:1fr}.about-grid .aimg{max-width:420px}}
.heroband{background:linear-gradient(180deg,${t.soft},${t.bg})}.eyebrow{display:inline-block;font-size:13px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:${t.brand};margin:0 0 10px}
.steps{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:16px;counter-reset:s}.step{position:relative;background:${t.soft};border:1px solid ${t.line};border-radius:16px;padding:20px 20px 20px 68px}
.step::before{counter-increment:s;content:counter(s);position:absolute;left:18px;top:18px;width:36px;height:36px;border-radius:50%;background:${t.brand};color:${t.on};font-weight:700;display:flex;align-items:center;justify-content:center}
.step b{display:block;font-size:17px;margin-bottom:6px}.step span{color:${t.mute};font-size:15px}.find p{margin:0 0 6px;color:${t.mute}}.find .place{color:${t.ink};font-weight:600;font-size:18px}
.contact{background:${t.soft};border-top:4px solid ${t.brand};text-align:center;padding:56px 0}.contact p{color:${t.mute};margin:0 0 20px}.contact .where{margin:18px 0 0;font-size:14px}
footer{padding:26px 0;color:${t.mute};font-size:14px;text-align:center}@media(max-width:560px){.hero{padding-top:48px;padding-bottom:36px}header .btn.sm{display:none}}`;
  const services = content.services.map((s) => `<div class="card"><b>${esc(s.name)}</b>${s.text ? `<span>${esc(s.text)}</span>` : ''}</div>`).join('');
  const hi = (content.highlights || []).map((h) => `<div class="card"><b>${esc(h.title)}</b>${h.text ? `<span>${esc(h.text)}</span>` : ''}</div>`).join('');
  const steps = (content.steps || []).map((s) => `<div class="step"><b>${esc(s.title)}</b>${s.text ? `<span>${esc(s.text)}</span>` : ''}</div>`).join('');
  const faq = (content.faq || []).map((f) => `<details><summary>${esc(f.q)}</summary><p>${esc(f.a)}</p></details>`).join('');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${CSP}">
<title>${esc(biz)}${place ? ' · ' + esc(one(facts.city, 60) || place) : ''}</title>
<meta name="description" content="${esc(one(content.tagline || content.headline, 155))}">
<style>${css}</style></head><body>
<header><div class="wrap"><div class="brand">${esc(biz)}</div><a class="btn sm" href="#contact">${esc(content.cta)}</a></div></header>
<main>
<div class="heroband"><div class="wrap hero"><div class="hero-grid${heroImg ? ' has-img' : ''}"><div class="hero-text">${one(facts.city, 60) ? `<span class="eyebrow">${esc(one(facts.city, 60))}</span>` : ''}<h1>${esc(content.headline)}</h1>${content.tagline ? `<p>${esc(content.tagline)}</p>` : ''}<a class="btn" href="#contact">${esc(content.cta)}</a></div>${heroImg}</div></div></div>
${paras ? `<section class="about"><div class="wrap"><div class="about-grid${aboutImg ? ' has-img' : ''}">${aboutImg}<div><h2>About us</h2>${paras}</div></div></div></section>` : ''}
<section><div class="wrap"><h2>What we offer</h2><div class="grid">${services}</div></div></section>
${steps ? `<section><div class="wrap"><h2>How it works</h2><div class="steps">${steps}</div></div></section>` : ''}
${hi ? `<section><div class="wrap"><h2>Why choose us</h2><div class="grid">${hi}</div></div></section>` : ''}
${faq ? `<section><div class="wrap"><h2>Questions</h2>${faq}</div></section>` : ''}
${bannerImg ? `<section class="bannersec"><div class="wrap">${bannerImg}</div></section>` : ''}
${place ? `<section class="find"><div class="wrap"><h2>Find us</h2><p class="place">${esc(place)}</p></div></section>` : ''}
<section class="contact" id="contact"><div class="wrap"><h2>Get in touch</h2><p>${contact.channel === 'whatsapp' ? 'Message us on WhatsApp and we will reply as soon as we can.' : 'Send us an email and we will reply as soon as we can.'}</p>
<a class="btn" href="${esc(contact.href)}">${esc(contact.label)}</a><p class="where">${esc(contact.display)}</p></div></section>
</main>
<footer><div class="wrap">© ${new Date().getFullYear()} ${esc(biz)}</div></footer>
</body></html>`;
}

// The page with its pictures, kept under MAX_PAGE: if it is too big, the least important pictures go first (banner, about, hero).
export function renderSiteFit({ content, contact, facts = {}, images = {} }) {
  const left = { ...images }; let html = renderSite({ content, contact, facts, images: left });
  for (const slot of ['banner', 'about', 'hero']) { if (html.length <= MAX_PAGE) break; delete left[slot]; html = renderSite({ content, contact, facts, images: left }); }
  return { html, images: left, dropped: Object.keys(images).filter((s) => !left[s]) };
}

// ---- 4. Vercel -----------------------------------------------------------------------------------
// One stable project per account, so publishing again updates the same site instead of making a new one.
export function projectName(biz, email) {
  const slug = String(biz || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 40).replace(/-$/, '');
  const id = crypto.createHash('sha256').update('aaas-site:' + String(email || '').toLowerCase()).digest('hex').slice(0, 6);
  return `site-${slug ? slug + '-' : ''}${id}`.replace(/-+/g, '-');
}

export async function deployToVercel({ token, teamId = '', name, html, base = process.env.VERCEL_API_BASE || 'https://api.vercel.com', fetchImpl = fetch, pollMs = 1500, maxMs = 40_000 }) {
  const q = teamId ? `?teamId=${encodeURIComponent(teamId)}` : '';
  const headers = { authorization: 'Bearer ' + token, 'content-type': 'application/json' };
  const fail = async (r, what) => {
    let msg = ''; try { msg = (await r.json())?.error?.message || ''; } catch { /* not json */ }
    msg = String(msg).split(token).join('***').slice(0, 200);
    if (r.status === 401 || r.status === 403) throw new Error('Vercel rejected the platform token (VERCEL_TOKEN). An admin needs to check it in Settings.');
    throw new Error(`Vercel refused to ${what} (${r.status})${msg ? ': ' + msg : ''}.`);
  };
  const r = await fetchImpl(`${base}/v13/deployments${q}`, { method: 'POST', headers, body: JSON.stringify({ name, files: [{ file: 'index.html', data: html }], projectSettings: { framework: null }, target: 'production' }) });
  if (!r.ok) await fail(r, 'publish the page');
  let d = await r.json();
  const started = Date.now();
  const host = (x) => (Array.isArray(x.alias) && x.alias[0]) || x.url || '';
  while (d.readyState !== 'READY' && !['ERROR', 'CANCELED'].includes(d.readyState) && Date.now() - started < maxMs) {
    await new Promise((res) => setTimeout(res, pollMs));
    const p = await fetchImpl(`${base}/v13/deployments/${encodeURIComponent(d.id)}${q}`, { headers });
    if (!p.ok) break;
    d = { ...d, ...(await p.json()) };
  }
  if (['ERROR', 'CANCELED'].includes(d.readyState)) throw new Error('Vercel could not build the page (' + String(d.readyState).toLowerCase() + ').');
  const h = String(host(d)).replace(/^https?:\/\//, '');
  if (!h) throw new Error('Vercel did not return an address for the page.');
  return { id: d.id, url: 'https://' + h, ready: d.readyState === 'READY' };
}

// Runs when the owner presses Approve on the preview. Publishes exactly the page they were shown.
export async function runSiteDeploy({ st, email, a }) {
  if ((process.env.APPROVAL_SITE || '').trim() === 'block') throw new Error('Publishing Funnels is turned off in Settings → Approvals & safety.');
  if (!(await canPublishSites(st, email))) throw new Error('Publishing a Funnel is part of the paid plans. You can keep the preview. Upgrade in Plan & credits to publish it.');
  const token = (process.env.VERCEL_TOKEN || '').trim();
  if (typeof a.preview !== 'string' || !a.hash || hashHtml(a.preview) !== a.hash) throw new Error('This page changed after you saw it, so it was not published. Ask Chief to build it again.');
  const key = 'as_site:' + email, row = parse((await st.get(key))?.v, {}) || {};
  const day = new Date().toISOString().slice(0, 10), used = row.day === day ? Number(row.n) || 0 : 0, limit = Math.max(1, Number(process.env.SITE_DAILY_LIMIT) || 5);
  if (used >= limit) throw new Error(`Daily publishing limit reached (${limit} a day). It resets at midnight UTC.`);
  let out;
  let siteId = row.siteId || '';
  let slug = row.slug || '';
  if (token) {
    out = await deployToVercel({ token, teamId: (process.env.VERCEL_TEAM_ID || '').trim(), name: row.name || a.project, html: a.preview, maxMs: Number(process.env.SITE_POLL_MS) || 40_000, pollMs: Number(process.env.SITE_POLL_MS) ? 50 : 1500 });
  } else {
    // No external VERCEL_TOKEN configured: publish cleanly to the built-in /s/<slug> host.
    const existing = siteId ? await SiteStore.readSite(st, siteId) : null;
    siteId = existing && existing.email === email ? existing.id : SiteStore.newId();
    const baseName = row.name || a.project || 'site';
    slug = existing && existing.email === email && existing.slug ? existing.slug : await SiteStore.claimSlug(st, siteId, baseName);
    const siteRec = existing && existing.email === email
      ? { ...existing, name: baseName, slug, status: 'live', publishedAt: Date.now() }
      : { id: siteId, email, name: baseName, slug, status: 'live', hosts: [], pages: [], createdAt: Date.now(), publishedAt: Date.now() };
    await SiteStore.writeSite(st, siteRec);
    await SiteStore.writePublished(st, siteId, { at: Date.now(), pages: { '': a.preview } });
    const appBase = String(process.env.APP_URL || '').trim().replace(/\/+$/, '');
    const pathUrl = '/s/' + slug;
    out = { id: siteId, url: appBase ? appBase + pathUrl : pathUrl, path: pathUrl, slug, ready: true, hosted: 'builtin' };
  }
  const history = [{ at: Date.now(), hash: a.hash, url: out.url, id: out.id }, ...(Array.isArray(row.history) ? row.history : [])].slice(0, 20);
  await st.put(key, JSON.stringify({ name: row.name || a.project, siteId: siteId || undefined, slug: slug || undefined, url: out.url, hash: a.hash, at: Date.now(), day, n: used + 1, history }), Date.now());
  return out;
}
