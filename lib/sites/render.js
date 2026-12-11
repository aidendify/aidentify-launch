// Renders a site page to one static HTML file: inline CSS, no framework JS. Edit mode adds data-e hooks for the editor.
import { FONTS, RADII } from './schema.js';
import { publicSections } from './claims.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const P = {
  tooth: 'M7 3c-2 0-4 2-4 5 0 4 2 5 2 9 0 2 1 4 2 4s2-3 2-5 1-3 3-3 3 1 3 3 1 5 2 5 2-2 2-4c0-4 2-5 2-9 0-3-2-5-4-5-2 0-3 1-5 1S9 3 7 3z',
  heart: 'M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8z',
  stethoscope: 'M6 3v6a4 4 0 0 0 8 0V3M10 13v3a5 5 0 0 0 10 0v-2M20 12a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
  scissors: 'M6 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM20 4 8.1 15.9M14.5 14.5 20 20M8.1 8.1 12 12',
  sparkle: 'M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3zM19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15z',
  star: 'M12 2l3.1 6.3 6.9 1-5 4.9 1.2 6.8L12 17.8 5.8 21l1.2-6.8-5-4.9 6.9-1L12 2z',
  home: 'M3 10.5 12 3l9 7.5V21h-6v-6H9v6H3z',
  key: 'M15 7a4 4 0 1 1-3.9 5H3v4h3v-2h2v2h3.1A4 4 0 0 1 15 7z',
  chart: 'M3 3v18h18M7 15l4-4 3 3 6-6',
  megaphone: 'M3 11v2a1 1 0 0 0 1 1h2l5 4V6L6 10H4a1 1 0 0 0-1 1zM15 8a5 5 0 0 1 0 8M18 5a9 9 0 0 1 0 14',
  mail: 'M3 5h18v14H3zM3 6l9 7 9-7',
  phone: 'M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z',
  calendar: 'M3 5h18v16H3zM16 3v4M8 3v4M3 10h18',
  clock: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 6v6l4 2',
  check: 'M20 6 9 17l-5-5',
  shield: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z',
  user: 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z',
  users: 'M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM23 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8',
  leaf: 'M11 20A7 7 0 0 1 4 13c0-6 5-10 16-10 0 11-4 16-10 16M2 22c3-3 6-6 10-9',
  briefcase: 'M3 7h18v13H3zM16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2',
  map: 'M12 22s7-6.2 7-12a7 7 0 0 0-14 0c0 5.8 7 12 7 12zM12 12a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
  rupee: 'M6 3h12M6 8h12M6 13l8.5 8M6 13h3c6.7 0 6.7-10 0-10',
  chat: 'M21 12a8 8 0 0 1-11.6 7.1L3 21l1.9-6.4A8 8 0 1 1 21 12z',
  bolt: 'M13 2 3 14h9l-1 8 10-12h-9l1-8z',
  camera: 'M3 7h4l2-3h6l2 3h4v13H3zM12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8z',
  book: 'M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5zM4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5',
  target: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 18a6 6 0 1 0 0-12 6 6 0 0 0 0 12zM12 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
  smile: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM8 14s1.5 2 4 2 4-2 4-2M9 9h.01M15 9h.01',
};
export const svg = (name, size = 22) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${P[name] || P.check}"/></svg>`;

function palette(theme) {
  const dark = theme.mode === 'dark', warm = theme.mode === 'warm';
  return {
    bg: dark ? '#0c0d12' : warm ? '#fbf7f2' : '#ffffff',
    alt: dark ? '#14161f' : warm ? '#f4ece2' : '#f6f7f9',
    card: dark ? '#191c27' : '#ffffff',
    ink: dark ? '#f3f4f6' : '#16181d',
    ink2: dark ? '#b7bccb' : '#4b5060',
    line: dark ? 'rgba(255,255,255,.1)' : warm ? '#eadfd2' : '#e6e8ee',
  };
}

