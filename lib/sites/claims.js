// No invented claims (v2.19.2). Generated websites must not make up numbers, ratings, testimonials, awards,
// years in business, prices, emails, phone numbers or addresses. Facts come only from the owner's own data
// (business profile: name, phone, email, city, address, services and prices). Anything else becomes a marked
// placeholder ("[Add a real testimonial]") the owner sees in the editor; placeholders never show on the
// published site (render.js drops them, and a section left empty is not shown at all).

import { parseHours, fmtHours, splitPlaceHours } from '../hours.js';
const PH_RE = /^\s*\[[^\]]{2,80}\]\s*$/;
export const PH = {
  quote: '[Add a real testimonial from a customer]', name: '[Customer name]', role: '',
  phone: '[Add your phone number]', email: '[Add your email]', address: '[Add your address]', hours: '[Add your opening hours]',
  stat: '[Add a real number]', statLabel: '[What it counts]', price: '[Add price]', member: '[Team member name]', memberRole: '[Role]',
};
export const isPlaceholder = (v) => typeof v === 'string' && PH_RE.test(v);
const SAMPLE_PHONE = /^(\+?91)?\s*9?0{9,10}$/;

// A sentence or short item that claims a number, rating, award, review count or time in business.
const CLAIM_RES = [
  /\b\d[\d,.]*\s*\+/, // 500+, 10+ years
  /\b\d[\d,.]*\s*%/, // 98% success
  /\b\d(?:\.\d)?\s*(?:★|\*|stars?\b|\/\s*5\b)/i, // 4.9★, 5 stars, 4.8/5
  /★/,
  /\b(?:rating|rated|reviews?)\b[^.]{0,30}\b\d/i,
  /\b\d[\d,.]*\s*(?:k|lakh|lakhs|crore|cr)?\s*\+?\s*(?:happy|satisfied|delighted)?\s*(?:clients?|customers?|patients?|families|brands|students|smiles|projects|deals|homes|members|businesses)\b/i,
  /\b(?:over|more than|nearly|almost|since)\s+\d/i,
  /\b\d+\s*(?:years?|yrs?|decades?)\b/i,
  /\b(?:since|est\.?|established(?: in)?)\s*(?:19|20)\d\d\b/i,
  /\baward(?:s|ed)?\b|\bwinner\b|\bno\.?\s*1\b|\bnumber one\b|(?:^|\s)#1\b|\bcertified by\b|\baccredited\b|\bISO\s*\d/i,
  /\b(?:happy|satisfied) (?:clients|customers|patients)\b/i,
];
export const hasClaim = (s) => CLAIM_RES.some((r) => r.test(String(s || '')));
const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const PHONE_RE = /(?:\+?\d[\d\s-]{7,}\d)/g;
const MONEY_RE = /(?:₹|rs\.?\s?|inr\s?)\s*(\d[\d,]*)/gi;
const digits = (s) => String(s || '').replace(/\D/g, '');

export function ownerPrices(owner) {
  const out = new Set();
  for (const sp of owner.servicePrices || []) out.add(String(Math.round(Number(sp.price) || 0)));
  for (const m of String(owner.prices || '').matchAll(/(\d[\d,]*)/g)) out.add(digits(m[1]));
  return out;
}
function textOk(s, owner, prices) {
  const t = String(s || '');
  if (hasClaim(t)) return false;
  for (const m of t.match(EMAIL_RE) || []) if (m.toLowerCase() !== String(owner.email || '').toLowerCase()) return false;
  for (const m of t.match(PHONE_RE) || []) { const d = digits(m); if (d.length >= 8 && (!owner.phone || d.slice(-10) !== digits(owner.phone).slice(-10))) return false; }
  for (const m of t.matchAll(MONEY_RE)) if (!prices.has(digits(m[1]))) return false;
  return true;
}
// Drop the sentences that make a claim; keep the rest of a paragraph.
export function scrubText(s, owner, prices = ownerPrices(owner)) {
  const t = String(s || '');
  if (!t || isPlaceholder(t)) return t;
  const parts = t.match(/[^.!?]+[.!?]*\s*/g) || [t];
  return parts.filter((p) => textOk(p, owner, prices)).join('').trim();
}
const short = (s, owner, prices) => (textOk(s, owner, prices) ? s : '');
function priceFor(owner, title) {
  const t = String(title || '').toLowerCase();
  const hit = (owner.servicePrices || []).find((x) => t && (t.includes(x.name.toLowerCase()) || x.name.toLowerCase().includes(t)));
  return hit ? '₹' + Number(hit.price).toLocaleString('en-IN') : '';
}

