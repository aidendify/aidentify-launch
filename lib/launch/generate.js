// Prompt to a filled template. One cheap completion, cached. Heuristic fills the page when AI is off or capped.
import crypto from 'node:crypto';
import { aiScope, complete, llmReady } from '../llm.js';
import { TEMPLATES } from './templates.js';
import { aiCap } from './plans.js';
import { aiUsed, bumpAi, readCache, writeCache, readPlan } from './store.js';

const clip = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const title = (s) => clip(s, 80).replace(/\b([a-z])/g, (m) => m.toUpperCase());

export function pickTemplate(text, hint) {
  if (hint && TEMPLATES[hint]) return hint;
  const t = String(text || '').toLowerCase();
  if (/\b(cafe|coffee|bakery|restaurant|bistro)\b/.test(t)) return 'cafe';
  if (/\b(clinic|dental|dentist|doctor|physio|therapy|hospital)\b/.test(t)) return 'clinic';
  if (/\b(coach|consultant|course|tutor|mentor)\b/.test(t)) return 'coach';
  if (/\b(real estate|property|homes|realtor|flat|apartment)\b/.test(t)) return 'property';
  if (/\b(studio|photographer|portfolio|design|architect)\b/.test(t)) return 'studio';
  return 'local';
}

function grab(text, re) {
  const m = String(text || '').match(re);
  if (!m) return '';
  let n = m[1].trim();
  const stop = /\s+(that|which|who|serving|serves|offering|with|for|and|in|from|the|a)$/i;
  while (stop.test(n)) n = n.replace(stop, '');
  return n.trim();
}

