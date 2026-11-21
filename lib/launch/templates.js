// Responsive site templates. One HTML document, no build step, no remote assets.
// The same content object fills every template. Layout never branches on industry.

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const TEMPLATES = {
  local: { id: 'local', name: 'Local service', blurb: 'A calm page for a shop, studio, or neighbourhood service.', primary: '#9a3412' },
  cafe: { id: 'cafe', name: 'Cafe', blurb: 'Dark, warm, and built around the menu.', primary: '#3f2a1d' },
  coach: { id: 'coach', name: 'Coach', blurb: 'A clear offer, a short story, and one next step.', primary: '#be123c' },
  clinic: { id: 'clinic', name: 'Clinic', blurb: 'Quiet, trustworthy, easy to book.', primary: '#0f766e' },
  property: { id: 'property', name: 'Property', blurb: 'Listings, neighbourhood, and a way to enquire.', primary: '#1e3a5f' },
  studio: { id: 'studio', name: 'Studio', blurb: 'Big type and a gallery for visual work.', primary: '#111111' },
};

export const templateList = () => Object.values(TEMPLATES).map(({ id, name, blurb }) => ({ id, name, blurb }));

const THEME = {
  local: { bg: '#f6f1ea', ink: '#1c1410', mute: '#6b5346', card: '#fffaf6', serif: true, radius: '18px' },
  cafe: { bg: '#1a120e', ink: '#f6efe6', mute: '#d4c4b0', card: '#2a1d16', serif: true, radius: '22px', light: false },
  coach: { bg: '#fff7f8', ink: '#1f1216', mute: '#7a5962', card: '#ffffff', serif: false, radius: '16px' },
  clinic: { bg: '#f3f7f6', ink: '#10211e', mute: '#4d6560', card: '#ffffff', serif: false, radius: '14px' },
  property: { bg: '#f4f6f8', ink: '#121820', mute: '#5c6b7a', card: '#ffffff', serif: true, radius: '8px' },
  studio: { bg: '#fafafa', ink: '#111111', mute: '#5c5c5c', card: '#ffffff', serif: false, radius: '0px' },
};

function services(content) {
  const rows = (content.services || []).slice(0, 6);
  if (!rows.length) return '';
  return `<section class="band" id="services"><p class="kicker">What we do</p><h2>Services</h2><div class="grid">${rows.map((s) => `<article class="card"><h3>${esc(s.title)}</h3><p>${esc(s.text)}</p></article>`).join('')}</div></section>`;
}
function quotes(content) {
  const rows = (content.testimonials || []).slice(0, 3);
  if (!rows.length) return '';
  return `<section class="band" id="stories"><p class="kicker">From clients</p><div class="grid">${rows.map((s) => `<blockquote class="card"><p>${esc(s.quote)}</p><footer>${esc(s.name)}</footer></blockquote>`).join('')}</div></section>`;
}
function gallery(content) {
  const rows = (content.gallery || []).slice(0, 6);
  if (!rows.length) return '';
  return `<section class="band" id="gallery"><p class="kicker">Gallery</p><h2>A look inside</h2><div class="gallery">${rows.map((g, i) => `<figure style="--i:${i}"><figcaption>${esc(g.caption || 'Gallery')}</figcaption></figure>`).join('')}</div></section>`;
}
function formBlock(content, live) {
  if (!live) return `<section class="band" id="contact"><p class="kicker">Contact</p><h2>${esc(content.cta || 'Say hello')}</h2><p class="lead">This is a preview. The contact form goes live when you publish.</p></section>`;
  return `<section class="band" id="contact"><p class="kicker">Contact</p><h2>${esc(content.cta || 'Say hello')}</h2>
<form id="lead"><label>Name<input name="name" required autocomplete="name"></label>
<label>Email<input name="email" type="email" autocomplete="email"></label>
<label>Phone<input name="phone" autocomplete="tel"></label>
<label>Message<textarea name="message" rows="4"></textarea></label>
<input class="hp" name="website_url" tabindex="-1" autocomplete="off" aria-hidden="true">
<button type="submit">Send</button><p id="note" role="status"></p></form>
<script>(function(){const f=document.getElementById('lead');if(!f)return;f.addEventListener('submit',async function(e){e.preventDefault();const b={};new FormData(f).forEach((v,k)=>{b[k]=v});b.sig=${JSON.stringify(live.sig || '')};b.slug=${JSON.stringify(live.slug || '')};const n=document.getElementById('note');n.textContent='Sending…';try{const r=await fetch('/api/launch/public/lead',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(b)});const d=await r.json().catch(()=>({}));if(r.ok){f.reset();n.textContent='Thank you. We have your message.';}else n.textContent=d.message||'Could not send. Try again.';}catch{n.textContent='Could not send. Try again.';}});})();</script></section>`;
}