// One section, cleaned. fresh=true: just generated (AI or template), so lists of claims become placeholders.
export function scrubSection(sec, owner, { fresh = true } = {}) {
  const prices = ownerPrices(owner), p = sec.props || {};
  const txt = (k) => { if (typeof p[k] === 'string') p[k] = scrubText(p[k], owner, prices); };
  switch (sec.type) {
    case 'stats':
      p.items = fresh ? [{ value: PH.stat, label: PH.statLabel }] : (p.items || []).filter((i) => isPlaceholder(i.value) || !hasClaim(i.value + ' ' + i.label));
      break;
    case 'testimonials':
      if (fresh) p.items = [{ quote: PH.quote, name: PH.name, role: '' }, { quote: PH.quote, name: PH.name, role: '' }];
      if (fresh || !p.title) p.title = p.title && !hasClaim(p.title) ? p.title : 'What our customers say';
      break;
    case 'team':
      if (fresh) p.members = (p.members || []).slice(0, 3).map(() => ({ name: PH.member, role: PH.memberRole, image: '' }));
      break;
    case 'hero':
      ['eyebrow', 'title', 'subtitle'].forEach(txt);
      p.badges = (p.badges || []).map((b) => short(b, owner, prices)).filter(Boolean);
      break;
    case 'about':
      txt('title'); txt('text');
      p.points = (p.points || []).map((b) => short(b, owner, prices)).filter(Boolean);
      break;
    case 'features':
      txt('title'); txt('subtitle');
      for (const i of p.items || []) { i.title = short(i.title, owner, prices) || i.title.replace(/\d[\d,.]*\s*[+%]/g, '').trim(); i.text = scrubText(i.text, owner, prices); i.price = priceFor(owner, i.title) || (i.price && textOk(i.price, owner, prices) && /\d/.test(i.price) && ownerPrices(owner).has(digits(i.price)) ? i.price : ''); }
      break;
    case 'steps':
      txt('title'); for (const i of p.items || []) { i.text = scrubText(i.text, owner, prices); }
      break;
    case 'pricing':
      txt('subtitle');
      for (const i of p.plans || []) { const own = priceFor(owner, i.name); if (own) i.price = own; else if (!isPlaceholder(i.price) && /\d/.test(i.price) && !prices.has(digits(i.price))) i.price = PH.price; i.features = (i.features || []).map((f) => short(f, owner, prices)).filter(Boolean); }
      break;
    case 'faq':
      p.items = (p.items || []).map((q) => ({ q: q.q, a: scrubText(q.a, owner, prices) })).filter((q) => q.a);
      break;
    case 'cta':
      txt('title'); txt('subtitle');
      break;
    case 'contact': {
      txt('subtitle');
      const ph = fresh ? (v) => v : () => '';
      p.phone = owner.phone ? '+' + digits(owner.phone).replace(/^(?!91)(\d{10})$/, '91$1') : ph(PH.phone);
      p.whatsapp = owner.phone ? p.phone : '';
      p.email = owner.email || ph(PH.email);
      { const place = splitPlaceHours(owner.address || '').address || owner.city || ''; p.address = place || ph(PH.address); }
      p.hours = owner.hours || ph(PH.hours);
      break;
    }
    case 'footer':
      if (typeof p.text === 'string' && !textOk(p.text.replace(/©\s*\d{4}/, ''), owner, prices)) p.text = `© ${new Date().getFullYear()} ${owner.business || ''}`.trim();
      break;
    default: break;
  }
  sec.props = p;
  return sec;
}

// A whole site model ({ name, pages }) after generation, or an existing site once before it is published.
export function scrubSite(site, owner, opts = {}) {
  for (const page of site.pages || []) {
    for (const s of page.sections || []) scrubSection(s, owner, opts);
    if (page.seo) page.seo.description = scrubText(page.seo.description, owner);
  }
  return site;
}