function css(theme) {
  const c = palette(theme), f = FONTS[theme.font] || FONTS.modern, r = RADII[theme.radius] || RADII.soft;
  return `:root{--p:${theme.primary};--a:${theme.accent};--bg:${c.bg};--alt:${c.alt};--card:${c.card};--ink:${c.ink};--ink2:${c.ink2};--line:${c.line};--r:${r};--hf:'${f.head}',system-ui,sans-serif;--bf:'${f.body}',system-ui,sans-serif}
*{box-sizing:border-box}html{scroll-behavior:smooth}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.6 var(--bf);-webkit-font-smoothing:antialiased}
img{max-width:100%;display:block}a{color:inherit}h1,h2,h3{font-family:var(--hf);line-height:1.15;margin:0 0 .5em;letter-spacing:-.02em}
.w{max-width:1140px;margin:0 auto;padding:0 20px}section{padding:72px 0}.alt{background:var(--alt)}
.h2{font-size:clamp(28px,4vw,40px);text-align:center}.sub{color:var(--ink2);text-align:center;max-width:640px;margin:0 auto 40px}
.btn{display:inline-flex;align-items:center;gap:8px;min-height:48px;padding:12px 22px;border-radius:var(--r);background:var(--p);color:#fff;text-decoration:none;font-weight:600;border:0;cursor:pointer;font:600 16px var(--bf);transition:transform .15s,filter .15s}.btn:hover{transform:translateY(-1px);filter:brightness(1.07)}
.btn.ghost{background:transparent;color:var(--ink);box-shadow:inset 0 0 0 1.5px var(--line)}
.nav{position:sticky;top:0;z-index:20;background:color-mix(in srgb,var(--bg) 86%,transparent);backdrop-filter:blur(12px);border-bottom:1px solid var(--line);padding:0}
.nav .w{display:flex;align-items:center;gap:24px;height:68px}.brand{font:700 20px var(--hf);text-decoration:none;display:flex;align-items:center;gap:10px}.brand i{width:30px;height:30px;border-radius:9px;background:linear-gradient(135deg,var(--p),color-mix(in srgb,var(--p) 55%,var(--a)));display:inline-block}
.brand{white-space:nowrap}.nav nav{display:flex;gap:22px;margin-left:auto;min-width:0;overflow:hidden}.nav nav a{text-decoration:none;color:var(--ink2);font-weight:500;white-space:nowrap}.nav .btn{white-space:nowrap}.nav .btn{min-height:42px;padding:9px 18px}
.hero{padding:80px 0 72px;background:radial-gradient(60% 60% at 85% 10%,color-mix(in srgb,var(--p) 14%,transparent),transparent 70%),radial-gradient(40% 40% at 10% 90%,color-mix(in srgb,var(--a) 14%,transparent),transparent 70%)}
.hero .w{display:grid;grid-template-columns:1.1fr .9fr;gap:48px;align-items:center}.hero.center .w{grid-template-columns:1fr;text-align:center;justify-items:center}
.eyebrow{display:inline-block;padding:6px 14px;border-radius:999px;background:color-mix(in srgb,var(--p) 12%,transparent);color:var(--p);font-weight:600;font-size:14px;margin-bottom:18px}
.hero h1{font-size:clamp(36px,5.6vw,60px)}.hero p{font-size:clamp(17px,1.6vw,19px);color:var(--ink2);max-width:560px}.hero.center p{margin-left:auto;margin-right:auto}
.ctas{display:flex;gap:12px;flex-wrap:wrap;margin:28px 0 22px}.hero.center .ctas{justify-content:center}.badges{display:flex;gap:16px;flex-wrap:wrap;color:var(--ink2);font-size:14px}.badges span{display:flex;align-items:center;gap:6px}.badges svg{color:var(--p)}
.art{position:relative;aspect-ratio:4/4.2;border-radius:calc(var(--r) * 2);background:radial-gradient(70% 60% at 85% 10%,color-mix(in srgb,var(--a) 45%,transparent),transparent 70%),linear-gradient(150deg,var(--p),color-mix(in srgb,var(--p) 62%,#000));overflow:hidden;box-shadow:0 30px 80px -30px color-mix(in srgb,var(--p) 70%,transparent)}
.art img{width:100%;height:100%;object-fit:cover}.art .big{position:absolute;right:-30px;bottom:-30px;color:rgba(255,255,255,.18)}.art .card{position:absolute;left:24px;bottom:24px;right:24px;background:var(--card);color:var(--ink);border-radius:var(--r);padding:16px 18px;box-shadow:0 18px 40px -18px rgba(0,0,0,.45);display:flex;gap:14px;align-items:center}
.art .card b{display:block}.art .card small{color:var(--ink2)}.art .dot{width:44px;height:44px;border-radius:12px;display:grid;place-items:center;background:color-mix(in srgb,var(--p) 14%,transparent);color:var(--p);flex:none}
.art .chip{position:absolute;top:24px;right:24px;background:rgba(255,255,255,.95);color:#111;border-radius:999px;padding:8px 14px;font-weight:600;font-size:14px;display:flex;gap:6px;align-items:center}.art .chip svg{color:var(--a)}
.stats{padding:36px 0;border-block:1px solid var(--line)}.stats .w{display:grid;grid-template-columns:repeat(4,1fr);gap:20px;text-align:center}.stats b{display:block;font:700 clamp(26px,3.4vw,36px) var(--hf);color:var(--p)}.stats span{color:var(--ink2);font-size:15px}
.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:20px}.card2{background:var(--card);border:1px solid var(--line);border-radius:var(--r);padding:26px;transition:transform .2s,box-shadow .2s}.card2:hover{transform:translateY(-3px);box-shadow:0 20px 40px -24px rgba(0,0,0,.25)}
.ic{width:48px;height:48px;border-radius:14px;display:grid;place-items:center;background:color-mix(in srgb,var(--p) 12%,transparent);color:var(--p);margin-bottom:16px}.card2 h3{font-size:20px}.card2 p{color:var(--ink2);margin:0}.price{display:inline-block;margin-top:14px;font-weight:700;color:var(--p)}
.about .w{display:grid;grid-template-columns:1fr 1fr;gap:56px;align-items:center}.about p{color:var(--ink2);font-size:17px}.pts{list-style:none;padding:0;margin:20px 0 0;display:grid;gap:12px}.pts li{display:flex;gap:10px;align-items:center;font-weight:500}.pts svg{color:#fff;background:var(--p);border-radius:999px;padding:3px;flex:none}
.photo{aspect-ratio:5/4;border-radius:calc(var(--r) * 1.6);overflow:hidden;background:linear-gradient(135deg,color-mix(in srgb,var(--a) 70%,var(--p)),var(--p));display:grid;place-items:center;color:rgba(255,255,255,.85)}.photo img{width:100%;height:100%;object-fit:cover}
.steps{counter-reset:s}.step{position:relative;padding-top:64px}.step:before{counter-increment:s;content:counter(s);position:absolute;top:0;left:26px;width:44px;height:44px;border-radius:999px;background:var(--p);color:#fff;display:grid;place-items:center;font:700 18px var(--hf)}.step.card2{padding-top:80px}.step.card2:before{top:22px}
.quote{font-size:17px}.quote p{color:var(--ink)!important;margin-bottom:18px!important}.stars{color:var(--a);display:flex;gap:2px;margin-bottom:12px}.who b{display:block}.who small{color:var(--ink2)}
.plans{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:20px;align-items:stretch}.plan{display:flex;flex-direction:column}.plan.feat{border:2px solid var(--p);box-shadow:0 24px 60px -30px color-mix(in srgb,var(--p) 60%,transparent)}.plan .amt{font:700 34px var(--hf);margin:8px 0 14px}.plan ul{list-style:none;padding:0;margin:0 0 22px;display:grid;gap:8px;color:var(--ink2)}.plan .btn{margin-top:auto;justify-content:center}
.gal{display:grid;grid-template-columns:repeat(3,1fr);gap:14px}.gal figure{margin:0}.gal .photo{aspect-ratio:1}.gal figcaption{color:var(--ink2);font-size:14px;margin-top:8px}
.team{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:20px;text-align:center}.team .photo{aspect-ratio:1;border-radius:999px;width:140px;margin:0 auto 14px}
.faq{max-width:780px;margin:0 auto}.faq details{background:var(--card);border:1px solid var(--line);border-radius:var(--r);padding:18px 22px;margin-bottom:12px}.faq summary{font-weight:600;cursor:pointer;list-style:none;display:flex;justify-content:space-between;gap:12px}.faq summary:after{content:'+';color:var(--p);font-size:22px;line-height:1}.faq details[open] summary:after{content:'–'}.faq p{color:var(--ink2);margin:12px 0 0}
.band{background:linear-gradient(120deg,var(--p),color-mix(in srgb,var(--p) 55%,var(--a)));color:#fff;border-radius:calc(var(--r) * 2);padding:56px 32px;text-align:center}.band p{opacity:.9;margin:0 auto 26px;max-width:560px}.band .btn{background:#fff;color:var(--p)}
.contact .w{display:grid;grid-template-columns:.9fr 1.1fr;gap:40px}.info{display:grid;gap:16px;align-content:start}.info a,.info div{display:flex;gap:12px;align-items:flex-start;text-decoration:none;color:var(--ink)}.info svg{color:var(--p);flex:none;margin-top:3px}
form.lead{background:var(--card);border:1px solid var(--line);border-radius:calc(var(--r) * 1.4);padding:28px;display:grid;gap:14px;box-shadow:0 30px 60px -40px rgba(0,0,0,.3)}form.lead label{display:grid;gap:6px;font-weight:600;font-size:14px}
form.lead input,form.lead textarea{font:16px var(--bf);padding:12px 14px;border-radius:calc(var(--r) * .7);border:1px solid var(--line);background:var(--bg);color:var(--ink)}form.lead input:focus,form.lead textarea:focus{outline:2px solid var(--p);border-color:transparent}.hp{position:absolute;left:-9999px}.ok{color:#0e8f62;font-weight:600}.err{color:#c4302b}
footer.f{padding:36px 0;border-top:1px solid var(--line);color:var(--ink2);font-size:14px}footer.f .w{display:flex;justify-content:space-between;gap:16px;flex-wrap:wrap}footer.f a{color:var(--ink2);margin-left:18px;text-decoration:none}
.cw-b{position:fixed;right:18px;bottom:18px;z-index:40;height:54px;padding:0 20px 0 16px;border-radius:999px;border:0;background:var(--p);color:#fff;display:flex;align-items:center;gap:8px;font:600 15px var(--bf);cursor:pointer;box-shadow:0 14px 34px -10px color-mix(in srgb,var(--p) 70%,#000)}
.cw{position:fixed;right:18px;bottom:84px;z-index:41;width:340px;max-width:calc(100vw - 24px);height:440px;max-height:calc(100vh - 110px);background:var(--card);color:var(--ink);border:1px solid var(--line);border-radius:18px;box-shadow:0 30px 70px -20px rgba(0,0,0,.4);display:none;flex-direction:column;overflow:hidden}.cw.on{display:flex}
.cw header{background:var(--p);color:#fff;padding:14px 16px;font-weight:600;display:flex;justify-content:space-between;align-items:center}.cw header small{display:block;font-weight:400;opacity:.85}.cw header button{background:none;border:0;color:#fff;font-size:22px;cursor:pointer}
.cw .lg{flex:1;overflow:auto;padding:14px;display:flex;flex-direction:column;gap:8px}.cw .m{max-width:82%;padding:9px 12px;border-radius:14px;font-size:14.5px;line-height:1.4}.cw .m.in{align-self:flex-end;background:var(--p);color:#fff;border-bottom-right-radius:4px}.cw .m.out{background:var(--alt);border-bottom-left-radius:4px}
.cw form{display:flex;gap:8px;padding:10px;border-top:1px solid var(--line)}.cw input{flex:1;font:15px var(--bf);padding:10px 12px;border-radius:12px;border:1px solid var(--line);background:var(--bg);color:var(--ink)}.cw form button{border:0;background:var(--p);color:#fff;border-radius:12px;padding:0 14px;font-weight:600;cursor:pointer}
.cw-wa{display:block;text-align:center;padding:8px;font-size:13.5px;font-weight:600;color:#128c4b;text-decoration:none;border-top:1px solid var(--line)}
.wa{position:fixed;left:18px;bottom:18px;z-index:30;width:54px;height:54px;border-radius:999px;background:#25d366;color:#fff;display:grid;place-items:center;box-shadow:0 10px 30px -8px rgba(0,0,0,.4)}
@media(max-width:1040px){.nav nav{display:none}}@media(max-width:860px){section{padding:56px 0}.hero .w,.about .w,.contact .w{grid-template-columns:1fr}.grid,.gal{grid-template-columns:1fr 1fr}.stats .w{grid-template-columns:1fr 1fr}.art{aspect-ratio:4/3.2}}
@media(max-width:560px){.cw-b{padding:0 16px}.cw-b span{display:none}.grid,.gal{grid-template-columns:1fr}.hero{padding:48px 0}.nav .btn{display:none}.band{padding:40px 20px}}`;
}

