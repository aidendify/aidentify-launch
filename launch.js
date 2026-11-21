const TOKEN = 'aidentify_launch_token';
const page = document.body.dataset.page;
const $ = (id) => document.getElementById(id);
const token = () => localStorage.getItem(TOKEN) || '';
async function api(path, body, method) {
  const r = await fetch(path, { method: method || (body === undefined ? 'GET' : 'POST'), headers: { 'content-type': 'application/json', ...(token() ? { authorization: 'Bearer ' + token() } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  let data = null; try { data = JSON.parse(text); } catch { data = text; }
  if (!r.ok) throw new Error((data && data.message) || 'Something went wrong.');
  return data;
}
function qs(name) { return new URLSearchParams(location.search).get(name) || ''; }
function speakInto(el) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) return false;
  const rec = new SR(); rec.lang = 'en-IN';
  rec.onresult = (e) => { el.value = e.results[0][0].transcript; };
  try { rec.start(); } catch { /* ignore */ }
  return true;
}

if (page === 'studio') bootStudio();
if (page === 'dash') bootDash();

function bootStudio() {
  const mode = qs('mode');
  if (!token()) showAuth(mode === 'signin');
  else showBuilder(true);
  $('swap').onclick = () => showAuth($('auth-title').textContent.startsWith('Create'));
  $('enter').onclick = enter;
  $('mic').onclick = () => { if (!speakInto($('idea'))) $('err').textContent = 'Type it instead. This browser has no speech.'; };
  $('send').onclick = sendEdit;
  $('mic2').onclick = () => speakInto($('edit'));
  $('publish').onclick = publish;
  $('versions').onchange = restore;
  $('template').onchange = () => sendEdit('use the ' + $('template').value + ' template');
}
function showAuth(signin) {
  $('auth').hidden = false; $('app').hidden = true; $('publish').hidden = true;
  $('auth-title').textContent = signin ? 'Sign in' : 'Create your account';
  $('auth-copy').textContent = signin ? 'Welcome back.' : 'Then we draft the website from what you wrote.';
  $('nm').parentElement.hidden = !!signin;
  $('idea').parentElement.hidden = !!signin;
  $('swap').textContent = signin ? 'Create an account' : 'I already have an account';
  if (!signin && qs('prompt')) $('idea').value = qs('prompt');
}
async function enter() {
  $('err').textContent = '';
  const signin = $('auth-title').textContent === 'Sign in';
  try {
    const path = signin ? '/api/auth/login' : '/api/auth/signup';
    const body = signin ? { email: $('em').value.trim(), password: $('pw').value } : { email: $('em').value.trim(), password: $('pw').value, name: $('nm').value.trim() };
    const out = await api(path, body);
    localStorage.setItem(TOKEN, out.token);
    if (!signin) {
      const prompt = $('idea').value.trim() || qs('prompt');
      if (prompt) await api('/api/launch/generate', { prompt, template: qs('template') });
    }
    location.href = '/studio';
  } catch (e) { $('err').textContent = e.message; }
}
async function showBuilder(generateIfNeeded) {
  $('auth').hidden = true; $('app').hidden = false; $('publish').hidden = false;
  let data;
  try { data = await api('/api/launch'); } catch { localStorage.removeItem(TOKEN); return showAuth(false); }
  const templates = ['local', 'cafe', 'coach', 'clinic', 'property', 'studio'];
  $('template').innerHTML = templates.map((id) => `<option value="${id}">${id}</option>`).join('');
  if (!data.site && generateIfNeeded && qs('prompt')) {
    data = { site: (await api('/api/launch/generate', { prompt: qs('prompt'), template: qs('template') })).site };
  }
  paint(data.site);
}
function paint(site) {
  if (!site) { $('note').textContent = 'Describe the business to start.'; return; }
  $('template').value = site.content.template || 'local';
  $('msgs').innerHTML = (site.messages || []).map((m) => `<div class="bubble ${m.role}">${escapeHtml(m.text)}</div>`).join('');
  $('versions').innerHTML = '<option value="">Version history</option>' + (site.versions || []).slice().reverse().map((v) => `<option value="${v.id}">${escapeHtml(v.note || 'Saved')}</option>`).join('');
  loadPreview();
}
async function loadPreview() {
  const r = await fetch('/api/launch/preview', { headers: { authorization: 'Bearer ' + token() } });
  $('frame').srcdoc = await r.text();
}
async function sendEdit(preset) {
  const text = typeof preset === 'string' ? preset : $('edit').value.trim();
  if (!text) return;
  $('note').textContent = 'Updating…';
  try {
    const out = await api('/api/launch/edit', { text });
    $('edit').value = '';
    $('note').textContent = out.note || '';
    paint(out.site);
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
      } catch (e) { $('note').textContent = e.message; }
    };
  } catch (e) { $('note').textContent = e.message; }
}
async function restore() {
  const id = $('versions').value; if (!id) return;
  const out = await api('/api/launch/restore', { id });
  paint(out.site);
}
function bootDash() {
  if (!token()) { location.href = '/start?mode=signin'; return; }
  $('out').onclick = () => { localStorage.removeItem(TOKEN); location.href = '/'; };
  $('open-crm').onclick = (e) => { e.preventDefault(); localStorage.setItem('aidentify_crm_token', token()); location.href = '/crm'; };
  $('crm-link').onclick = $('open-crm').onclick;
  $('show-dns').onclick = showDns;
  $('connect').onclick = connectDomain;
  $('verify').onclick = verifyDomain;
  $('upgrade').onclick = upgrade;
  refresh();
}
async function refresh() {
  const data = await api('/api/launch');
  const site = data.site;
  $('site-status').textContent = site ? `${site.content.businessName} · ${site.status}` : 'No website yet.';
  $('site-link').innerHTML = site && site.status === 'live' && site.host ? `<a href="/s/${site.slug}" target="_blank" rel="noopener">${escapeHtml(site.host)}</a>` : '';
  $('leads').innerHTML = (data.leads || []).length ? data.leads.map((l) => `<div><b>${escapeHtml(l.name)}</b> <span class="muted">${escapeHtml(l.email || l.phone || '')}</span><br>${escapeHtml(l.message || '')}</div>`).join('') : '<p class="muted">No leads yet. Publish the site and try the contact form.</p>';
  const locked = (data.team || []).some((t) => t.locked);
  $('team-copy').textContent = locked ? 'These agents run follow-ups, posts, and invoices after you approve each one. They stay locked on the Website plan.' : 'The AI Team is on for this account. Open an industry to use those agents. You still approve anything that goes out.';
  $('upgrade').hidden = !locked;
  $('team').innerHTML = (data.team || []).map((t) => `<article><div class="lock">${t.locked ? 'Locked' : 'Included'}</div><b>${escapeHtml(t.title)}</b><p class="muted">${escapeHtml(t.blurb || '')}</p>${t.locked ? '' : `<a href="${t.path}">Open</a>`}</article>`).join('');
  if (site && site.domain) $('domain-note').textContent = site.domain.name + ' · ' + site.domain.status;
}
async function showDns() {
  try {
    const out = await api('/api/launch/domain/preview', { domain: $('domain').value });
    $('records').hidden = false;
    $('records').textContent = out.records.map((r) => `${r.type}  ${r.host}  ->  ${r.value}   ${r.purpose}`).join('\n');
  } catch (e) { $('domain-note').textContent = e.message; }
}
async function connectDomain() {
  try {
    const out = await api('/api/launch/domain', { domain: $('domain').value });
    $('records').hidden = false;
    $('records').textContent = out.records.map((r) => `${r.type}  ${r.host}  ->  ${r.value}`).join('\n');
    $('domain-note').textContent = out.message;
    $('connect').textContent = 'Approve domain';
    $('connect').onclick = async () => {
      try {
        await api('/api/agents/approval', { id: out.approvalId, decision: 'approve' });
        $('domain-note').textContent = 'Approved. Add the DNS records, then check them.';
        $('connect').textContent = 'Connect domain';
        $('connect').onclick = connectDomain;
      } catch (e) { $('domain-note').textContent = e.message; }
    };
  } catch (e) { $('domain-note').textContent = e.message; }
}
async function verifyDomain() {
  try { const out = await api('/api/launch/domain/verify', {}); $('domain-note').textContent = out.verified ? 'DNS matches. The domain now opens your site.' : 'DNS does not match yet.'; await refresh(); }
  catch (e) { $('domain-note').textContent = e.message; }
}
async function upgrade() {
  try {
    const out = await api('/api/launch/upgrade', {});
    $('pay-note').textContent = out.payment.note + (out.payment.orderId ? ' Order ' + out.payment.orderId + '.' : '');
    await refresh();
  } catch (e) { $('pay-note').textContent = e.message; }
}
function escapeHtml(s) { return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
