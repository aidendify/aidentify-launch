// SITE-1.2: the 2-3 pictures on the website Chief builds (hero, about, banner).
//
//   • The model only says WHAT each picture shows (one short line, checked like every other word). The prompt sent to the
//     image model is built here, with a fixed style prefix, so the model cannot put its own instructions or text in a picture.
//   • Pictures come from generateImage() (lib/media.js), which uses the account's own AI key (the caller is already inside
//     AK.withAiFor). If there is no key, the call fails or is too slow, a designed card (brandCard, no AI) is used instead,
//     so a page always has its pictures and building never fails because of them.
//   • Each picture is cropped and compressed to a small JPEG and inlined as a data: URI. The site is one index.html and its
//     Content-Security-Policy only allows img-src data:, so the pictures are part of the page the owner previews, and part of
//     the hash that has to match before anything is published.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { generateImage, brandCard } from './media.js';
import { IMG_CLASS } from './sites.js';

// width x height of each picture on the page (also the crop)
export const SLOTS = { hero: { w: 1200, h: 900 }, about: { w: 900, h: 900 }, banner: { w: 1200, h: 440 } };
export const SLOT_NAMES = Object.keys(SLOTS);
// The designed card is drawn left-aligned and centred vertically. Cropping a wide card to a 4:3 or square slot cut off the start of
// the text, so those slots use the square card (only the top and bottom are cropped); the wide banner uses the wide card.
// Each picture is encoded at the best quality that stays under its byte target, so three real photos still fit in the page (MAX_PAGE in sites.js)
const QUALITY = [72, 64, 56, 48, 40];
export const MAX_BYTES = { hero: 170_000, about: 130_000, banner: 90_000 };
export const CARD_SIZE = { hero: 'square', about: 'square', banner: 'landscape' };
export const STYLE = 'A natural, well-lit, professional photograph for a small-business website. No text, no letters, no numbers, no logos, no watermarks, no signs, no screens showing text. ';
export const DATA_JPEG = /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/;

const clip = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const keyOf = (slot, prompt) => crypto.createHash('sha1').update(slot + '\n' + prompt).digest('hex').slice(0, 16);
const hueOf = (hex) => {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(String(hex || '')); if (!m) return undefined;
  const [r, g, b] = [m[1], m[2], m[3]].map((x) => parseInt(x, 16) / 255), mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  if (!d) return 0;
  const h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return Math.round((h * 60 + 360) % 360);
};
const withDeadline = (p, ms) => new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error('timed out')), Math.max(1, ms));
  Promise.resolve(p).then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
});

// What a picture shows when the model did not say: generic for any business, with the business type if known.
export function defaultIdeas(facts = {}) {
  const type = clip(facts.type, 40) || 'local business';
  return {
    hero: `a welcoming, bright ${type} space with a friendly atmosphere`,
    about: `a friendly team of a ${type} at work, warm and approachable`,
    banner: `a calm, tidy close-up detail of the everyday work of a ${type}`,
  };
}

// ideas: { hero, about, banner } (short lines) · titles: text for the designed-card fallback
// prior: { [slot]: { key, uri, source } } from the version the owner is already looking at (same prompt → same picture, no new AI call)
// → { images: { [slot]: { uri, alt, source: 'ai'|'card', key } }, summary: { ai, card, reused } }
export async function makeSiteImages({ ideas = {}, titles = {}, facts = {}, brandHex = '', prior = {}, deadlineMs, gen = generateImage, card = brandCard } = {}) {
  const sharp = (await import('sharp')).default;
  const budget = deadlineMs ?? (Number(process.env.SITE_IMAGE_MS) || 25_000), t0 = Date.now();
  const base = defaultIdeas(facts), type = clip(facts.type, 40);
  const brand = { name: clip(facts.biz, 40), hue: hueOf(brandHex) };
  const summary = { ai: 0, card: 0, reused: 0 };

  const one = async (slot) => {
    const idea = clip(ideas[slot], 160) || base[slot];
    const prompt = STYLE + `Subject: ${idea}.` + (type ? ` Kind of business: ${type}.` : '');
    const key = keyOf(slot, prompt);
    const old = prior && prior[slot];
    if (old && old.key === key && DATA_JPEG.test(String(old.uri || ''))) { summary.reused++; return [slot, { uri: old.uri, alt: idea, source: old.source === 'ai' ? 'ai' : 'card', key }]; }
    let buf, source = 'ai';
    try {
      const left = budget - (Date.now() - t0);
      if (left <= 0) throw new Error('no time left');
      const g = await withDeadline(gen(prompt, { size: 'landscape', brand }), left);
      // When every model failed, generateImage draws its own card from OUR prompt, which would put the style text on the page. Never use it: draw the card here, from the title.
      if (g.provider === 'local') throw new Error('every image model failed');
      buf = fs.readFileSync(g.file);
    } catch {
      source = 'card';
      buf = await card(`"${clip(titles[slot] || idea, 80)}"`, { size: CARD_SIZE[slot], brand });
    }
    const { w, h } = SLOTS[slot];
    let jpg;
    for (const q of QUALITY) { jpg = await sharp(buf).resize(w, h, { fit: 'cover', position: source === 'card' ? 'centre' : 'attention' }).flatten({ background: '#ffffff' }).jpeg({ quality: q, mozjpeg: true }).toBuffer(); if (jpg.length <= MAX_BYTES[slot]) break; }
    summary[source === 'ai' ? 'ai' : 'card']++;
    return [slot, { uri: 'data:image/jpeg;base64,' + jpg.toString('base64'), alt: idea, source, key }];
  };
  const images = Object.fromEntries(await Promise.all(SLOT_NAMES.map(one)));
  return { images, summary };
}

// The reuse data kept on a pending site approval is only { key, source } per picture; the bytes are already in its preview page, so they are
// read back from there (and only a JPEG data URI is ever accepted) instead of being stored a second time.
export function priorFromApproval(a) {
  const out = {};
  if (!a || !a.imgs || typeof a.imgs !== 'object' || typeof a.preview !== 'string') return out;
  for (const slot of SLOT_NAMES) {
    const meta = a.imgs[slot], m = new RegExp('<img class="' + IMG_CLASS[slot] + '" src="(data:image/jpeg;base64,[A-Za-z0-9+/]+={0,2})"').exec(a.preview);
    if (m && meta && meta.key) out[slot] = { key: String(meta.key), uri: m[1], source: meta.source === 'ai' ? 'ai' : 'card' };
  }
  return out;
}