function makeCtx(edit) {
  // e(path) adds an editor hook only in edit mode; t(text, path) prints escaped text with that hook
  const e = (sid, path) => (edit ? ` data-e="${esc(sid + '|' + path)}"` : '');
  return { e, t: (v, sid, path, tag = 'span') => `<${tag}${e(sid, path)}>${esc(v)}</${tag}>` };
}

const R = {
  nav: (p, id, x, site, page, live) => `<header class="nav"><div class="w"><a class="brand" href="${live.base || '/'}"><i></i>${x.t(p.brand || site.name, id, 'brand')}</a><nav>${p.links.map((l, i) => `<a href="${esc(l.href)}">${x.t(l.label, id, `links.${i}.label`)}</a>`).join('')}${(site.pages || []).filter((pg) => pg.slug && pg.slug !== page.slug).slice(0, 1).map((pg) => `<a href="${esc((live.base || '') + '/' + pg.slug)}">${esc(pg.title.length > 22 ? pg.title.slice(0, 20) + '…' : pg.title)}</a>`).join('')}</nav>${p.cta.label ? `<a class="btn" href="${esc(p.cta.href)}">${x.t(p.cta.label, id, 'cta.label')}</a>` : ''}</div></header>`,
  hero: (p, id, x, site) => `<section class="hero ${p.variant}"><div class="w"><div>${p.eyebrow ? `<span class="eyebrow"${x.e(id, 'eyebrow')}>${esc(p.eyebrow)}</span>` : ''}<h1${x.e(id, 'title')}>${esc(p.title)}</h1><p${x.e(id, 'subtitle')}>${esc(p.subtitle)}</p><div class="ctas">${p.cta.label ? `<a class="btn" href="${esc(p.cta.href)}">${x.t(p.cta.label, id, 'cta.label')}</a>` : ''}${p.cta2.label ? `<a class="btn ghost" href="${esc(p.cta2.href)}">${x.t(p.cta2.label, id, 'cta2.label')}</a>` : ''}</div>${p.badges.length ? `<div class="badges">${p.badges.map((b, i) => `<span>${svg('check', 16)}${x.t(b, id, `badges.${i}`)}</span>`).join('')}</div>` : ''}</div>${p.variant === 'split' ? `<div class="art">${p.image ? `<img src="${esc(p.image)}" alt="" loading="eager">` : `<span class="big">${svg(heroIcon(site), 300)}</span>`}<div class="card"><span class="dot">${svg('calendar', 22)}</span><div><b>Book a visit</b><small>Pick a time that suits you</small></div></div></div>` : ''}</div></section>`,
  stats: (p, id, x) => `<section class="stats"><div class="w">${p.items.map((s, i) => `<div><b${x.e(id, `items.${i}.value`)}>${esc(s.value)}</b>${x.t(s.label, id, `items.${i}.label`)}</div>`).join('')}</div></section>`,
  features: (p, id, x) => `<section id="services"><div class="w"><h2 class="h2"${x.e(id, 'title')}>${esc(p.title)}</h2>${p.subtitle ? `<p class="sub"${x.e(id, 'subtitle')}>${esc(p.subtitle)}</p>` : ''}<div class="grid">${p.items.map((s, i) => `<div class="card2"><div class="ic">${svg(s.icon)}</div><h3${x.e(id, `items.${i}.title`)}>${esc(s.title)}</h3><p${x.e(id, `items.${i}.text`)}>${esc(s.text)}</p>${s.price ? `<span class="price"${x.e(id, `items.${i}.price`)}>${esc(s.price)}</span>` : ''}</div>`).join('')}</div></div></section>`,
  about: (p, id, x, site) => `<section id="about" class="about alt"><div class="w"><div class="photo">${p.image ? `<img src="${esc(p.image)}" alt="" loading="lazy">` : svg(heroIcon(site), 120)}</div><div><h2${x.e(id, 'title')}>${esc(p.title)}</h2><p${x.e(id, 'text')}>${esc(p.text)}</p>${p.points.length ? `<ul class="pts">${p.points.map((t, i) => `<li>${svg('check', 18)}${x.t(t, id, `points.${i}`)}</li>`).join('')}</ul>` : ''}</div></div></section>`,
  steps: (p, id, x) => `<section><div class="w"><h2 class="h2"${x.e(id, 'title')}>${esc(p.title)}</h2><p class="sub"></p><div class="grid steps">${p.items.map((s, i) => `<div class="card2 step"><h3${x.e(id, `items.${i}.title`)}>${esc(s.title)}</h3><p${x.e(id, `items.${i}.text`)}>${esc(s.text)}</p></div>`).join('')}</div></div></section>`,
  testimonials: (p, id, x) => `<section id="reviews" class="alt"><div class="w"><h2 class="h2"${x.e(id, 'title')}>${esc(p.title)}</h2><p class="sub"></p><div class="grid">${p.items.map((s, i) => `<figure class="card2 quote" style="margin:0"><p${x.e(id, `items.${i}.quote`)}>“${esc(s.quote)}”</p><figcaption class="who"><b${x.e(id, `items.${i}.name`)}>${esc(s.name)}</b><small${x.e(id, `items.${i}.role`)}>${esc(s.role)}</small></figcaption></figure>`).join('')}</div></div></section>`,
  pricing: (p, id, x) => `<section id="pricing"><div class="w"><h2 class="h2"${x.e(id, 'title')}>${esc(p.title)}</h2><p class="sub"${x.e(id, 'subtitle')}>${esc(p.subtitle)}</p><div class="plans">${p.plans.map((s, i) => `<div class="card2 plan${s.featured ? ' feat' : ''}"><h3${x.e(id, `plans.${i}.name`)}>${esc(s.name)}</h3><div class="amt"><span${x.e(id, `plans.${i}.price`)}>${esc(s.price)}</span> <small style="font-size:15px;color:var(--ink2)">${esc(s.period)}</small></div><ul>${s.features.map((f, j) => `<li>${svg('check', 16)} ${x.t(f, id, `plans.${i}.features.${j}`)}</li>`).join('')}</ul><a class="btn${s.featured ? '' : ' ghost'}" href="#contact">${x.t(s.cta, id, `plans.${i}.cta`)}</a></div>`).join('')}</div></div></section>`,
  gallery: (p, id, x, site) => `<section id="gallery"><div class="w"><h2 class="h2"${x.e(id, 'title')}>${esc(p.title)}</h2><p class="sub"></p><div class="gal">${p.images.map((g, i) => `<figure><div class="photo">${g.src ? `<img src="${esc(g.src)}" alt="${esc(g.caption)}" loading="lazy">` : svg(heroIcon(site), 64)}</div>${g.caption ? `<figcaption${x.e(id, `images.${i}.caption`)}>${esc(g.caption)}</figcaption>` : ''}</figure>`).join('')}</div></div></section>`,
  team: (p, id, x) => `<section id="team" class="alt"><div class="w"><h2 class="h2"${x.e(id, 'title')}>${esc(p.title)}</h2><p class="sub"></p><div class="team">${p.members.map((m, i) => `<div><div class="photo">${m.image ? `<img src="${esc(m.image)}" alt="${esc(m.name)}" loading="lazy">` : svg('user', 56)}</div><b${x.e(id, `members.${i}.name`)}>${esc(m.name)}</b><div style="color:var(--ink2)"${x.e(id, `members.${i}.role`)}>${esc(m.role)}</div></div>`).join('')}</div></div></section>`,
  faq: (p, id, x) => `<section id="faq"><div class="w"><h2 class="h2"${x.e(id, 'title')}>${esc(p.title)}</h2><p class="sub"></p><div class="faq">${p.items.map((q, i) => `<details${i === 0 ? ' open' : ''}><summary${x.e(id, `items.${i}.q`)}>${esc(q.q)}</summary><p${x.e(id, `items.${i}.a`)}>${esc(q.a)}</p></details>`).join('')}</div></div></section>`,
  cta: (p, id, x) => `<section><div class="w"><div class="band"><h2 style="font-size:clamp(28px,4vw,40px)"${x.e(id, 'title')}>${esc(p.title)}</h2><p${x.e(id, 'subtitle')}>${esc(p.subtitle)}</p><a class="btn" href="${esc(p.button.href)}">${x.t(p.button.label, id, 'button.label')}</a></div></div></section>`,
  contact: (p, id, x, site, page, live) => `<section id="contact" class="contact alt"><div class="w"><div><h2${x.e(id, 'title')}>${esc(p.title)}</h2><p style="color:var(--ink2)"${x.e(id, 'subtitle')}>${esc(p.subtitle)}</p><div class="info">${p.phone ? `<a href="tel:${esc(p.phone)}">${svg('phone')}<span${x.e(id, 'phone')}>${esc(p.phone)}</span></a>` : ''}${p.email ? `<a href="mailto:${esc(p.email)}">${svg('mail')}<span${x.e(id, 'email')}>${esc(p.email)}</span></a>` : ''}${p.address ? `<div>${svg('map')}<span${x.e(id, 'address')}>${esc(p.address)}</span></div>` : ''}${p.hours ? `<div>${svg('clock')}<span${x.e(id, 'hours')}>${esc(p.hours)}</span></div>` : ''}</div></div>${p.form ? leadForm(p, id, x, site, page, live) : ''}</div></section>`,
  footer: (p, id, x) => `<footer class="f"><div class="w"><span${x.e(id, 'text')}>${esc(p.text)}</span><span>${p.links.map((l, i) => `<a href="${esc(l.href)}">${x.t(l.label, id, `links.${i}.label`)}</a>`).join('')}</span></div></footer>`,
};
function heroIcon(site) { return { clinic: 'stethoscope', dental: 'tooth', salon: 'scissors', coach: 'target', realestate: 'home', agency: 'megaphone' }[site.niche] || 'sparkle'; }

