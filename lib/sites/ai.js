// Prompt → site JSON, and "change this with AI". Runs inside the signed-in user's AI context (lib/aikeys.js
// withAiFor), so hosted accounts are routed to the build tier (meta.task) and billed in credits by the ledger.
import { complete, llmReady, mockOn } from '../llm.js';
import { SECTION_TYPES, ICONS, FONTS, cleanSection, cleanPage, cleanPages, cleanTheme, parseJson, clip, sid } from './schema.js';
import { templateSite, pickNiche, guessFacts, NICHES } from './templates.js';
import { scrubSite, PH } from './claims.js';

// Website builds and edits: Gemini 2.5 Flash-Lite by default (half the price of Claude Haiku 5.5, tested 1 Dec 2026:
// a full site ~0.25 credits, an edit ~0.05). SITE_MODEL overrides; Haiku stays the fallback through the build route.
export const siteModel = () => String(process.env.SITE_MODEL || 'google/gemini-2.5-flash-lite').trim();
const STOP = new Set(['no_credits', 'ai_paused', 'monthly_cap']);
export const aiAvailable = () => llmReady() && !mockOn();

const SCHEMA = `Section types and props (use only these keys):
- nav {brand, links:[{label,href}], cta:{label,href}}
- hero {variant:"split"|"center", eyebrow, title (max 9 words), subtitle (1-2 sentences), cta:{label,href}, cta2:{label,href}, badges:[3 short points about how it works, no numbers, e.g. "Easy online booking"]}
- stats {items:[{value,label}]} (only numbers the owner gave; otherwise do not use this section)
- features {title, subtitle, items:[{icon, title, text, price}] 3-6} icon one of: ${ICONS.join(', ')}
- about {title, text (60-110 words), points:[4 short points]}
- steps {title, items:[{title,text}] x3}
- testimonials {title, items:[{quote,name,role}]} (only real quotes the owner gave; otherwise do not use this section)
- pricing {title, subtitle, plans:[{name, price (use ₹, only prices the owner gave, else empty string), period, features:[..], cta, featured:boolean}] 2-3}
- gallery {title, images:[{caption}] x6}
- team {title, members:[{name, role}]} (only people the owner named)
- faq {title, items:[{q,a}] 3-6}
- cta {title, subtitle, button:{label,href}}
- contact {title, subtitle, phone, whatsapp, email, address, hours, button, form:true} (only the owner's own details, else empty strings)
- footer {text, links:[{label,href}]}
Links: use "#contact", "#services", "#about", "#reviews", "#pricing", "#faq", or "/<page-slug>".`;

const THEME = `theme {primary:"#rrggbb" (rich, readable with white text), accent:"#rrggbb", font: one of ${Object.keys(FONTS).join('|')}, mode: light|warm|dark, radius: sharp|soft|round}`;

function finishPage(page, { home = false, name = '' } = {}) {
  const s = page.sections;
  if (home && !s.some((x) => x.type === 'nav')) s.unshift(cleanSection({ type: 'nav', props: { brand: name, links: [{ label: 'Services', href: '#services' }, { label: 'Contact', href: '#contact' }], cta: { label: 'Contact us', href: '#contact' } } }));
  if (!s.some((x) => x.type === 'contact')) {
    const at = s.findIndex((x) => x.type === 'footer');
    const c = cleanSection({ type: 'contact', props: { title: 'Get in touch', subtitle: 'Leave your details and we will call you back.', form: true } });
    if (at >= 0) s.splice(at, 0, c); else s.push(c);
  }
  if (!s.some((x) => x.type === 'footer')) s.push(cleanSection({ type: 'footer', props: { text: `© ${new Date().getFullYear()} ${name}` } }));
  return page;
}

async function ask(prompt, max) {
  try {
    const out = await complete(prompt, { max, meta: { agent: 'website', task: 'build', prefer: siteModel() } });
    return { json: parseJson(out.text), model: out.model || '', provider: out.provider };
  } catch (e) {
    if (STOP.has(e.code)) throw e; // out of credits / paused / capped: the route answers 402 with a recharge hint
    return { json: null, error: String(e.message || e).slice(0, 160) };
  }
}

export const NO_CLAIMS = `STRICT RULE: never invent facts. No statistics or counts (e.g. "500+ happy clients", "98% success"), no years in business, no ratings or stars, no reviews or testimonials, no awards or certifications, no prices, no phone numbers, emails or addresses, no staff names. Use ONLY the facts in OWNER FACTS and the description. If a fact is missing, leave the field as an empty string or leave the section out. Describe services and how it works instead.`;

