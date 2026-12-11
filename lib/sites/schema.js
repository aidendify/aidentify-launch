// Website builder page model. A site has a theme and pages; a page is a list of typed sections.
// Everything from the AI or the editor goes through clean*() so a page can never carry script or broken fields.
import crypto from 'node:crypto';

export const clip = (s, n) => String(s ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/[ \t]+/g, ' ').trim().slice(0, n);
export const sid = (p = 's') => p + crypto.randomBytes(4).toString('hex');
const arr = (v, n) => (Array.isArray(v) ? v.slice(0, n) : []);
const HEX = /^#[0-9a-fA-F]{6}$/;

export const ICONS = ['tooth', 'heart', 'stethoscope', 'scissors', 'sparkle', 'star', 'home', 'key', 'chart', 'megaphone', 'mail', 'phone', 'calendar', 'clock', 'check', 'shield', 'user', 'users', 'leaf', 'briefcase', 'map', 'rupee', 'chat', 'bolt', 'camera', 'book', 'target', 'smile'];
export const FONTS = {
  modern: { label: 'Modern', head: 'Plus Jakarta Sans', body: 'Inter', css: 'family=Plus+Jakarta+Sans:wght@600;700;800&family=Inter:wght@400;500;600' },
  elegant: { label: 'Elegant', head: 'Playfair Display', body: 'Inter', css: 'family=Playfair+Display:wght@600;700&family=Inter:wght@400;500;600' },
  friendly: { label: 'Friendly', head: 'Poppins', body: 'Nunito Sans', css: 'family=Poppins:wght@600;700&family=Nunito+Sans:wght@400;600;700' },
  classic: { label: 'Classic', head: 'Lora', body: 'Source Sans 3', css: 'family=Lora:wght@600;700&family=Source+Sans+3:wght@400;600' },
};
export const MODES = ['light', 'warm', 'dark'];
export const RADII = { sharp: '4px', soft: '12px', round: '22px' };

export const SECTION_TYPES = {
  nav: 'Top menu', hero: 'Hero banner', features: 'Services / features', about: 'About', stats: 'Numbers',
  steps: 'How it works', testimonials: 'Reviews', pricing: 'Prices', gallery: 'Gallery', team: 'Team',
  faq: 'FAQ', cta: 'Call to action', contact: 'Contact + lead form', footer: 'Footer',
};