const btnLabel = (b) => { const v = (b && typeof b === 'object' ? String(b.label || b.text || '') : String(b || '')).trim(); return v && v !== '[object Object]' ? v : 'Send'; };
function leadForm(p, id, x, site, page, live) {
  const action = live.leadUrl || '';
  return `<form class="lead" data-lead method="post" action="${esc(action)}" novalidate><input type="hidden" name="site" value="${esc(site.id)}"><input type="hidden" name="sig" value="${esc(live.sig || '')}"><input type="hidden" name="page" value="${esc(page.slug)}"><label class="hp">Website <input name="website_url" tabindex="-1" autocomplete="off"></label><label>Your name<input name="name" required autocomplete="name"></label><label>Phone<input name="phone" type="tel" autocomplete="tel" inputmode="tel"></label><label>Email<input name="email" type="email" autocomplete="email"></label><label>How can we help?<textarea name="message" rows="3"></textarea></label><button class="btn" type="submit" style="justify-content:center">${x.t(btnLabel(p.button), id, 'button')}</button><div class="msg" role="status" aria-live="polite"></div></form>`;
}
const FORM_JS = `document.querySelectorAll('form[data-lead]').forEach(function(f){f.addEventListener('submit',function(ev){ev.preventDefault();var m=f.querySelector('.msg'),b={};new FormData(f).forEach(function(v,k){b[k]=v});if(!f.action||f.getAttribute('action')===''){m.className='msg ok';m.textContent='Preview only: the form works once the site is published.';return}m.textContent='Sending…';fetch(f.getAttribute('action'),{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(b)}).then(function(r){return r.json().then(function(d){if(!r.ok)throw new Error(d.message||'Could not send');m.className='msg ok';m.textContent='Thanks! We will get back to you soon.';f.reset()})}).catch(function(e){m.className='msg err';m.textContent=e.message})})})`;

