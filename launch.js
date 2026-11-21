const TOKEN = 'aidentify_launch_token';
const path = () => (location.pathname.replace(/\/$/, '') || '/projects');
const $ = (id) => document.getElementById(id);
const token = () => localStorage.getItem(TOKEN) || '';
const qs = (name) => new URLSearchParams(location.search).get(name) || '';
function escapeHtml(s) { return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
async function api(p, body, method) {
  const r = await fetch(p, { method: method || (body === undefined ? 'GET' : 'POST'), headers: { 'content-type': 'application/json', ...(token() ? { authorization: 'Bearer ' + token() } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  let data = null; try { data = JSON.parse(text); } catch { data = text; }
  if (!r.ok) throw new Error((data && data.message) || 'Something went wrong.');
  return data;
}
function speakInto(el) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR || !el) return false;
  const rec = new SR(); rec.lang = 'en-IN';
  rec.onresult = (e) => { el.value = e.results[0][0].transcript; };
  try { rec.start(); } catch { /* already listening */ }
  return true;
}
function authLink(href) {
  const email = sessionStorage.getItem('launch_email') || '';
  return href + '#as_auth=' + encodeURIComponent(token()) + (email ? '&em=' + encodeURIComponent(email) : '');
}
function showApp(on) {
  $('auth').hidden = !on ? false : true;
  $('shell').hidden = !on;
  document.querySelectorAll('[data-nav]').forEach((a) => a.classList.toggle('on', a.getAttribute('data-nav') === path() || (path() === '/start' && a.getAttribute('data-nav') === '/studio')));
}

let state = null;
async function load() {
  state = await api('/api/launch');
  paintProjects();
  paintStudio();
  paintDash();
  paintTeam();
  paintSettings();
}

function paintProjects() {
  const site = state && state.site;
  const box = $('project-cards');
  if (!site) { box.innerHTML = '<article class="card"><h2>No website yet</h2><p class="muted">Describe the business below and we will draft the first page.</p></article>'; return; }
  box.innerHTML = `<a class="card project" href="/studio"><div class="shot"></div><div class="row"><b>${escapeHtml(site.content.businessName)}</b><span class="pill ${site.status === 'live' ? '' : 'wait'}">${escapeHtml(site.status)}</span></div><span class="muted">${escapeHtml(site.host || 'Not published yet')}</span></a>`;
}
function paintStudio() {
  const site = state && state.site;
  const templates = ['local', 'cafe', 'coach', 'clinic', 'property', 'studio'];
  $('template').innerHTML = templates.map((id) => `<option value="${id}">${id}</option>`).join('');
  if (!site) { $('msgs').innerHTML = '<div class="bubble assistant">Describe the business to start.</div>'; return; }
  $('site-name').textContent = site.content.businessName || 'Website';
  $('site-pill').textContent = site.status === 'live' ? 'Live' : 'Draft';
  $('site-pill').className = 'pill' + (site.status === 'live' ? '' : ' wait');
  $('template').value = site.content.template || 'local';
  $('msgs').innerHTML = (site.messages || []).map((m) => `<div class="bubble ${m.role}">${escapeHtml(m.text)}</div>`).join('');
  $('versions').innerHTML = '<option value="">Version history</option>' + (site.versions || []).slice().reverse().map((v) => `<option value="${v.id}">${escapeHtml(v.note || 'Saved')}</option>`).join('');
  const live = $('open-live');
  if (site.status === 'live' && site.slug) { live.hidden = false; live.href = '/s/' + site.slug; }
  loadPreview();
}
async function loadPreview() {
  const r = await fetch('/api/launch/preview', { headers: { authorization: 'Bearer ' + token() } });
  if (r.ok) $('frame').srcdoc = await r.text();
}
function paintDash() {
  const site = state && state.site;
  $('site-status').textContent = site ? site.content.businessName + ' · ' + site.status : 'No website yet.';
  $('site-link').innerHTML = site && site.status === 'live' && site.host ? `<a href="/s/${site.slug}" target="_blank" rel="noopener">${escapeHtml(site.host)}</a>` : '<span class="muted">Publish from the builder to get a link.</span>';
  const leads = (state && state.leads) || [];
  $('leads').innerHTML = leads.length ? leads.map((l) => `<div><b>${escapeHtml(l.name)}</b> <span class="muted">${escapeHtml(l.email || l.phone || '')}</span><br>${escapeHtml(l.message || '')}</div>`).join('') : '<p class="muted">No leads yet. Publish the site and try the contact form.</p>';
  const used = state ? state.usage.calls : 0, cap = state ? state.usage.cap : 1;
  $('usage-line').textContent = used + ' of ' + cap + ' AI drafts this month';
  $('usage-bar').style.width = Math.min(100, Math.round((used / Math.max(1, cap)) * 100)) + '%';
  $('domain-note').textContent = site && site.domain ? site.domain.name + ' · ' + site.domain.status : 'No custom domain yet.';
}
function paintTeam() {
  const email = sessionStorage.getItem('launch_email') || '';
  const bot = '/app?bot=1#as_auth=' + encodeURIComponent(token()) + (email ? '&em=' + encodeURIComponent(email) : '') + '&bot=1';
  $('bot-link').href = bot;
  $('classic-link').href = '/clinic#as_auth=' + encodeURIComponent(token());
  $('integ-link').href = bot;
  const locked = state && state.team && state.team.some((t) => t.locked);
  $('team-copy').textContent = locked
    ? 'These workspaces stay locked until the AI Team plan is on.'
    : 'Every industry workspace is open. Classic screens keep their original layout. Bot Mode is the full workplace.';
  $('team').innerHTML = (state && state.team || []).map((t) => `<article class="card"><div class="muted">${t.locked ? 'Locked' : 'Open'}</div><h2>${escapeHtml(t.title)}</h2><p class="muted">${escapeHtml(t.blurb || '')}</p>${t.locked ? '' : `<a href="${t.path}#as_auth=${encodeURIComponent(token())}">Open classic ${escapeHtml(t.title)}</a>`}</article>`).join('');
}
async function paintSettings() {
  const me = await api('/api/auth/me').catch(() => null);
  const profile = (await api('/api/profile').catch(() => ({ profile: {} }))).profile || {};
  const user = me && me.user || {};
  $('who').textContent = (user.name || state.owner || '') + (user.email ? ' · ' + user.email : '');
  if (user.email) sessionStorage.setItem('launch_email', user.email);
  $('prof-name').value = profile.name || (state.site && state.site.content.businessName) || '';
  $('prof-about').value = profile.about || '';
  $('prof-loc').value = profile.location || (state.site && state.site.content.city) || '';
  $('ws-line').textContent = state.site ? state.site.content.businessName + ' · ' + state.site.status : 'No website yet.';
  const used = state.usage.calls, cap = state.usage.cap;
  $('plan-line').textContent = (state.unlocked ? 'AI Team is on for this account.' : 'Plan: ' + state.plan) + '  ' + used + ' of ' + cap + ' drafts this month.';
  $('plan-note').textContent = state.unlocked ? 'The lock can return later with AI_TEAM_UNLOCKED set to false. Nothing on this screen shows a price.' : 'Upgrade is still available when the lock is on.';
  $('plan-bar').style.width = Math.min(100, Math.round((used / Math.max(1, cap)) * 100)) + '%';
  if (state.site && state.site.domain) $('domain-set-note').textContent = state.site.domain.name + ' · ' + state.site.domain.status;
  paintTeam();
}

function boot() {
  const signin = qs('mode') === 'signin';
  if (!token()) { showApp(false); showAuth(signin); if (!signin && qs('prompt')) $('idea').value = qs('prompt'); return; }
  if (path() === '/start' && !qs('prompt')) { location.replace('/projects'); return; }
  showApp(true);
  load().then(async () => {
    const prompt = qs('prompt');
    if (!prompt || path() === '/projects' || path() === '/dashboard' || path() === '/account' || path() === '/team') return;
    if (state && state.site) {
      const out = await api('/api/launch/edit', { text: prompt });
      state.site = out.site;
    } else {
      const gen = await api('/api/launch/generate', { prompt, template: qs('template') });
      state.site = gen.site;
    }
    paintStudio();
    history.replaceState(null, '', '/studio');
  }).catch(() => { localStorage.removeItem(TOKEN); showApp(false); showAuth(false); });
}
function showAuth(signin) {
  $('auth-title').textContent = signin ? 'Sign in' : 'Create your account';
  $('auth-copy').textContent = signin ? 'Welcome back.' : 'Then we draft the website from what you wrote.';
  $('nm').parentElement.hidden = !!signin;
  $('idea').parentElement.hidden = !!signin;
  $('swap').textContent = signin ? 'Create an account' : 'I already have an account';
}
$('swap').onclick = () => showAuth($('auth-title').textContent.startsWith('Create'));
$('auth-form').onsubmit = async (e) => {
  e.preventDefault();
  $('err').textContent = '';
  const signin = $('auth-title').textContent === 'Sign in';
  try {
    const body = signin ? { email: $('em').value.trim(), password: $('pw').value } : { email: $('em').value.trim(), password: $('pw').value, name: $('nm').value.trim() };
    const out = await api(signin ? '/api/auth/login' : '/api/auth/signup', body);
    localStorage.setItem(TOKEN, out.token);
    sessionStorage.setItem('launch_email', $('em').value.trim());
    const prompt = signin ? '' : ($('idea').value.trim() || qs('prompt'));
    if (prompt) await api('/api/launch/generate', { prompt, template: qs('template') });
    location.href = prompt ? '/studio' : '/projects';
  } catch (err) { $('err').textContent = err.message; }
};
$('mic').onclick = () => { if (!speakInto($('idea'))) $('err').textContent = 'Type it instead. This browser has no speech.'; };
$('out').onclick = () => { localStorage.removeItem(TOKEN); location.href = '/'; };
$('open-crm').onclick = (e) => { e.preventDefault(); localStorage.setItem('aidentify_crm_token', token()); location.href = '/crm'; };
$('send').onclick = () => sendEdit();
$('mic2').onclick = () => speakInto($('edit'));
$('template').onchange = () => sendEdit('use the ' + $('template').value + ' template');
$('versions').onchange = restore;
$('publish').onclick = publish;
$('home-prompt').onsubmit = (e) => { e.preventDefault(); const text = $('home-idea').value.trim(); location.href = '/studio?prompt=' + encodeURIComponent(text); };
document.querySelectorAll('[data-device]').forEach((b) => b.onclick = () => {
  $('frame-wrap').className = 'frame-wrap' + (b.dataset.device === 'desktop' ? '' : ' ' + b.dataset.device);
  document.querySelectorAll('[data-device]').forEach((x) => x.classList.toggle('on', x === b));
});
document.querySelectorAll('[data-set]').forEach((b) => b.onclick = () => {
  document.querySelectorAll('[data-set]').forEach((x) => x.classList.toggle('on', x === b));
  document.querySelectorAll('.set').forEach((p) => { p.hidden = p.id !== 'set-' + b.dataset.set; });
});
$('save-profile').onclick = async () => {
  try {
    await api('/api/profile', { name: $('prof-name').value, about: $('prof-about').value, location: $('prof-loc').value });
    $('prof-note').textContent = 'Saved.';
  } catch (e) { $('prof-note').textContent = e.message; }
};
$('show-dns').onclick = showDns;
$('connect').onclick = connectDomain;
$('verify').onclick = verifyDomain;

async function sendEdit(preset) {
  const text = typeof preset === 'string' ? preset : $('edit').value.trim();
  if (!text) return;
  $('note').textContent = 'Updating…';
  try {
    const out = await api('/api/launch/edit', { text });
    $('edit').value = '';
    $('note').textContent = out.note || '';
    state.site = out.site;
    paintStudio();
  } catch (e) { $('note').textContent = e.message; }
}
async function publish() {
  $('note').textContent = 'Sending for approval…';
  try {
    const out = await api('/api/launch/publish', {});
    $('note').textContent = out.message + ' Press Approve to put it on your link.';
    $('publish').textContent = 'Approve';
    $('publish').onclick = async () => {
      try {
        const decided = await api('/api/agents/approval', { id: out.approvalId, decision: 'approve' });
        $('note').textContent = (decided.approval && decided.approval.result) || 'Published.';
        $('publish').textContent = 'Publish';
        $('publish').onclick = publish;
        await load();
      } catch (e) { $('note').textContent = e.message; }
    };
  } catch (e) { $('note').textContent = e.message; }
}
async function restore() {
  const id = $('versions').value; if (!id) return;
  const out = await api('/api/launch/restore', { id });
  state.site = out.site;
  paintStudio();
}
async function showDns() {
  try {
    const out = await api('/api/launch/domain/preview', { domain: $('domain').value });
    $('records').hidden = false;
    $('records').textContent = out.records.map((r) => r.type + '  ' + r.host + '  ->  ' + r.value + '   ' + r.purpose).join('\n');
  } catch (e) { $('domain-set-note').textContent = e.message; }
}
async function connectDomain() {
  try {
    const out = await api('/api/launch/domain', { domain: $('domain').value });
    $('records').hidden = false;
    $('records').textContent = out.records.map((r) => r.type + '  ' + r.host + '  ->  ' + r.value).join('\n');
    $('domain-set-note').textContent = out.message;
    $('connect').textContent = 'Approve domain';
    $('connect').onclick = async () => {
      try {
        await api('/api/agents/approval', { id: out.approvalId, decision: 'approve' });
        $('domain-set-note').textContent = 'Approved. Add the DNS records, then check them.';
        $('connect').textContent = 'Connect domain';
        $('connect').onclick = connectDomain;
      } catch (e) { $('domain-set-note').textContent = e.message; }
    };
  } catch (e) { $('domain-set-note').textContent = e.message; }
}
async function verifyDomain() {
  try { const out = await api('/api/launch/domain/verify', {}); $('domain-set-note').textContent = out.verified ? 'DNS matches. The domain now opens your site.' : 'DNS does not match yet.'; }
  catch (e) { $('domain-set-note').textContent = e.message; }
}

boot();