export function safeHref(v) {
  const s = clip(v, 300);
  if (!s) return '';
  if (/^(https?:\/\/|mailto:|tel:|#|\/(?!\/))/i.test(s) && !/[<>"'`\s]/.test(s)) return s;
  return '';
}
export function safeImg(v) {
  const s = clip(v, 500);
  return /^https:\/\/[^\s<>"'`]+$/i.test(s) ? s : '';
}
const btn = (b, dl = '', dh = '#contact') => {
  const o = b && typeof b === 'object' ? b : {};
  return { label: clip(o.label, 40) || dl, href: safeHref(o.href) || dh };
};
const icon = (v) => (ICONS.includes(String(v)) ? String(v) : 'check');

const CLEAN = {
  nav: (p) => ({ brand: clip(p.brand, 60), links: arr(p.links, 6).map((l) => ({ label: clip(l && l.label, 30), href: safeHref(l && l.href) || '#' })).filter((l) => l.label), cta: btn(p.cta, 'Book now') }),
  hero: (p) => ({ variant: p.variant === 'center' ? 'center' : 'split', eyebrow: clip(p.eyebrow, 80), title: clip(p.title, 120), subtitle: clip(p.subtitle, 300), cta: btn(p.cta, 'Book an appointment'), cta2: btn(p.cta2, '', '#services'), image: safeImg(p.image), badges: arr(p.badges, 4).map((b) => clip(b, 40)).filter(Boolean) }),
  features: (p) => ({ title: clip(p.title, 100), subtitle: clip(p.subtitle, 240), items: arr(p.items, 9).map((i) => ({ icon: icon(i && i.icon), title: clip(i && i.title, 70), text: clip(i && i.text, 260), price: clip(i && i.price, 30) })).filter((i) => i.title) }),
  about: (p) => ({ title: clip(p.title, 100), text: clip(p.text, 1200), image: safeImg(p.image), points: arr(p.points, 6).map((x) => clip(x, 90)).filter(Boolean) }),
  stats: (p) => ({ items: arr(p.items, 4).map((i) => ({ value: clip(i && i.value, 16), label: clip(i && i.label, 50) })).filter((i) => i.value) }),
  steps: (p) => ({ title: clip(p.title, 100), items: arr(p.items, 5).map((i) => ({ title: clip(i && i.title, 70), text: clip(i && i.text, 220) })).filter((i) => i.title) }),
  testimonials: (p) => ({ title: clip(p.title, 100), items: arr(p.items, 6).map((i) => ({ quote: clip(i && i.quote, 320), name: clip(i && i.name, 60), role: clip(i && i.role, 60) })).filter((i) => i.quote) }),
  pricing: (p) => ({ title: clip(p.title, 100), subtitle: clip(p.subtitle, 240), plans: arr(p.plans, 4).map((i) => ({ name: clip(i && i.name, 50), price: clip(i && i.price, 24), period: clip(i && i.period, 24), features: arr(i && i.features, 8).map((f) => clip(f, 80)).filter(Boolean), cta: clip(i && i.cta, 30) || 'Choose', featured: !!(i && i.featured) })).filter((i) => i.name) }),
  gallery: (p) => ({ title: clip(p.title, 100), images: arr(p.images, 9).map((i) => ({ src: safeImg(i && (i.src || i.url)), caption: clip(i && (i.caption || (typeof i === 'string' ? i : '')), 80) })).filter((i) => i.src || i.caption) }),
  team: (p) => ({ title: clip(p.title, 100), members: arr(p.members, 8).map((i) => ({ name: clip(i && i.name, 60), role: clip(i && i.role, 80), image: safeImg(i && i.image) })).filter((i) => i.name) }),
  faq: (p) => ({ title: clip(p.title, 100), items: arr(p.items, 10).map((i) => ({ q: clip(i && (i.q || i.question), 160), a: clip(i && (i.a || i.answer), 600) })).filter((i) => i.q) }),
  cta: (p) => ({ title: clip(p.title, 120), subtitle: clip(p.subtitle, 240), button: btn(p.button || p.cta, 'Book now') }),
  contact: (p) => ({ title: clip(p.title, 100) || 'Get in touch', subtitle: clip(p.subtitle, 240), phone: clip(p.phone, 30), whatsapp: clip(p.whatsapp, 30).replace(/[^\d+]/g, ''), email: clip(p.email, 120), address: clip(p.address, 200), hours: clip(p.hours, 120), button: clip(p.button && typeof p.button === 'object' ? (p.button.label || p.button.text) : p.button, 30).replace('[object Object]', '') || 'Send', form: p.form !== false }),
  footer: (p) => ({ text: clip(p.text, 200), links: arr(p.links, 6).map((l) => ({ label: clip(l && l.label, 30), href: safeHref(l && l.href) || '#' })).filter((l) => l.label) }),
};

export function cleanSection(s) {
  if (!s || typeof s !== 'object' || !CLEAN[s.type]) return null;
  const props = CLEAN[s.type](s.props && typeof s.props === 'object' ? s.props : s);
  return { id: /^s[a-f0-9]{8}$/.test(s.id || '') ? s.id : sid('s'), type: s.type, props };
}
export function slugify(v, max = 40) {
  return String(v || '').toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').replace(/[\s_]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, max);
}
export function cleanPage(p, i = 0) {
  const o = p && typeof p === 'object' ? p : {};
  const slug = i === 0 ? '' : (slugify(o.slug || o.title) || 'page-' + (i + 1));
  const sections = arr(o.sections, 20).map(cleanSection).filter(Boolean);
  return {
    id: /^p[a-f0-9]{8}$/.test(o.id || '') ? o.id : sid('p'),
    slug, title: clip(o.title, 60) || (i === 0 ? 'Home' : 'Page ' + (i + 1)),
    seo: { title: clip(o.seo && o.seo.title, 70), description: clip(o.seo && o.seo.description, 170) },
    sections,
  };
}
export function cleanTheme(t) {
  const o = t && typeof t === 'object' ? t : {};
  return {
    primary: HEX.test(o.primary || '') ? o.primary.toLowerCase() : '#0f766e',
    accent: HEX.test(o.accent || '') ? o.accent.toLowerCase() : '#f59e0b',
    font: FONTS[o.font] ? o.font : 'modern',
    mode: MODES.includes(o.mode) ? o.mode : 'light',
    radius: RADII[o.radius] ? o.radius : 'soft',
  };
}
export function cleanPages(pages) {
  const out = arr(pages, 8).map((p, i) => cleanPage(p, i));
  const seen = new Set();
  for (const p of out) { let s = p.slug, n = 2; while (seen.has(s)) s = p.slug + '-' + n++; p.slug = s; seen.add(s); }
  return out.length ? out : [cleanPage({ title: 'Home' }, 0)];
}
// Pull a JSON object out of a model reply (it may wrap it in prose or ``` fences).
export function parseJson(text) {
  const raw = String(text || '').replace(/```(?:json)?/gi, '');
  const a = raw.indexOf('{'), b = raw.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(raw.slice(a, b + 1)); } catch { return null; }
}