function chatWidget(site, token, waNum) {
  if (!/^[a-f0-9]{32}$/.test(String(token || ''))) return '';
  const waLink = waNum ? `<a class="cw-wa" href="https://wa.me/${esc(waNum)}" target="_blank" rel="noopener">Or chat on WhatsApp</a>` : '';
  return `<button class="cw-b" id="cwb" aria-expanded="false" aria-controls="cw">${svg("chat", 22)}<span>Chat with us</span></button><div class="cw" id="cw" role="dialog" aria-label="Chat"><header><div>${esc(site.name)}<small>Ask about services, prices or a booking</small></div><button type="button" id="cwx" aria-label="Close">×</button></header><div class="lg" id="cwl"><div class="m out">Hi! 👋 How can we help you today?</div></div>${waLink}<form id="cwf"><input id="cwi" maxlength="1000" placeholder="Type a message…" aria-label="Message" autocomplete="off"><button>Send</button></form></div>
<script>(function(){var t=${JSON.stringify(token)},k='aidc-'+t,v=localStorage.getItem(k);if(!v){v=Math.random().toString(16).slice(2)+Math.random().toString(16).slice(2);localStorage.setItem(k,v)}
var w=document.getElementById('cw'),b=document.getElementById('cwb'),l=document.getElementById('cwl'),f=document.getElementById('cwf'),i=document.getElementById('cwi');
function tog(o){w.classList.toggle('on',o);b.setAttribute('aria-expanded',o);if(o)i.focus()}b.onclick=function(){tog(!w.classList.contains('on'))};document.getElementById('cwx').onclick=function(){tog(false)};
function line(d,x){var p=document.createElement('div');p.className='m '+d;p.textContent=x;l.appendChild(p);l.scrollTop=l.scrollHeight}
f.onsubmit=function(e){e.preventDefault();var x=i.value.trim();if(!x)return;i.value='';line('in',x);
fetch('/c/'+t+'/message',{method:'POST',headers:{'content-type':'text/plain'},body:JSON.stringify({text:x,visitor:v,site:${JSON.stringify(site.id)}})}).then(function(r){return r.json()}).then(function(d){if(d.reply){line('out',d.reply);return}var ms=(d.messages||[]).filter(function(m){return m.dir==='out'}),lm=ms[ms.length-1],li=(d.messages||[]).slice(-1)[0];if(lm&&li&&li.dir==='out')line('out',lm.body);else line('out',d.handoffText||'Thanks! The team will reply here shortly. You can also leave your name and phone number here and we will call you back.')}).catch(function(){line('out','Could not send. Please use the contact form.')})}})();</script>`;
}