// Contact details already on a published site that are fake or invented: the sample phone, info@<slug>.com
// style emails that are not the owner's, an address that is not the owner's.
export function cleanContact(sec, owner) {
  const p = sec.props || {};
  if (SAMPLE_PHONE.test(digits(p.phone))) p.phone = owner.phone ? '+' + digits(owner.phone) : '';
  if (SAMPLE_PHONE.test(digits(p.whatsapp))) p.whatsapp = p.phone;
  return sec;
}

// What the published site shows: placeholders removed, empty lists and sections dropped.
const LIST = { testimonials: ['items', 'quote'], stats: ['items', 'value'], team: ['members', 'name'], gallery: ['images', null], faq: ['items', 'a'], features: ['items', 'title'], steps: ['items', 'title'], pricing: ['plans', 'name'] };
function strip(v) {
  if (typeof v === 'string') return isPlaceholder(v) ? '' : v;
  if (Array.isArray(v)) return v.map(strip);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, strip(x)]));
  return v;
}
export function publicSections(sections) {
  const out = [];
  for (const s of sections || []) {
    const props = strip(s.props || {});
    const l = LIST[s.type];
    if (l) {
      const [key, need] = l;
      props[key] = (props[key] || []).filter((i) => (need ? i && String(i[need] || '').trim() : i && (i.src || i.caption)));
      if (!props[key].length && ['testimonials', 'stats', 'team', 'gallery', 'faq'].includes(s.type)) continue;
    }
    if (s.type === 'contact' && SAMPLE_PHONE.test(digits(props.phone))) { props.phone = ''; props.whatsapp = ''; }
    out.push({ ...s, props });
  }
  return out;
}

// Does the account's business profile describe the business in this "describe it" text? When the description names a
// different business, place or kind of business, the description wins and no profile data (phone, email, address,
// hours, services, prices) is used: the contact lines become placeholders instead.
const ROLE_NICHE = { dental: 'dental', aesthetic: 'clinic', studio: 'salon', realestate: 'realestate', marketing: 'agency', consulting: 'coach', institute: 'coach', other: 'local' };
export function ownerForPrompt(text, owner, guess, nicheOf) {
  const o = owner || {}, t = String(text || '').toLowerCase();
  const fromText = () => {
    const email = (String(text || '').match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i) || [''])[0];
    return { business: guess.name || '', city: guess.city || '', address: guess.city || '', phone: guess.phone ? digits(guess.phone).slice(-10) : '', email, hours: '', services: [], servicePrices: [], prices: '' };
  };
  if (!o.business && !o.city && !o.phone && !o.email && !o.address && !(o.services || []).length) return { owner: { ...o, ...fromText() }, match: true };
  const biz = String(o.business || '').toLowerCase().trim();
  const places = [o.city, o.address].join(' ').toLowerCase();
  const gc = String(guess.city || '').toLowerCase(), gn = String(guess.name || '').toLowerCase();
  const nameHit = biz.length >= 3 && t.includes(biz);
  // A more specific locality in the description (Jubilee Hills) wins over the profile's locality (Banjara Hills),
  // even when both sit in the same city (Hyderabad) and the prompt also names that city.
  const placeBad = placeConflict(places, gc, t) && !nameHit;
  const nameBad = gn && biz && !biz.includes(gn) && !gn.includes(biz);
  const svcHit = (o.services || []).some((x) => x.length >= 4 && t.includes(String(x).toLowerCase()));
  const kind = nicheOf(text), own = ROLE_NICHE[o.role] || 'local';
  const typeBad = !nameHit && !svcHit && !gc && !gn && kind !== 'local' && kind !== own;
  const typeBad2 = !nameHit && !svcHit && kind !== 'local' && kind !== own && own !== 'local';
  if (placeBad || nameBad || typeBad || typeBad2) { const f = fromText(); const h = parseHours(text); return { owner: { ...f, hours: h ? fmtHours(h) : '' }, match: false }; }
  const dh = parseHours(text);
  return { owner: dh ? { ...o, hours: fmtHours(dh) } : o, match: true };
}

