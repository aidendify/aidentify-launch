// Vercel build: copy only the public pages into public/ so Vercel serves just these as static files.
import fs from 'node:fs';
import { applyPriceTokens } from '../lib/pricing.js';
const OUT = 'public';
const PAGES = ['index.html', 'home.html', 'setup.html', 'settings.html', 'board.html', 'clinic.html', 'pricing.html', 'website.html', 'checkout.html', 'privacy.html', 'terms.html', 'data-deletion.html'];
const ASSETS = ['landing.css', 'auth-theme.css', 'clinic-theme.css', 'dashboard-theme.css', 'app-theme.css', 'home.css', 'home.js', 'theme.css', 'pricing.js', 'website.css', 'website.js', 'legal.css', 'checkout.js'];
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
for (const p of PAGES) {
  const body = ['pricing.html', 'home.html', 'terms.html', 'privacy.html', 'checkout.html', 'data-deletion.html'].includes(p) ? applyPriceTokens(fs.readFileSync(p, 'utf8')) : fs.readFileSync(p);
  fs.writeFileSync(`${OUT}/${p}`, body);
}
for (const p of ASSETS) {
  if (p === 'pricing.js') fs.writeFileSync(`${OUT}/${p}`, applyPriceTokens(fs.readFileSync(p, 'utf8')));
  else fs.copyFileSync(p, `${OUT}/${p}`);
}
// Brand icons, manifest and OG image (Dec 15 brand kit) are served from the site root: favicon.ico, favicon.svg, site.webmanifest, og-image.png and the rest of site-root/
for (const f of fs.readdirSync('site-root')) fs.copyFileSync('site-root/' + f, OUT + '/' + f);
fs.copyFileSync('404.html', `${OUT}/404.html`); // Vercel serves it for any unknown path (QA 12 Dec, L2)
fs.copyFileSync('lib/chief-guard.js', `${OUT}/chief-guard.js`);
fs.copyFileSync('lib/onboarding-rules.js', `${OUT}/onboarding-rules.js`);
fs.copyFileSync('lib/agent-catalog.js', `${OUT}/agent-catalog.js`);
const { PACK_PATHS } = await import('../lib/clinic-packs.js');
for (const p of Object.values(PACK_PATHS)) if (p !== '/clinic') { fs.mkdirSync(`${OUT}${p}`, { recursive: true }); fs.copyFileSync('clinic.html', `${OUT}${p}/index.html`); }
for (const d of ['logos', 'assets', 'brand']) if (fs.existsSync(d)) fs.cpSync(d, `${OUT}/${d}`, { recursive: true, filter: (s) => !/README\.md$/.test(s) });
if (fs.existsSync('zips')) { fs.mkdirSync(`${OUT}/zips`); for (const z of fs.readdirSync('zips')) if (/^[a-z-]+\.zip\.txt$/.test(z)) fs.copyFileSync(`zips/${z}`, `${OUT}/zips/${z}`); }
fs.writeFileSync(`${OUT}/app.html`, fs.readFileSync('index.html'));
const HOME = applyPriceTokens(fs.readFileSync('home.html', 'utf8'));
fs.writeFileSync(`${OUT}/index.html`, HOME);
for (const p of ['why-aidentify', 'benefits', 'how-it-works', 'who-its-for', 'features', 'faq']) {
  fs.mkdirSync(`${OUT}/${p}`, { recursive: true });
  fs.writeFileSync(`${OUT}/${p}/index.html`, HOME);
}
console.log('public/:', fs.readdirSync(OUT).join(', '));