export function renderPage(site, page, { live = null, edit = false, chat = '' } = {}) {
  const x = makeCtx(edit);
  const l = live || {};
  const theme = site.theme;
  const font = FONTS[theme.font] || FONTS.modern;
  // Published and preview pages never show placeholders ("[Add a real testimonial]"); the editor does, so the owner can fill them.
  const body = (edit ? (page.sections || []) : publicSections(page.sections)).map((s) => {
    const fn = R[s.type];
    if (!fn) return '';
    const html = fn(s.props, s.id, x, site, page, l);
    return edit ? `<div class="sec" data-sec="${esc(s.id)}" data-type="${esc(s.type)}">${html}</div>` : html;
  }).join('\n');
  const contact = (edit ? (page.sections || []) : publicSections(page.sections)).find((s) => s.type === 'contact');
  // One bubble only: with the chat assistant on, WhatsApp is a link inside the chat panel (no second floating button).
  const waNum = contact && contact.props.whatsapp ? String(contact.props.whatsapp).replace(/^\+/, '').replace(/[^0-9]/g, '') : '';
  const chatOn = !edit && /^[a-f0-9]{32}$/.test(String(chat || ''));
  const wa = !chatOn && contact && contact.props.whatsapp ? `<a class="wa" href="https://wa.me/${esc(contact.props.whatsapp.replace(/^\+/, ''))}" aria-label="WhatsApp" target="_blank" rel="noopener">${svg('chat', 26)}</a>` : '';
  const title = page.seo.title || (page.slug ? page.title + ' | ' + site.name : site.name);
  const desc = page.seo.description || '';
  const canonical = l.canonical ? `<link rel="canonical" href="${esc(l.canonical)}"><meta property="og:url" content="${esc(l.canonical)}">` : '';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><meta name="description" content="${esc(desc)}"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}"><meta property="og:type" content="website">${canonical}<meta name="theme-color" content="${esc(theme.primary)}">${live ? '' : '<meta name="robots" content="noindex">'}<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link rel="stylesheet" href="https://fonts.googleapis.com/css2?${font.css}&display=swap"><style>${css(theme)}${edit ? EDIT_CSS : ''}</style></head><body>${body}${wa}<script>${FORM_JS}</script>${edit ? '' : chatWidget(site, chat, waNum)}${edit ? `<script>${EDIT_JS}</script>` : ''}</body></html>`;
}

