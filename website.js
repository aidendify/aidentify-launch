// AIdentify Funnel builder (the "Funnel" tab; the files and /api/sites keep the old website/site names). Plain JS, no framework. Talks to /api/sites (lib/sites/routes.js).
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const token = () => localStorage.getItem('aaas_clinic_token') || localStorage.getItem('aidentify_launch_token') || '';
const EMBED = new URLSearchParams(location.search).get('embed') === '1';
const app = $('#app');

async function api(path, body, method, confirmed) {
  const r = await fetch(path, { method: method || (body === undefined ? 'GET' : 'POST'), headers: { 'content-type': 'application/json', ...(confirmed ? { 'x-confirm-credits': '1' } : {}), ...(token() ? { authorization: 'Bearer ' + token() } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const ct = r.headers.get('content-type') || '';
  const data = ct.includes('json') ? await r.json().catch(() => ({})) : await r.text();
  if (r.status === 401) { signedOut(); throw new Error('Please sign in again.'); }
  // Big actions (a website build is 100 credits) ask first: the server answers 409 "confirm" until the owner agrees.
  if (r.status === 409 && data && data.error === 'confirm' && !confirmed) {
    if (window.confirm(data.message || 'This uses credits. Continue?')) return api(path, body, method, true);
    const e = new Error('Cancelled. No credits were used.'); e.code = 'cancelled'; throw e;
  }
  if (!r.ok) { const e = new Error((data && data.message) || 'Something went wrong.'); e.code = data && data.error; e.recharge = data && data.recharge; throw e; }
  return data;
}
function toast(t, ms = 2600) { const el = $('#toast'); el.textContent = t; el.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.remove('on'), ms); }
function fail(e) { toast(e.recharge ? e.message + ' Open Settings › AI credits to recharge.' : e.message, 5000); }
const ico = {
  send: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M5 12l7-7 7 7"/></svg>',
  up: '↑', down: '↓', del: '✕', ai: '✦',
  desk: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="4" width="20" height="13" rx="2"/><path d="M8 21h8M12 17v4"/></svg>',
  mob: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="6" y="2" width="12" height="20" rx="2"/><path d="M11 18h2"/></svg>',
};

let meta = null, site = null, pageId = '', sel = '', tab = 'ai', device = 'd', chat = [], saveTimer = null, saving = '', domainPoll = null, generating = false;

function signedOut() {
  app.innerHTML = `<div class="gen"><h2>Sign in to build your Funnel</h2><p class="muted">Your Funnels live inside your AIdentify account.</p><p><a class="btn pri" href="/start">Sign in</a></p></div>`;
}

// ---------- Home: prompt, templates, your sites ----------
const EXAMPLES = {
  clinic: 'A family clinic called CareFirst in Hyderabad with 3 doctors, general consultations, health check-ups and teleconsultations',
  dental: 'A dental clinic called Dr. Smile Dental Care in Koramangala, Bengaluru offering root canal, aligners, implants and whitening, open 7 days',
  salon: 'A unisex salon called Glow Studio in Pune for haircuts, colour, facials and bridal makeup',
  coach: 'A career coach called Momentum Coaching helping mid-level managers in India get promoted, with a free discovery call',
  realestate: 'A real estate broker called Keystone Realty selling RERA-approved flats and villas in Gachibowli, Hyderabad',
  agency: 'A digital marketing agency called Sample Agency running Google and Meta ads, SEO and email campaigns for D2C brands',
};
// the example in the prompt box matches the owner's industry (an agency never sees a dental clinic example)
const ROLE_EXAMPLE = { dental: 'dental', aesthetic: 'clinic', studio: 'salon', realestate: 'realestate', marketing: 'agency', coach: 'coach', institute: 'coach' };
function home() {
  stopPoll();
  const sites = meta.sites;
  app.innerHTML = `<div class="home" id="main">
  ${EMBED ? '' : `<div class="top"><a class="logo" href="/dashboard"><img class="brand-logo" src="/brand/aidentify-mark-small.svg" alt="" width="28" height="28">AIdentify</a><span class="pill pri">Funnel</span><span class="sp"></span>${meta.credits ? `<span class="pill" title="AI credits">${meta.credits.balance} credits</span>` : ''}<a class="btn ghost" href="/dashboard"><span>Back to dashboard</span> ↩</a></div>`}
  <section class="hero">
    <h1>Describe it. <span class="grad-text">Get a Funnel.</span></h1>
    <p class="lead">A real Funnel for your business in under a minute: a page with a lead form that drops into your CRM and your AI chat assistant built in.</p>
    <form class="pbox" id="pform">
      <label class="sr" for="prompt">Describe your business</label>
      <textarea id="prompt" rows="3" placeholder="${esc(EXAMPLES[ROLE_EXAMPLE[meta.role] || ''] || 'Describe your business: its name, what you offer, where, and who it is for')}"></textarea>
      <div class="row"><div class="gets"><span>Funnel</span><span>Lead form → CRM</span><span>AI chat widget</span><span>Your domain</span></div>
      <button class="send" type="submit" aria-label="Generate Funnel">${ico.send}</button></div>
    </form>
    <div class="chips">${meta.niches.filter((n) => EXAMPLES[n.id]).map((n) => `<button class="chip" data-ex="${n.id}">${esc(n.label)}</button>`).join('')}</div>
    <p class="small muted" style="margin-top:14px">${meta.ai ? 'A new AI Funnel uses ' + (meta.buildCredits || 100) + ' credits (₹1 = 1 credit). We ask before using them.' : 'AI is off for this account, so we start from a ready template you can edit.'}</p>
  </section>
  ${sites.length ? `<section class="sec"><h2>Your Funnels <span class="pill">${sites.length}</span></h2><div class="cards">${sites.map(siteCard).join('')}</div></section>` : ''}
  <section class="sec"><h2>Or start from a template</h2><div class="cards">${meta.niches.map((n) => `<button class="card tpl" data-tpl="${n.id}"><div class="thumb" style="background:${tplBg(n.id)}"><div class="mock"><b class="h"></b><b></b><b style="width:80%"></b><b class="c" style="background:${tplColor(n.id)}"></b></div></div><div class="body"><div class="t">${esc(n.label)}</div><span class="muted small">Ready-made sections, edit everything</span></div></button>`).join('')}</div></section>
  </div>`;
  const ta = $('#prompt');
  ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('#pform').requestSubmit(); } });
  $('#pform').addEventListener('submit', (e) => { e.preventDefault(); const v = ta.value.trim(); if (v.length < 8) { ta.focus(); toast('Describe the business in a sentence or two.'); return; } generate({ prompt: v }); });
  app.querySelectorAll('[data-ex]').forEach((b) => b.addEventListener('click', () => { ta.value = EXAMPLES[b.dataset.ex]; ta.focus(); }));
  app.querySelectorAll('[data-tpl]').forEach((b) => b.addEventListener('click', () => generate({ template: b.dataset.tpl, prompt: '' })));
  app.querySelectorAll('[data-open]').forEach((b) => b.addEventListener('click', (e) => { if (e.target.closest('a[target], [data-del-site]')) return; location.hash = '#/site/' + b.dataset.open; }));
  app.querySelectorAll('[data-del-site]').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); deleteSite(b.dataset.delSite, b.dataset.name); }));
}
const TPL = { clinic: ['#0f766e', '#ccfbf1'], dental: ['#0369a1', '#e0f2fe'], salon: ['#9d174d', '#fce7f3'], coach: ['#4338ca', '#e0e7ff'], realestate: ['#1e3a5f', '#e2e8f0'], agency: ['#7c3aed', '#1e1b4b'], local: ['#b45309', '#fef3c7'] };
const tplColor = (id) => (TPL[id] || TPL.local)[0];
const tplBg = (id) => `linear-gradient(135deg, ${(TPL[id] || TPL.local)[1]}, ${(TPL[id] || TPL.local)[0]}33)`;
function siteCard(s) {
  const url = s.urls && (s.urls.custom || s.urls.subdomain || s.urls.pathUrl || s.urls.path);
  return `<div class="card" role="button" tabindex="0" data-open="${s.id}" style="cursor:pointer"><div class="thumb" style="background:linear-gradient(135deg, ${s.theme.primary}22, ${s.theme.accent}44)"><div class="mock"><b class="h"></b><b></b><b style="width:80%"></b><b class="c" style="background:${s.theme.primary}"></b></div></div><div class="body"><div class="t"><span>${esc(s.name)}</span><span style="display:flex;align-items:center;gap:4px">${s.status === 'live' ? '<span class="pill live">Live</span>' : '<span class="pill">Draft</span>'}<button class="ic-btn" type="button" data-del-site="${s.id}" data-name="${esc(s.name)}" title="Delete Funnel" aria-label="Delete ${esc(s.name)}">${ico.del}</button></span></div>${s.status === 'live' && url ? `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(url.replace(/^https?:\/\//, ''))}</a>` : `<span class="muted small">${s.pages} page${s.pages > 1 ? 's' : ''} · edited ${ago(s.updatedAt)}</span>`}</div></div>`;
}
function ago(t) { const m = Math.round((Date.now() - t) / 60000); return m < 1 ? 'just now' : m < 60 ? m + ' min ago' : m < 1440 ? Math.round(m / 60) + ' h ago' : Math.round(m / 1440) + ' d ago'; }
async function deleteSite(id, name) {
  if (!confirm('Delete "' + (name || 'this Funnel') + '"? This removes all its pages and versions.')) return false;
  try {
    await api('/api/sites/' + id, undefined, 'DELETE');
    if (meta && Array.isArray(meta.sites)) meta.sites = meta.sites.filter((x) => x.id !== id);
    if (site && site.id === id) { site = null; location.hash = '#/'; } else home();
    toast('Funnel deleted');
    return true;
  } catch (e) { fail(e); return false; }
}

async function generate(body) {
  if (generating) return; generating = true;
  const steps = body.template ? ['Loading the template', 'Adding your details', 'Wiring lead form + chat'] : ['Understanding your business', 'Writing the copy', 'Designing sections and colours', 'Wiring lead form + AI chat'];
  app.innerHTML = `<div class="gen" id="main"><span class="logo" style="justify-content:center"><img class="brand-logo" src="/aidentify-mark.svg" alt="" width="40" height="40"></span><h2 style="margin-top:14px">Building your Funnel…</h2><p class="muted">${body.prompt ? esc(body.prompt.slice(0, 140)) : 'Starting from a template'}</p><ol class="steps">${steps.map((s, i) => `<li class="${i ? '' : 'on'}"><span class="dot"></span>${s}</li>`).join('')}</ol></div>`;
  let i = 0;
  const lis = [...app.querySelectorAll('.steps li')];
  const tick = setInterval(() => { if (i < lis.length - 1) { lis[i].className = 'done'; i++; lis[i].className = 'on'; } }, body.template ? 350 : 4000);
  try {
    const out = await api('/api/sites', body);
    clearInterval(tick); lis.forEach((l) => { l.className = 'done'; });
    site = out.site; pageId = site.pages[0].id; sel = ''; chat = [{ r: 'a', t: out.ai && out.ai.used ? 'Here is your first draft. Click any text on the page to edit it, or tell me what to change.' : 'Here is a first draft from the template. Click any text to edit it.' }];
    if (out.credits) meta.credits = out.credits;
    if (meta.sites && !meta.sites.some((x) => x.id === out.site.id)) meta.sites.unshift(out.site);
    location.hash = '#/site/' + site.id;
  } catch (e) { clearInterval(tick); fail(e); home(); const ta = $('#prompt'); if (ta && body.prompt) ta.value = body.prompt; }
  finally { generating = false; }
}

// ---------- Editor ----------
const page = () => site.pages.find((p) => p.id === pageId) || site.pages[0];
const secOf = (id) => page().sections.find((s) => s.id === id);
const label = (s) => { const p = s.props; return p.title || p.brand || p.text || (p.items && p.items[0] && (p.items[0].value || p.items[0].title)) || meta.sectionTypes[s.type]; };

async function openSite(id) {
  try {
    if (!site || site.id !== id) { const out = await api('/api/sites/' + id); site = out.site; if (out.credits) meta.credits = out.credits; pageId = site.pages[0].id; sel = ''; chat = chat.length ? chat : [{ r: 'a', t: 'Click any text on the page to edit it, or tell me what to change.' }]; }
    editor();
  } catch (e) { fail(e); location.hash = '#/'; }
}
function editor() {
  app.innerHTML = `<div class="ed" id="main">
  <div class="bar">
    <button class="btn ghost sm" id="back" title="All Funnels">←</button>
    <button class="btn ghost sm mob-only" id="panelBtn">Edit</button>
    <input class="name" id="sname" value="${esc(site.name)}" aria-label="Funnel name">
    <span class="pill ${site.status === 'live' ? 'live' : ''} desk-only" id="stat">${site.status === 'live' ? (site.dirty ? 'Live · unpublished changes' : 'Live') : 'Draft'}</span>
    <span class="sp"></span>
    <span class="save desk-only" id="save"></span>
    <select class="in desk-only" id="pagesel" style="width:auto;max-width:220px;min-height:34px;padding:4px 8px;font-size:14px" aria-label="Page">${site.pages.map((p) => `<option value="${p.id}" ${p.id === pageId ? 'selected' : ''}>${esc(p.title)}${p.slug ? ' (/' + esc(p.slug) + ')' : ''}</option>`).join('')}</select>
    <div class="seg desk-only" role="group" aria-label="Device"><button data-dev="d" class="${device === 'd' ? 'on' : ''}" title="Desktop">${ico.desk}</button><button data-dev="m" class="${device === 'm' ? 'on' : ''}" title="Mobile">${ico.mob}</button></div>
    <button class="btn sm desk-only" id="domainBtn">Domain</button>
    <button class="btn pri sm" id="pubBtn">Publish</button>
  </div>
  <div class="main">
    <aside class="side"><div class="tabs" role="tablist">${[['ai', '✦ AI'], ['sections', 'Sections'], ['pages', 'Pages'], ['style', 'Style'], ['seo', 'SEO'], ['domain', 'Domain'], ['history', 'History']].map(([k, v]) => `<button role="tab" data-tab="${k}" class="${tab === k ? 'on' : ''}">${v}</button>`).join('')}</div><div class="panel" id="panel"></div></aside>
    <div class="stage"><div class="frame ${device === 'm' ? 'm' : ''}" id="frame"><iframe id="pv" title="Funnel preview" sandbox="allow-scripts allow-same-origin allow-forms"></iframe></div></div>
  </div></div>
  <dialog id="dlg"></dialog>`;
  $('#back').onclick = () => { location.hash = '#/'; };
  $('#panelBtn').onclick = () => $('.ed').classList.toggle('panel-open');
  $('#sname').onchange = (e) => { site.name = e.target.value.trim() || site.name; queueSave(); };
  $('#pagesel').onchange = (e) => { pageId = e.target.value; sel = ''; renderPreview(); panel(); };
  app.querySelectorAll('[data-dev]').forEach((b) => b.onclick = () => { device = b.dataset.dev; app.querySelectorAll('[data-dev]').forEach((x) => x.classList.toggle('on', x === b)); $('#frame').classList.toggle('m', device === 'm'); });
  app.querySelectorAll('[data-tab]').forEach((b) => b.onclick = () => { tab = b.dataset.tab; app.querySelectorAll('[data-tab]').forEach((x) => x.classList.toggle('on', x === b)); panel(); });
  $('#pubBtn').onclick = publishDialog;
  $('#domainBtn').onclick = () => { tab = 'domain'; app.querySelectorAll('[data-tab]').forEach((x) => x.classList.toggle('on', x.dataset.tab === 'domain')); panel(); $('.ed').classList.add('panel-open'); };
  renderPreview(); panel();
}
function setSave(t) { saving = t; const el = $('#save'); if (el) el.textContent = t; }
function status() { const el = $('#stat'); if (el) { el.className = 'pill desk-only ' + (site.status === 'live' ? 'live' : ''); el.textContent = site.status === 'live' ? (site.dirty ? 'Live · unpublished changes' : 'Live') : 'Draft'; } }

let lastHtml = '';
async function renderPreview() {
  const pg = page();
  try {
    const html = await api(`/api/sites/${site.id}/preview?edit=1&page=${encodeURIComponent(pg.slug)}`);
    const f = $('#pv'); if (!f) return;
    lastHtml = html;
    f.srcdoc = html;
  } catch (e) { fail(e); }
}
window.addEventListener('message', (e) => {
  const m = e.data;
  if (!m || !m.wb || !site) return;
  if (m.t === 'ready' && sel) $('#pv').contentWindow.postMessage({ wbScroll: sel }, '*');
  if (m.t === 'select') { sel = m.id; if (tab === 'sections' || tab === 'ai') panel(); }
  if (m.t === 'text') setText(m.path, m.value);
  if (m.t === 'action') sectionAction(m.a, m.id);
});
function setText(path, value) {
  const [sid, key] = String(path).split('|');
  const s = secOf(sid); if (!s) return;
  const keys = key.split('.');
  let o = s.props;
  for (let i = 0; i < keys.length - 1; i++) { o = o[/^\d+$/.test(keys[i]) ? Number(keys[i]) : keys[i]]; if (o == null) return; }
  const last = keys[keys.length - 1];
  if (o[last] === value) return;
  o[last] = value;
  queueSave();
}
function queueSave(rerender = false) {
  site.dirty = true; status(); setSave('Saving…');
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    try { const out = await api('/api/sites/' + site.id, { name: site.name, theme: site.theme, pages: site.pages, settings: site.settings }, 'PUT'); site = Object.assign(out.site, {}); setSave('Saved'); if (rerender) renderPreview(); }
    catch (e) { setSave('Not saved'); fail(e); }
  }, rerender ? 50 : 600);
}
async function sectionAction(a, id) {
  const secs = page().sections, i = secs.findIndex((s) => s.id === id);
  if (i < 0) return;
  sel = id;
  if (a === 'ai') { tab = 'ai'; app.querySelectorAll('[data-tab]').forEach((x) => x.classList.toggle('on', x.dataset.tab === 'ai')); panel(); $('.ed').classList.add('panel-open'); setTimeout(() => $('#aiIn') && $('#aiIn').focus(), 50); return; }
  if (a === 'up' && i > 0) [secs[i - 1], secs[i]] = [secs[i], secs[i - 1]];
  if (a === 'down' && i < secs.length - 1) [secs[i + 1], secs[i]] = [secs[i], secs[i + 1]];
  if (a === 'dup') secs.splice(i + 1, 0, JSON.parse(JSON.stringify({ ...secs[i], id: '' })));
  if (a === 'del') { if (!confirm('Delete this ' + (meta.sectionTypes[secs[i].type] || 'section') + ' section?')) return; secs.splice(i, 1); sel = ''; }
  queueSave(true); panel();
}