function ownerBlock(owner) {
  const o = owner || {};
  const f = { business: o.business || '', city: o.city || '', address: o.address || '', phone: o.phone || '', email: o.email || '', hours: o.hours || '', services: o.services || [], prices: (o.servicePrices || []).map((x) => x.name + ': ₹' + x.price).join(', ') || o.prices || '' };
  return 'OWNER FACTS (the only facts you may state): ' + JSON.stringify(f);
}

export function sitePrompt(text, owner) {
  return `AIDENTIFY_SITEV2_JSON
You are a senior conversion copywriter and web designer for Indian small businesses (clinics, salons, coaches, real-estate brokers, agencies, local shops).
Write a complete, specific, persuasive one-page website for the business below: clear services, how it works, local context, short sentences. No lorem ipsum.
${NO_CLAIMS}
Return ONLY one compact JSON object (no prose, no indentation):
{"name": business name, "niche": one of ${Object.keys(NICHES).join('|')}, ${THEME}, "pages":[{"title":"Home","slug":"","seo":{"title": max 60 chars,"description": max 155 chars},"sections":[{"type":..., "props":{...}}, ...]}]}
Use 8-10 sections in this order: nav, hero, features, about, steps (or pricing only with owner prices), faq, cta, contact, footer.
${SCHEMA}

${ownerBlock(owner)}

Business description:
${clip(text, 2000)}`;
}

// After generation: owner facts in, invented claims out, a placeholder testimonials section for the owner to fill.
export function finishClaims(model, owner) {
  const o = owner || {};
  scrubSite(model, o, { fresh: true });
  const home = model.pages && model.pages[0];
  if (home && !home.sections.some((x) => x.type === 'testimonials')) {
    const at = home.sections.findIndex((x) => x.type === 'faq' || x.type === 'cta' || x.type === 'contact');
    const sec = cleanSection({ type: 'testimonials', props: { title: 'What our customers say', items: [{ quote: PH.quote, name: PH.name }, { quote: PH.quote, name: PH.name }] } });
    if (at >= 0) home.sections.splice(at, 0, sec); else home.sections.push(sec);
  }
  if (home) home.sections = home.sections.filter((x) => x.type !== 'stats'); // no numbers section until the owner adds real ones
  return model;
}

export async function generateSite(...a) { const { meterAction } = await import('../gateway.js'); return meterAction('website_build', {}, () => generateSite0(...a)); }
async function generateSite0(prompt, { niche: hint = '', owner = null } = {}) {
  const text = clip(prompt, 2000);
  const niche = pickNiche(text, hint);
  const facts = guessFacts(text);
  const o = owner || {};
  const base = templateSite(niche, { ...facts, name: facts.name || o.business || '', city: facts.city || o.city || '', phone: o.phone || '' });
  if (!aiAvailable()) return { ...finishClaims(base, o), ai: { used: false, reason: mockOn() ? 'mock' : 'no_ai' } };
  const r = await ask(sitePrompt(text, o), 6000);
  const j = r.json;
  if (!j || !Array.isArray(j.pages) || !j.pages.length) return { ...finishClaims(base, o), ai: { used: false, reason: 'bad_reply', error: r.error } };
  const pages = cleanPages(j.pages);
  if (pages[0].sections.length < 4) return { ...finishClaims(base, o), ai: { used: false, reason: 'thin_reply' } };
  const name = clip(j.name, 60) || base.name;
  finishPage(pages[0], { home: true, name });
  const model = finishClaims({ name, pages }, { ...o, business: o.business || name });
  return { name, niche: NICHES[j.niche] ? j.niche : niche, theme: cleanTheme({ ...base.theme, ...(j.theme || {}) }), pages: model.pages, ai: { used: true, model: r.model } };
}

export async function editSection(...a) { const { meterAction } = await import('../gateway.js'); return meterAction('website_edit', {}, () => editSection0(...a)); }
async function editSection0(site, section, instruction) {
  const say = clip(instruction, 600);
  if (!aiAvailable()) { const e = new Error('AI editing needs AI turned on for this account. You can still click any text to edit it.'); e.status = 503; e.code = 'ai_off'; throw e; }
  const q = `AIDENTIFY_SITEV2_JSON
You edit one section of a small-business website. Business: ${site.name} (${site.niche}).
Section type: ${section.type} (${SECTION_TYPES[section.type]}). Current props JSON:
${JSON.stringify(section.props)}
Instruction from the owner: ${say}
Return ONLY the full updated props JSON object for the same section type. Keep keys you do not change.
${NO_CLAIMS}
${SCHEMA}`;
  const r = await ask(q, 2500);
  const props = r.json && (r.json.props && typeof r.json.props === 'object' ? r.json.props : r.json);
  const next = props && cleanSection({ id: section.id, type: section.type, props });
  if (!next) { const e = new Error('The AI reply could not be used. Try saying it another way.'); e.status = 502; e.code = 'ai_bad_reply'; throw e; }
  return next;
}