const EDIT_CSS = `.sec{position:relative}.sec:hover{outline:2px dashed rgba(79,70,229,.55);outline-offset:-2px}.sec.sel{outline:2px solid #4f46e5;outline-offset:-2px}[data-e]{cursor:text;border-radius:4px}[data-e]:hover{background:rgba(79,70,229,.08)}[data-e]:focus{outline:2px solid #4f46e5;background:rgba(79,70,229,.06)}
.tb{position:absolute;top:10px;right:10px;z-index:50;display:none;gap:4px;background:#14142b;padding:5px;border-radius:12px;box-shadow:0 10px 30px -10px rgba(0,0,0,.5);font:500 13px Inter,system-ui,sans-serif}.sec:hover>.tb,.sec.sel>.tb{display:flex}.tb button{background:transparent;color:#fff;border:0;border-radius:8px;padding:7px 10px;cursor:pointer;font:inherit}.tb button:hover{background:rgba(255,255,255,.14)}.tb .ai{background:linear-gradient(120deg,#4f46e5,#8b5cf6 55%,#0ea5e9)}.tb .lbl{color:#b4b5c8;padding:7px 8px}`;
const EDIT_JS = `(function(){var post=function(m){parent.postMessage(Object.assign({wb:1},m),'*')};
document.addEventListener('click',function(e){var a=e.target.closest('a');if(a)e.preventDefault();var t=e.target.closest('[data-e]');var s=e.target.closest('.sec');
if(e.target.closest('.tb'))return;document.querySelectorAll('.sec.sel').forEach(function(x){x.classList.remove('sel')});if(s){s.classList.add('sel');post({t:'select',id:s.dataset.sec})}
if(t&&!t.isContentEditable){t.setAttribute('contenteditable','plaintext-only');t.focus()}},true);
document.addEventListener('keydown',function(e){var t=e.target;if(t.dataset&&t.dataset.e&&e.key==='Enter'&&!e.shiftKey){e.preventDefault();t.blur()}if(e.key==='Escape'&&t.blur)t.blur()});
document.addEventListener('focusout',function(e){var t=e.target;if(!t.dataset||!t.dataset.e)return;t.removeAttribute('contenteditable');var v=t.innerText.replace(/^“|”$/g,'').trim();post({t:'text',path:t.dataset.e,value:v})});
document.querySelectorAll('.sec').forEach(function(s){var tb=document.createElement('div');tb.className='tb';tb.innerHTML='<span class="lbl">'+s.dataset.type+'</span><button data-a="ai" class="ai" title="Change this section with AI">✦ AI edit</button><button data-a="up" title="Move up">↑</button><button data-a="down" title="Move down">↓</button><button data-a="dup" title="Duplicate">⧉</button><button data-a="del" title="Delete">✕</button>';
tb.addEventListener('click',function(e){var b=e.target.closest('button');if(!b)return;e.stopPropagation();e.preventDefault();post({t:'action',a:b.dataset.a,id:s.dataset.sec})});s.appendChild(tb)});
window.addEventListener('message',function(e){if(e.data&&e.data.wbScroll){var el=document.querySelector('[data-sec="'+e.data.wbScroll+'"]');if(el){el.scrollIntoView({behavior:'smooth',block:'start'});document.querySelectorAll('.sec.sel').forEach(function(x){x.classList.remove('sel')});el.classList.add('sel')}}});
post({t:'ready'})})();`;