// Localities like "Jubilee Hills", "Banjara Hills", "Koramangala", plus well-known city names.
function localities(s) {
  const t = String(s || '');
  const out = [];
  const re = /\b([A-Za-z][A-Za-z]+(?:\s+[A-Za-z][A-Za-z]+)*)\s+(Hills|Nagar|Colony|Layout|Enclave|Vihar|Bagh|Gunj|Pura|Pet|Pally|Guda|Pur|Wadi|Road|Cross|Circle|Phase|Camp|Market|East|West|North|South)\b/gi;
  for (const m of t.matchAll(re)) out.push((m[1] + ' ' + m[2]).toLowerCase());
  const cities = t.match(/\b(hyderabad|secunderabad|bengaluru|bangalore|mumbai|delhi|pune|chennai|kolkata|gurgaon|gurugram|noida|jaipur|ahmedabad|kochi|coimbatore|vizag|visakhapatnam|gachibowli|madhapur|kondapur|koramangala|indiranagar|whitefield|andheri|bandra|juhu|jubilee hills|banjara hills)\b/gi) || [];
  for (const c of cities) out.push(c.toLowerCase());
  return [...new Set(out)];
}
export function placeConflict(ownerPlace, guessCity) {
  const g = String(guessCity || '').toLowerCase().trim();
  if (!g) return false;
  const o = String(ownerPlace || '').toLowerCase();
  if (o.includes(g)) return false;
  const ol = localities(ownerPlace), gl = localities(guessCity);
  const want = gl.length ? gl : [g];
  return want.some((x) => x.length >= 4 && !ol.some((y) => y.includes(x) || x.includes(y)));
}

// After generation (AI, template, or any later fill): when the description is a different business or place,
// strip every profile contact line that leaked into the HTML (contact address, footer, body copy). Hours written
// in the description stay. Hours that were sitting in the profile Address never appear on the address line.
export function applyDescriptionWins(model, { prompt, owner, match, guess } = {}) {
  const o = owner || {}, g = guess || {};
  const descHours = parseHours(prompt);
  const descPlace = g.city || '';
  const profileAddr = String(o.address || '').trim();
  const profilePlace = splitPlaceHours(profileAddr).address || String(o.city || '').trim();
  // description-wins even if an earlier step left match=true: a different locality in the prompt always wins
  if (placeConflict([o.city, o.address].join(' '), descPlace)) match = false;
  const leak = (val) => {
    if (typeof val !== 'string' || !val) return val;
    let t = val;
    if (profileAddr && t.includes(profileAddr)) t = t.split(profileAddr).join(match ? (descPlace || profilePlace || t) : (descPlace || PH.address));
    if (!match && profilePlace && profilePlace.length >= 5 && t.includes(profilePlace) && descPlace && !profilePlace.toLowerCase().includes(String(descPlace).toLowerCase())) t = t.split(profilePlace).join(descPlace);
    return t;
  };
  const walk = (v) => (typeof v === 'string' ? leak(v) : Array.isArray(v) ? v.map(walk) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)])) : v);
  for (const page of model.pages || []) {
    for (const sec of page.sections || []) {
      const p = sec.props || {};
      if (sec.type === 'contact') {
        if (!match) {
          const addr = String(p.address || '');
          const fromProfile = !!(profilePlace && addr && addr.toLowerCase().includes(profilePlace.toLowerCase()) && (!descPlace || !addr.toLowerCase().includes(descPlace.toLowerCase())));
          const hoursInAddr = !!parseHours(addr);
          if (!addr || fromProfile || hoursInAddr || (descPlace && !addr.toLowerCase().includes(descPlace.toLowerCase()))) p.address = descPlace || PH.address;
          p.hours = descHours ? fmtHours(descHours) : (parseHours(p.hours) ? p.hours : PH.hours);
          if (o.phone && digits(p.phone).slice(-10) && digits(p.phone).slice(-10) === digits(o.phone).slice(-10)) { p.phone = PH.phone; p.whatsapp = ''; }
          if (o.email && String(p.email).toLowerCase() === String(o.email).toLowerCase()) p.email = PH.email;
        } else {
          const sp = splitPlaceHours(p.address);
          if (sp.hours) p.address = sp.address || (descPlace || p.address);
          if (!p.hours && descHours) p.hours = fmtHours(descHours);
        }
      }
      if (!match) sec.props = walk(p);
      else sec.props = p;
    }
  }
    model.profileMatch = match;
  return model;
}