export async function makePage(...a) { const { meterAction } = await import('../gateway.js'); return meterAction('website_edit', {}, () => makePage0(...a)); }
async function makePage0(site, prompt) {
  const say = clip(prompt, 1200);
  const home = site.pages[0];
  const contact = home.sections.find((s) => s.type === 'contact');
  const fallback = () => {
    const keep = home.sections.filter((s) => ['nav', 'features', 'testimonials', 'faq', 'footer'].includes(s.type)).map((s) => ({ type: s.type, props: s.props }));
    const hero = { type: 'hero', props: { variant: 'center', eyebrow: 'Limited-time offer', title: clip(say, 90) || 'A special offer for you', subtitle: `Book with ${site.name} today. Leave your number and we will call you back.`, cta: { label: 'Claim the offer', href: '#contact' }, badges: ['No spam', 'Quick call back'] } };
    const secs = [keep.find((s) => s.type === 'nav'), hero, keep.find((s) => s.type === 'features'), keep.find((s) => s.type === 'testimonials'), { type: 'cta', props: { title: 'Spots are limited', subtitle: 'Reserve yours in under a minute.', button: { label: 'Claim the offer', href: '#contact' } } }, contact && { type: 'contact', props: contact.props }, keep.find((s) => s.type === 'footer')].filter(Boolean);
    return { title: clip(say, 40) || 'Offer', slug: '', seo: { title: clip(say, 60), description: '' }, sections: secs };
  };
  let raw = null, ai = { used: false };
  if (aiAvailable()) {
    const q = `AIDENTIFY_SITEV2_JSON
Create a focused landing page (one goal: get the visitor to leave their details) for ${site.name} (${site.niche}).
Brand facts from their home page: ${JSON.stringify(home.sections.filter((s) => ['hero', 'features', 'contact'].includes(s.type)).map((s) => s.props)).slice(0, 3000)}
What the owner wants: ${say}
Return ONLY JSON: {"title": short page name, "slug": url-slug, "seo":{"title","description"}, "sections":[...]} with 6-9 sections: nav, hero (variant center), features or steps, pricing if relevant, faq, cta, contact, footer.
${NO_CLAIMS}
${SCHEMA}`;
    const r = await ask(q, 4500);
    if (r.json && Array.isArray(r.json.sections) && r.json.sections.length >= 3) { raw = r.json; ai = { used: true, model: r.model }; }
  }
  const page = cleanPage(raw || fallback(), 1);
  finishPage(page, { name: site.name });
  return { page, ai };
}

export async function editPage(...a) { const { meterAction } = await import('../gateway.js'); return meterAction('website_edit', {}, () => editPage0(...a)); }
async function editPage0(site, page, instruction) {
  const say = clip(instruction, 800);
  if (!aiAvailable()) { const e = new Error('AI editing needs AI turned on for this account. You can still click any text to edit it.'); e.status = 503; e.code = 'ai_off'; throw e; }
  const q = `AIDENTIFY_SITEV2_JSON
You update a small-business web page. Business: ${site.name} (${site.niche}). Current theme: ${JSON.stringify(site.theme)}.
Current sections JSON: ${JSON.stringify(page.sections.map((s) => ({ type: s.type, props: s.props })))}
Owner's instruction: ${say}
Return ONLY JSON: {"theme": {...same keys, only if the instruction is about look/colours/fonts, else omit}, "sections":[...full updated list...]}
${NO_CLAIMS} Keep any text the owner already wrote, including bracketed placeholders like [Add a real testimonial from a customer].
${THEME}
${SCHEMA}`;
  const r = await ask(q, 6000);
  if (!r.json || !Array.isArray(r.json.sections) || r.json.sections.length < 2) { const e = new Error('The AI reply could not be used. Try saying it another way.'); e.status = 502; e.code = 'ai_bad_reply'; throw e; }
  const next = cleanPage({ ...page, sections: r.json.sections }, page.slug ? 1 : 0);
  next.slug = page.slug; next.id = page.id; next.title = page.title; next.seo = page.seo;
  finishPage(next, { home: !page.slug, name: site.name });
  return { page: next, theme: r.json.theme ? cleanTheme({ ...site.theme, ...r.json.theme }) : null };
}
export { sid };