function panel() {
  const el = $('#panel'); if (!el) return;
  const pg = page();
  if (tab === 'ai') {
    const s = sel && secOf(sel);
    el.innerHTML = `<div class="box soft"><h3>${s ? 'Change this ' + esc(meta.sectionTypes[s.type]) + ' section' : 'Change this page with AI'}</h3><p class="small muted" style="margin:0">${s ? 'Only the selected section changes. <a href="#" id="clearSel">Edit the whole page instead</a>.' : 'Tip: click a section in the preview to change just that part.'}</p></div>
    <div class="chat" id="chat">${chat.slice(-12).map((m) => `<div class="msg ${m.r}">${esc(m.t)}</div>`).join('')}</div>
    <form id="aiForm" class="box" style="padding:8px"><label class="sr" for="aiIn">Instruction</label><textarea class="in" id="aiIn" rows="3" style="border:0;box-shadow:none;resize:vertical" placeholder="${s ? 'e.g. make it warmer and mention free parking' : 'e.g. make the colours calmer and add a pricing section'}"></textarea><div style="display:flex;justify-content:space-between;align-items:center"><span class="small muted">${meta.ai ? (meta.editCredits ? meta.editCredits + ' credits per change' : 'Uses AI credits') : 'AI is off for this account'}</span><button class="btn pri sm" ${meta.ai ? '' : 'disabled'}>✦ Apply</button></div></form>
    <div class="sw">${(s ? ['Make it shorter', 'More persuasive', 'Add a price to each item', 'Translate to Hindi'] : ['Make it more premium', 'Use a dark theme', 'Add a pricing section', 'Write for families']).map((t) => `<button class="chip" data-say="${esc(t)}" style="width:auto;height:auto;border-radius:999px">${esc(t)}</button>`).join('')}</div>`;
    const ce = $('#clearSel'); if (ce) ce.onclick = (e) => { e.preventDefault(); sel = ''; panel(); };
    el.querySelectorAll('[data-say]').forEach((b) => b.onclick = () => { $('#aiIn').value = b.dataset.say; $('#aiIn').focus(); });
    $('#aiIn').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('#aiForm').requestSubmit(); } });
    $('#aiForm').onsubmit = async (e) => {
      e.preventDefault(); const say = $('#aiIn').value.trim(); if (!say) return;
      chat.push({ r: 'u', t: say }, { r: 'a', t: 'Working on it…' }); panel();
      const btn = $('#aiForm button'); btn.disabled = true;
      try {
        const out = s ? await api(`/api/sites/${site.id}/section/ai`, { pageId: pg.id, sectionId: s.id, instruction: say }) : await api(`/api/sites/${site.id}/page/ai`, { pageId: pg.id, instruction: say });
        site = out.site; if (out.credits) meta.credits = out.credits;
        chat[chat.length - 1] = { r: 'a', t: s ? 'Done. I updated that section. Undo any time from History.' : 'Done. I updated the page. Undo any time from History.' };
        status(); renderPreview(); panel();
      } catch (er) { chat[chat.length - 1] = { r: 'a', t: er.message }; panel(); fail(er); }
    };
  }
  if (tab === 'sections') {
    el.innerHTML = `<div class="box soft"><h3>Sections on “${esc(pg.title)}”</h3><span class="small muted">Drag to reorder. Click to jump to it. Click any text in the preview to edit.</span></div>
    <div class="slist" id="slist">${pg.sections.map((s) => `<div class="sitem ${s.id === sel ? 'sel' : ''}" draggable="true" data-sid="${s.id}"><div class="grow"><div class="ty">${esc(meta.sectionTypes[s.type])}</div>${esc(label(s))}</div><button class="ic-btn" data-a="ai" title="Change with AI">✦</button><button class="ic-btn" data-a="del" title="Delete">✕</button></div>`).join('')}</div>
    <div class="box"><h3>Add a section</h3><div style="display:flex;gap:8px"><select class="in" id="addType">${Object.entries(meta.sectionTypes).filter(([k]) => k !== 'nav' && k !== 'footer').map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('')}</select><button class="btn" id="addSec">Add</button></div></div>
    ${sel && secOf(sel) ? imagesBox(secOf(sel)) : ''}`;
    let drag = null;
    el.querySelectorAll('.sitem').forEach((it) => {
      it.onclick = (e) => { const a = e.target.closest('[data-a]'); if (a) { sectionAction(a.dataset.a, it.dataset.sid); return; } sel = it.dataset.sid; $('#pv').contentWindow.postMessage({ wbScroll: sel }, '*'); panel(); };
      it.ondragstart = () => { drag = it.dataset.sid; it.classList.add('drag'); };
      it.ondragend = () => it.classList.remove('drag');
      it.ondragover = (e) => { e.preventDefault(); it.classList.add('over'); };
      it.ondragleave = () => it.classList.remove('over');
      it.ondrop = (e) => { e.preventDefault(); it.classList.remove('over'); const secs = pg.sections; const from = secs.findIndex((s) => s.id === drag), to = secs.findIndex((s) => s.id === it.dataset.sid); if (from < 0 || to < 0 || from === to) return; const [m] = secs.splice(from, 1); secs.splice(to, 0, m); queueSave(true); panel(); };
    });
    $('#addSec').onclick = async () => { try { const at = sel ? pg.sections.findIndex((s) => s.id === sel) + 1 : undefined; const out = await api(`/api/sites/${site.id}/section`, { pageId: pg.id, type: $('#addType').value, index: at }); site = out.site; sel = out.section.id; renderPreview(); panel(); status(); } catch (e) { fail(e); } };
    const ib = $('#imgSave'); if (ib) ib.onclick = () => { const s = secOf(sel); el.querySelectorAll('[data-img]').forEach((inp) => { setText(sel + '|' + inp.dataset.img, inp.value.trim()); }); queueSave(true); toast('Images updated'); };
  }
  if (tab === 'pages') {
    el.innerHTML = `<div class="box soft"><h3>Pages</h3><span class="small muted">Your home page plus landing pages for offers, campaigns or services.</span></div>
    <div class="slist">${site.pages.map((p, i) => `<div class="sitem ${p.id === pageId ? 'sel' : ''}" data-pid="${p.id}" style="cursor:pointer"><div class="grow"><div class="ty">${i ? '/' + esc(p.slug) : 'Home'}</div>${esc(p.title)}</div>${i ? `<button class="ic-btn" data-del="${p.id}" title="Delete page">✕</button>` : ''}</div>`).join('')}</div>
    <form class="box" id="newPage"><h3>✦ New landing page with AI</h3><textarea class="in" id="npIn" rows="3" placeholder="e.g. Diwali offer: 20% off for the first 50 bookings, valid till 15 Nov"></textarea><div style="display:flex;gap:8px;justify-content:flex-end"><button type="button" class="btn sm" id="blankPage">Blank page</button><button class="btn pri sm">✦ Create page</button></div></form>`;
    el.querySelectorAll('[data-pid]').forEach((it) => it.onclick = async (e) => {
      if (e.target.dataset.del) { if (!confirm('Delete this page?')) return; try { const out = await api(`/api/sites/${site.id}/pages/${e.target.dataset.del}`, undefined, 'DELETE'); site = out.site; pageId = site.pages[0].id; editor(); } catch (er) { fail(er); } return; }
      pageId = it.dataset.pid; sel = ''; editor();
    });
    const make = async (body) => { const b = $('#newPage button.pri'); b.disabled = true; b.textContent = 'Creating…'; try { const out = await api(`/api/sites/${site.id}/pages`, body); site = out.site; pageId = out.pageId; if (out.credits) meta.credits = out.credits; toast('Page created'); editor(); } catch (e) { fail(e); b.disabled = false; b.textContent = '✦ Create page'; } };
    $('#newPage').onsubmit = (e) => { e.preventDefault(); const v = $('#npIn').value.trim(); if (v.length < 4) { toast('Say what the page is for.'); return; } make({ prompt: v }); };
    $('#blankPage').onclick = () => { const t = prompt('Page name', 'Services'); if (t) make({ blank: true, title: t }); };
  }
  if (tab === 'style') {
    const t = site.theme;
    const colours = ['#0f766e', '#0369a1', '#4338ca', '#7c3aed', '#9d174d', '#b91c1c', '#b45309', '#15803d', '#1e3a5f', '#111827'];
    el.innerHTML = `<div class="box"><h3>Brand colour</h3><div class="sw">${colours.map((c) => `<button data-col="${c}" class="${t.primary === c ? 'on' : ''}" style="background:${c}" aria-label="${c}"></button>`).join('')}<input type="color" id="colp" value="${t.primary}" aria-label="Custom colour" style="width:34px;height:34px;border:0;background:none;padding:0"></div>
    <h3>Accent</h3><input type="color" id="acc" value="${t.accent}" aria-label="Accent colour" style="width:60px;height:34px;border:0;background:none;padding:0"></div>
    <div class="box"><label class="f">Fonts<select class="in" id="font">${Object.entries(meta.fonts).map(([k, v]) => `<option value="${k}" ${t.font === k ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></label>
    <label class="f">Background<select class="in" id="mode">${[['light', 'Light'], ['warm', 'Warm'], ['dark', 'Dark']].map(([k, v]) => `<option value="${k}" ${t.mode === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
    <label class="f">Corners<select class="in" id="radius">${[['sharp', 'Sharp'], ['soft', 'Soft'], ['round', 'Round']].map(([k, v]) => `<option value="${k}" ${t.radius === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label></div>
    <div class="box"><h3>Built in</h3><label style="display:flex;gap:10px;align-items:center"><input type="checkbox" id="chatOn" ${site.settings && site.settings.chat === false ? '' : 'checked'}> AI chat assistant (your Front Desk) on every page</label><span class="small muted">Every page also has a lead form. Leads go straight into your CRM and dashboard.</span></div>`;
    const set = (k, v) => { site.theme[k] = v; queueSave(true); };
    el.querySelectorAll('[data-col]').forEach((b) => b.onclick = () => { set('primary', b.dataset.col); panel(); });
    $('#colp').onchange = (e) => set('primary', e.target.value);
    $('#acc').onchange = (e) => set('accent', e.target.value);
    ['font', 'mode', 'radius'].forEach((k) => { $('#' + k).onchange = (e) => set(k, e.target.value); });
    $('#chatOn').onchange = (e) => { site.settings = { ...(site.settings || {}), chat: e.target.checked }; queueSave(); };
  }
  if (tab === 'seo') {
    el.innerHTML = `<div class="box soft"><h3>Search & sharing for “${esc(pg.title)}”</h3><span class="small muted">What Google and WhatsApp previews show.</span></div>
    <div class="box"><label class="f">Title <input class="in" id="seoT" maxlength="70" value="${esc(pg.seo.title)}"></label><label class="f">Description <textarea class="in" id="seoD" rows="3" maxlength="170">${esc(pg.seo.description)}</textarea></label>${pg.slug ? `<label class="f">Page address <input class="in" id="seoS" value="${esc(pg.slug)}"></label>` : ''}<button class="btn pri sm" id="seoSave" style="justify-self:end">Save</button></div>
    <div class="box"><span class="small muted">Google preview</span><div style="font-size:18px;color:#1a0dab">${esc(pg.seo.title || site.name)}</div><div style="font-size:13px;color:#4d5156">${esc(pg.seo.description)}</div></div>`;
    $('#seoSave').onclick = () => { pg.seo.title = $('#seoT').value.trim(); pg.seo.description = $('#seoD').value.trim(); if ($('#seoS')) pg.slug = $('#seoS').value.trim(); queueSave(); setTimeout(panel, 700); toast('SEO saved'); };
  }
  if (tab === 'domain') domainPanel(el);
  if (tab === 'history') {
    el.innerHTML = `<div class="box soft"><h3>Version history</h3><span class="small muted">Every AI change and publish is saved. Restore any version.</span></div><div class="slist">${(site.versions || []).map((v) => `<div class="sitem"><div class="grow"><div class="ty">${new Date(v.at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</div>${esc(v.note)}</div><button class="btn sm" data-ver="${v.id}">Restore</button></div>`).join('') || '<span class="muted">No versions yet.</span>'}</div>`;
    el.querySelectorAll('[data-ver]').forEach((b) => b.onclick = async () => { try { const out = await api(`/api/sites/${site.id}/restore`, { versionId: b.dataset.ver }); site = out.site; pageId = site.pages[0].id; toast('Restored'); editor(); } catch (e) { fail(e); } });
  }
}
function imagesBox(s) {
  const fields = [];
  if (s.type === 'hero') fields.push(['image', 'Hero image URL', s.props.image]);
  if (s.type === 'about') fields.push(['image', 'Photo URL', s.props.image]);
  if (s.type === 'gallery') s.props.images.forEach((g, i) => fields.push([`images.${i}.src`, 'Image ' + (i + 1) + ' URL', g.src]));
  if (s.type === 'team') s.props.members.forEach((m, i) => fields.push([`members.${i}.image`, m.name + ' photo URL', m.image]));
  if (s.type === 'contact') fields.push(['phone', 'Phone', s.props.phone], ['whatsapp', 'WhatsApp number', s.props.whatsapp], ['email', 'Email', s.props.email]);
  if (!fields.length) return '';
  return `<div class="box"><h3>${s.type === 'contact' ? 'Contact details' : 'Images'}</h3>${fields.map(([k, l, v]) => `<label class="f">${esc(l)}<input class="in" data-img="${k}" value="${esc(v || '')}" placeholder="${s.type === 'contact' ? '' : 'https://…'}"></label>`).join('')}<button class="btn sm" id="imgSave" style="justify-self:end">Save</button></div>`;
}

// ---------- Publish ----------
function publishDialog() {
  const d = $('#dlg'), u = site.urls || {};
  const live = site.status === 'live';
  d.innerHTML = `<div class="dlg"><h2>${live ? 'Update your live Funnel' : 'Publish your Funnel'}</h2>
  <p class="muted" style="margin:0">${site.pages.length} page${site.pages.length > 1 ? 's' : ''}. Lead form → CRM${site.settings && site.settings.chat === false ? '' : ' and AI chat assistant'} included. Publishing is free.</p>
  <div class="box"><h3>Where it will be live</h3>
   <div class="link"><span class="pill ${live ? 'live' : ''}">${live ? 'Live' : 'Free'}</span><a href="${esc(u.pathUrl || u.path || '#')}" target="_blank" rel="noopener">${esc((u.pathUrl || (location.origin + (u.path || '/s/your-site'))).replace(/^https?:\/\//, ''))}</a></div>
   ${meta.hosting.subdomain ? `<div class="link"><span class="pill">Subdomain</span><a href="${esc(u.subdomain || '#')}" target="_blank" rel="noopener">${esc((u.subdomain || site.slug + '.' + meta.hosting.subdomain).replace(/^https?:\/\//, ''))}</a></div>` : ''}
   ${site.domain ? `<div class="link"><span class="pill ${site.domain.status === 'live' ? 'live' : 'wait'}">${site.domain.status === 'live' ? 'Your domain' : 'Waiting for DNS'}</span><a href="https://${esc(site.domain.name)}" target="_blank" rel="noopener">${esc(site.domain.name)}</a></div>` : `<button class="btn sm" id="toDomain" style="justify-self:start">+ Connect your own domain</button>`}
  </div>
  <div class="acts"><button class="btn ghost danger" id="delSite">Delete</button>${live ? '<button class="btn ghost danger" id="unpub">Unpublish</button>' : ''}<button class="btn" id="cancel">Cancel</button><button class="btn pri" id="go">${live ? 'Publish changes' : 'Publish now'}</button></div></div>`;
  d.showModal();
  $('#cancel').onclick = () => d.close();
  const td = $('#toDomain'); if (td) td.onclick = () => { d.close(); $('#domainBtn').click(); };
  const un = $('#unpub'); if (un) un.onclick = async () => { try { const out = await api(`/api/sites/${site.id}/unpublish`, {}); site = out.site; d.close(); status(); toast('Unpublished'); } catch (e) { fail(e); } };
  const ds = $('#delSite'); if (ds) ds.onclick = async () => { if (await deleteSite(site.id, site.name)) d.close(); };
  $('#go').onclick = async () => {
    const b = $('#go'); b.disabled = true; b.textContent = 'Publishing…';
    try {
      const out = await api(`/api/sites/${site.id}/publish`, {});
      site = out.site; status(); setSave('');
      const url = out.urls.custom || out.urls.subdomain || out.urls.pathUrl || (location.origin + out.urls.path);
      d.innerHTML = `<div class="dlg"><h2>🎉 Your Funnel is live</h2><div class="link"><span class="pill live">Live</span><a href="${esc(url)}" target="_blank" rel="noopener">${esc(url.replace(/^https?:\/\//, ''))}</a><button class="copy" data-copy="${esc(url)}">Copy</button></div>${site.pages.length > 1 ? `<div class="small muted">Landing pages: ${site.pages.slice(1).map((p) => esc(url + '/' + p.slug).replace(/^https?:\/\//, '')).join(', ')}</div>` : ''}<p class="muted small" style="margin:0">Share it on WhatsApp, Instagram and Google Business. New leads show up in your CRM.</p><div class="acts">${site.domain ? '' : '<button class="btn" id="toDomain2">Connect a domain</button>'}<a class="btn pri" href="${esc(url)}" target="_blank" rel="noopener">Open Funnel</a></div></div>`;
      d.querySelectorAll('[data-copy]').forEach((c) => c.onclick = () => { navigator.clipboard.writeText(c.dataset.copy); toast('Link copied'); });
      const t2 = $('#toDomain2'); if (t2) t2.onclick = () => { d.close(); $('#domainBtn').click(); };
    } catch (e) { fail(e); b.disabled = false; b.textContent = 'Publish now'; }
  };
}

// ---------- Domain ----------
function stopPoll() { clearInterval(domainPoll); domainPoll = null; }
function domainPanel(el) {
  const d = site.domain;
  if (!d) {
    stopPoll();
    el.innerHTML = `<div class="box soft"><h3>Connect your own domain</h3><span class="small muted">Use a domain you already own (from GoDaddy, Hostinger, BigRock, Namecheap…). SSL (https) is set up for you.</span></div>
    <form class="box" id="domForm"><label class="f">Your domain<input class="in" id="domIn" placeholder="mybusiness.in or www.mybusiness.com" autocomplete="off" inputmode="url"></label><button class="btn pri">Connect domain</button>
    ${meta.hosting.customDomains ? '' : '<span class="small muted">Custom domains open soon, when AIdentify moves to its own servers. You can save your domain now: we show the records to add and switch it on automatically once they point to us.</span>'}</form>
    <div class="box"><h3>Don’t have a domain?</h3><span class="small muted">Your Funnel is already live for free at ${esc((site.urls && (site.urls.pathUrl || site.urls.path)) || 'your free link after publishing')}. A .in domain costs about ₹500–₹900 a year.</span></div>`;
    $('#domForm').onsubmit = async (e) => {
      e.preventDefault(); const v = $('#domIn').value.trim(); if (!v) return;
      const b = $('#domForm button'); b.disabled = true; b.textContent = 'Connecting…';
      try { const out = await api(`/api/sites/${site.id}/domain`, { domain: v }); site = out.site; panel(); } catch (er) { fail(er); b.disabled = false; b.textContent = 'Connect domain'; }
    };
    return;
  }
  const live = d.status === 'live';
  el.innerHTML = `<div class="box"><div style="display:flex;justify-content:space-between;align-items:center;gap:8px"><h3 style="font-size:16px">${esc(d.name)}</h3><span class="pill ${live ? 'live' : 'wait'}">${live ? 'Connected · SSL on' : d.verified && d.misconfigured ? 'Waiting for DNS' : d.verified ? 'Checking' : 'Waiting for DNS'}</span></div>
  ${live ? `<span class="small muted">Visitors to ${esc(d.name)} now see this Funnel.</span>` : `<span class="small muted">Add ${d.records.length > 1 ? 'these records' : 'this record'} at your domain provider (DNS settings). It usually takes 5–30 minutes, sometimes up to 24 hours. We check automatically.</span>`}</div>
  ${live ? '' : `<div class="box" style="overflow:auto"><table class="recs"><thead><tr><th>Type</th><th>Name / Host</th><th>Value / Points to</th></tr></thead><tbody>${d.records.map((r) => `<tr><td>${esc(r.type)}</td><td>${esc(r.name)}<button class="copy" data-copy="${esc(r.name)}">Copy</button></td><td>${esc(r.value)}<button class="copy" data-copy="${esc(r.value)}">Copy</button></td></tr>`).join('')}</tbody></table><span class="small muted">${d.records.map((r) => esc(r.why)).filter((x, i, a) => a.indexOf(x) === i).join(' ')}</span></div>`}
  <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn pri sm" id="domCheck">${live ? 'Re-check' : 'Check now'}</button><a class="btn sm" href="https://${esc(d.name)}" target="_blank" rel="noopener">Open ${esc(d.name)}</a><button class="btn ghost sm danger" id="domRm">Remove</button></div>
  <span class="small muted" id="domWhen">Last checked ${d.checkedAt ? ago(d.checkedAt) : 'not yet'}${meta.hosting.customDomains ? '' : ' · custom domains open soon'}</span>
  ${site.status === 'live' ? '' : '<div class="box soft"><span class="small">Publish the Funnel too, so the domain has something to show.</span></div>'}`;
  el.querySelectorAll('[data-copy]').forEach((c) => c.onclick = () => { navigator.clipboard.writeText(c.dataset.copy); toast('Copied'); });
  const check = async (quiet) => {
    try { const out = await api(`/api/sites/${site.id}/domain`); const was = site.domain && site.domain.status; site.domain = out.domain; if (out.urls) site.urls = out.urls; if (tab === 'domain') panel(); if (out.domain && out.domain.status === 'live' && was !== 'live') toast('🎉 ' + out.domain.name + ' is connected'); else if (!quiet) toast(out.domain.status === 'live' ? 'Connected' : 'Not yet. DNS changes can take a little while.'); } catch (e) { if (!quiet) fail(e); }
  };
  $('#domCheck').onclick = () => check(false);
  $('#domRm').onclick = async () => { if (!confirm('Disconnect ' + d.name + '?')) return; try { const out = await api(`/api/sites/${site.id}/domain`, undefined, 'DELETE'); site = out.site; stopPoll(); panel(); toast('Domain removed'); } catch (e) { fail(e); } };
  if (!live && !domainPoll) domainPoll = setInterval(() => { if (tab === 'domain' && site && site.domain && site.domain.status !== 'live') check(true); else stopPoll(); }, 20000);
}

// ---------- Router ----------
async function route() {
  if (!token()) return signedOut();
  try { if (!meta) meta = await api('/api/sites'); } catch (e) { if (e.message !== 'Please sign in again.') app.innerHTML = `<div class="gen"><h2>Could not load</h2><p class="muted">${esc(e.message)}</p></div>`; return; }
  const m = location.hash.match(/^#\/site\/(w[a-f0-9]{10})/);
  if (m) return openSite(m[1]);
  site = null;
  try { meta = await api('/api/sites'); } catch { /* keep old list */ }
  // The idea typed on the home page: the dashboard opens /website?embed=1&idea=… once, and we build from it.
  const q = new URLSearchParams(location.search), idea = (q.get('idea') || '').trim();
  if (idea) {
    q.delete('idea'); history.replaceState(null, '', location.pathname + (q.toString() ? '?' + q : '') + location.hash);
    if (idea.length >= 8) return generate({ prompt: idea.slice(0, 2000) });
  }
  home();
}
// One global theme: follow the dashboard's Dark mode switch (as_theme), live.
function applyTheme() { try { const t = localStorage.getItem('as_theme'); document.documentElement.dataset.theme = t === 'dark' ? 'dark' : 'light'; } catch (e) { /* private mode */ } }
applyTheme();
window.addEventListener('storage', (e) => { if (e.key === 'as_theme') applyTheme(); });
window.addEventListener('hashchange', route);
route();