export function draftFromPrompt(prompt, templateHint) {
  const text = clip(prompt, 2000);
  const template = pickTemplate(text, templateHint);
  const called = grab(text, /\b(?:called|named)\s+["']?([a-zA-Z0-9][\w'&-]*(?:\s+(?!that\b|which\b|who\b|serving\b|serves\b|in\b|for\b|with\b|and\b|from\b)[a-zA-Z0-9][\w'&-]*){0,3})/i);
  const quoted = grab(text, /["“]([^"”]{2,48})["”]/);
  const businessName = title(called || quoted || 'Your business');
  const cityWord = text.match(/\b(?:in|from)\s+([A-Za-z][a-zA-Z]+)\b/i);
  const city = cityWord && !/^(called|named|the|a|an)$/i.test(cityWord[1]) ? title(cityWord[1]) : '';
  const offer = grab(text, /\b(?:serves|serving|offering|sells|selling|specialises in|specializes in)\s+(.{8,120})/i);
  const theme = TEMPLATES[template];
  const serviceTitles = offer
    ? offer.split(/,| and /i).map((s) => title(s.trim())).filter((s) => s.length > 2).slice(0, 3)
    : defaultServices(template);
  const services = (serviceTitles.length ? serviceTitles : defaultServices(template)).map((t) => ({ title: t, text: `${businessName} helps people with ${t.toLowerCase()}${city ? ' in ' + city : ''}.` }));
  return {
    template,
    businessName,
    tagline: city ? `${theme.name} in ${city}` : theme.name,
    headline: businessName === 'Your business' ? 'A website that sounds like you' : `Welcome to ${businessName}`,
    subhead: clip(text, 180) || `Tell people what ${businessName} does, and invite them in.`,
    about: `${businessName} is ${text ? text.charAt(0).toLowerCase() + text.slice(1) : 'a local business'}. This page gives visitors a clear next step.`,
    services,
    testimonials: [
      { quote: `Working with ${businessName} was straightforward and warm.`, name: 'A neighbour' },
      { quote: 'I knew what to expect before I walked in.', name: 'A regular' },
    ],
    cta: template === 'clinic' || template === 'coach' ? 'Book a time' : 'Get in touch',
    phone: '',
    email: '',
    address: city || '',
    city,
    hours: template === 'cafe' ? 'Tue to Sun, 8am to 6pm' : 'Mon to Sat, 9am to 6pm',
    gallery: template === 'studio' ? [{ caption: 'Recent work' }, { caption: 'In the studio' }, { caption: 'Detail' }] : [],
    primary: theme.primary,
  };
}

function defaultServices(template) {
  return {
    cafe: ['Filter coffee', 'Fresh bakes', 'A quiet table'],
    clinic: ['First visit', 'Follow-up care', 'A clear answer'],
    coach: ['A first conversation', 'A practical plan', 'Steady check-ins'],
    property: ['Homes for sale', 'Local guidance', 'A viewing'],
    studio: ['Brand work', 'A portrait session', 'A small website'],
    local: ['The main service', 'A smaller job', 'A quick question'],
  }[template] || ['The main service'];
}

export function mockSiteJson(prompt) {
  const desc = String(prompt || '').split('Description:').pop() || prompt;
  return JSON.stringify(draftFromPrompt(desc));
}

const HEX = /^#[0-9a-fA-F]{6}$/;
function mergeContent(base, extra) {
  const out = { ...base };
  if (!extra || typeof extra !== 'object') return out;
  for (const k of ['businessName', 'tagline', 'headline', 'subhead', 'about', 'cta', 'phone', 'email', 'address', 'city', 'hours']) {
    if (typeof extra[k] === 'string' && extra[k].trim()) out[k] = clip(extra[k], k === 'about' ? 800 : 180);
  }
  if (HEX.test(extra.primary || '')) out.primary = extra.primary;
  if (Array.isArray(extra.services)) out.services = extra.services.slice(0, 6).map((s) => ({ title: clip(s.title, 60), text: clip(s.text, 240) })).filter((s) => s.title);
  if (Array.isArray(extra.testimonials)) out.testimonials = extra.testimonials.slice(0, 3).map((s) => ({ quote: clip(s.quote, 240), name: clip(s.name, 60) })).filter((s) => s.quote);
  if (Array.isArray(extra.gallery)) out.gallery = extra.gallery.slice(0, 6).map((s) => ({ caption: clip(s.caption || s, 80) })).filter((s) => s.caption);
  return out;
}
function parseJson(text) {
  const raw = String(text || '');
  const start = raw.indexOf('{'), end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try { return JSON.parse(raw.slice(start, end + 1)); } catch { return null; }
}

export function cacheHash(prompt, template) {
  return crypto.createHash('sha256').update('v1|' + template + '|' + clip(prompt, 2000).toLowerCase()).digest('hex');
}

export async function fillContent(st, email, prompt, templateHint) {
  const template = pickTemplate(prompt, templateHint);
  const base = draftFromPrompt(prompt, template);
  const plan = await readPlan(st, email);
  const cap = aiCap(plan);
  const used = await aiUsed(st, email);
  const hash = cacheHash(prompt, template);
  const cached = await readCache(st, hash);
  if (cached && cached.businessName) return { content: { ...cached, template }, ai: { used: false, cached: true, capped: false, calls: used, cap } };
  if (!llmReady() || used >= cap) return { content: base, ai: { used: false, cached: false, capped: used >= cap, calls: used, cap } };
  const promptText = `AIDENTIFY_SITE_JSON\nReturn only a JSON object for a small business website. Keys: businessName, tagline, headline, subhead, about, services (3 items with title and text), testimonials (2 items with quote and name), cta, phone, email, address, city, hours, primary (hex colour).\nTemplate: ${template}\nDescription:\n${clip(prompt, 2000)}`;
  try {
    // Hosted (AI credits on): the build runs in the customer's own AI context, so Auto mode routes it as a "build" and it is
    // charged in credits. Otherwise it keeps the old shared-key scope.
    const { creditsOn } = await import('../credits.js');
    const run = () => complete(promptText, { max: 900, meta: { agent: 'website', task: 'build' } });
    const out = creditsOn() ? await run() : await aiScope({}, run);
    const calls = await bumpAi(st, email);
    const merged = mergeContent(base, parseJson(out.text));
    merged.template = template;
    await writeCache(st, hash, merged);
    return { content: merged, ai: { used: true, cached: false, capped: false, calls, cap, provider: out.provider } };
  } catch {
    return { content: base, ai: { used: false, cached: false, capped: false, calls: used, cap, error: true } };
  }
}

export function applyInstruction(content, text) {
  const say = clip(text, 500);
  const next = { ...content, services: (content.services || []).map((s) => ({ ...s })), testimonials: (content.testimonials || []).map((s) => ({ ...s })), gallery: (content.gallery || []).map((s) => ({ ...s })) };
  let note = '';
  const field = say.match(/^(?:please\s+)?(?:change|set|update|make)\s+the\s+(headline|tagline|subhead|about|cta|phone|email|address|hours|city)\s+(?:to|as|:)\s+(.+)$/i);
  if (field) {
    const key = field[1].toLowerCase();
    next[key] = clip(field[2], key === 'about' ? 800 : 180);
    note = `Updated the ${key}.`;
    return { content: next, note, handled: true };
  }
  const tmpl = say.match(/(?:use|switch to|try)\s+(?:the\s+)?(cafe|clinic|coach|local|property|studio|real estate)\b/i);
  if (tmpl) {
    const id = tmpl[1].toLowerCase() === 'real estate' ? 'property' : tmpl[1].toLowerCase();
    next.template = id;
    next.primary = TEMPLATES[id].primary;
    note = `Switched to the ${TEMPLATES[id].name} template.`;
    return { content: next, note, handled: true };
  }
  if (/\badd\s+(?:a\s+)?gallery\b/i.test(say)) {
    next.gallery = next.gallery.length ? next.gallery : [{ caption: 'The space' }, { caption: 'The work' }, { caption: 'A detail' }];
    note = 'Added a gallery.';
    return { content: next, note, handled: true };
  }
  const svc = say.match(/\badd\s+(?:a\s+)?service\s+(?:called\s+)?["']?(.+?)["']?$/i);
  if (svc) {
    next.services.push({ title: clip(svc[1], 60), text: `Ask us about ${clip(svc[1], 60)}.` });
    note = 'Added a service.';
    return { content: next, note, handled: true };
  }
  return { content: next, note: '', handled: false };
}