export function renderSite(content, { live = null } = {}) {
  const id = TEMPLATES[content.template] ? content.template : 'local';
  const theme = THEME[id];
  const primary = /^#[0-9a-fA-F]{6}$/.test(content.primary || '') ? content.primary : TEMPLATES[id].primary;
  const font = theme.serif ? '"Iowan Old Style", Palatino, Georgia, serif' : '"Avenir Next", "Segoe UI", sans-serif';
  const name = esc(content.businessName || 'Your business');
  const bits = [content.city, content.phone, content.email].filter(Boolean).map(esc);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${name}</title>
<style>
:root{--bg:${theme.bg};--ink:${theme.ink};--mute:${theme.mute};--card:${theme.card};--p:${primary};--r:${theme.radius}}
*{box-sizing:border-box}html,body{margin:0;background:var(--bg);color:var(--ink)}
body{font-family:${font};line-height:1.5}
a{color:inherit}header{display:flex;justify-content:space-between;align-items:center;gap:16px;padding:22px 7vw}
.logo{font-weight:700;letter-spacing:-.03em;font-size:18px}
nav{display:flex;gap:18px;font-size:14px;color:var(--mute)}
.hero{padding:8vh 7vw 6vh;display:grid;gap:18px;max-width:920px}
h1{font-size:clamp(40px,7vw,84px);line-height:.95;letter-spacing:-.04em;margin:0;font-weight:650}
.sub{font-size:clamp(18px,2vw,22px);color:var(--mute);max-width:46ch;margin:0}
.cta{display:inline-flex;align-items:center;background:var(--p);color:#fff;text-decoration:none;padding:14px 22px;border-radius:999px;font-weight:650;border:0}
.band{padding:28px 7vw 10px}h2{font-size:clamp(28px,4vw,44px);letter-spacing:-.03em;margin:0 0 12px}
.kicker{letter-spacing:.14em;text-transform:uppercase;font-size:12px;color:var(--p);margin:0 0 8px;font-family:"Avenir Next","Segoe UI",sans-serif}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:14px}
.card{background:var(--card);border-radius:var(--r);padding:18px 18px 16px;color:var(--ink)}
.card h3{margin:0 0 6px}.card p,.card footer{color:var(--mute);margin:0}
blockquote{margin:0}blockquote p{font-size:18px;color:var(--ink)}
.gallery{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px}
.gallery figure{margin:0;min-height:160px;border-radius:var(--r);background:linear-gradient(145deg,var(--p),transparent 70%),var(--card);display:flex;align-items:flex-end;padding:12px}
.gallery figcaption{color:#fff;font-size:14px;text-shadow:0 1px 8px rgba(0,0,0,.35)}
.about{max-width:62ch;font-size:18px}
footer{padding:28px 7vw 40px;color:var(--mute);display:flex;flex-wrap:wrap;gap:10px 22px;font-size:14px}
form{display:grid;gap:10px;max-width:460px}label{display:grid;gap:4px;font-size:14px}
input,textarea{font:inherit;padding:12px;border-radius:12px;border:1px solid color-mix(in srgb,var(--ink) 18%,transparent);background:var(--card);color:var(--ink)}
button{font:inherit;background:var(--p);color:#fff;border:0;border-radius:999px;padding:12px 18px;cursor:pointer}
.hp{position:absolute;left:-9999px}.ribbon{position:fixed;top:10px;right:10px;background:#111;color:#fff;font:12px/1 "Avenir Next",sans-serif;padding:6px 8px;border-radius:999px}
@media(max-width:640px){nav{display:none}header,.hero,.band,footer{padding-left:22px;padding-right:22px}}
</style></head><body>
${live ? '' : '<div class="ribbon">Preview</div>'}
<header><div class="logo">${name}</div><nav><a href="#services">Services</a><a href="#stories">Stories</a><a href="#contact">Contact</a></nav></header>
<main class="hero"><p class="kicker">${esc(content.tagline || TEMPLATES[id].name)}</p><h1>${esc(content.headline || name)}</h1><p class="sub">${esc(content.subhead || '')}</p><a class="cta" href="#contact">${esc(content.cta || 'Get in touch')}</a></main>
<section class="band"><p class="about">${esc(content.about || '')}</p></section>
${services(content)}
${quotes(content)}
${gallery(content)}
${formBlock(content, live)}
<footer><span>${name}</span>${bits.map((b) => `<span>${b}</span>`).join('')}${content.address ? `<span>${esc(content.address)}</span>` : ''}${content.hours ? `<span>${esc(content.hours)}</span>` : ''}</footer>
</body></html>`;
}
