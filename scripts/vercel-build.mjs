// Vercel build: copy only the public pages into public/ so Vercel serves just these as static files.
// Without this, Vercel would also serve lib/, docs/, .env.example and everything else in the repo as plain files.
// The serverless function (api/index.js) still bundles lib/ on its own.
import fs from 'node:fs';
import { applyPriceTokens } from '../lib/pricing.js';
const OUT = 'public';
const PAGES = ['index.html', 'home.html', 'setup.html', 'settings.html', 'board.html', 'clinic.html', 'crm.html', 'pricing.html', 'website.html', 'checkout.html', 'privacy.html', 'terms.html', 'data-deletion.html'];
const ASSETS = ['clinic-theme.css', 'dashboard-theme.css', 'home.css', 'home.js', 'theme.css', 'pricing.js', 'website.css', 'website.js', 'legal.css', 'checkout.js'];
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
for (const p of PAGES) {
  const body = p === 'pricing.html' ? applyPriceTokens(fs.readFileSync(p, 'utf8')) : fs.readFileSync(p);
  fs.writeFileSync(`${OUT}/${p}`, body);
}
for (const p of ASSETS) { if (p === 'pricing.js') fs.writeFileSync(`${OUT}/${p}`, applyPriceTokens(fs.readFileSync(p, 'utf8'))); else fs.copyFileSync(p, `${OUT}/${p}`); }
// favicon at the site root too (browsers ask for /favicon.ico and /apple-touch-icon.png without reading the page)
for (const f of ['favicon.ico', 'apple-touch-icon.png']) fs.copyFileSync(`brand/${f}`, `${OUT}/${f}`);
fs.copyFileSync('lib/chief-guard.js', `${OUT}/chief-guard.js`); // Chief's reply/lead/draft checks, shared by the pages and the server
fs.copyFileSync('lib/onboarding-rules.js', `${OUT}/onboarding-rules.js`); // the onboarding page loads the same rules the server enforces
// one clinic page per industry (/Realestate, /Institute, …), generated from the packs so new packs get a URL too
const { PACK_PATHS, LEGACY_PACK_PATHS } = await import('../lib/clinic-packs.js');
for (const p of [...Object.values(PACK_PATHS), ...Object.values(LEGACY_PACK_PATHS).flat()]) if (p !== '/clinic') { fs.mkdirSync(`${OUT}${p}`, { recursive: true }); fs.copyFileSync('clinic.html', `${OUT}${p}/index.html`); }
for (const d of ['logos', 'assets', 'brand']) if (fs.existsSync(d)) fs.cpSync(d, `${OUT}/${d}`, { recursive: true, filter: (s) => !/README\.md$/.test(s) });
if (fs.existsSync('zips')) { fs.mkdirSync(`${OUT}/zips`); for (const z of fs.readdirSync('zips')) if (/^[a-z-]+\.zip\.txt$/.test(z)) fs.copyFileSync(`zips/${z}`, `${OUT}/zips/${z}`); }
// "/" is the public home page; Sign in opens /clinic (the owner sign-in). The workplace app is /app (Bot Mode frames /app?bot=1).
fs.writeFileSync(`${OUT}/app.html`, fs.readFileSync('index.html'));
fs.writeFileSync(`${OUT}/index.html`, fs.readFileSync('home.html'));
for (const p of ['why-aidentify', 'benefits', 'how-it-works', 'who-its-for', 'features', 'faq']) {
  fs.mkdirSync(`${OUT}/${p}`, { recursive: true });
  fs.copyFileSync('home.html', `${OUT}/${p}/index.html`);
}
console.log('public/:', fs.readdirSync(OUT).join(', '));
