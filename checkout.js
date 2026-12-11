// Plan & billing: pick a plan or credit pack → UPI QR + link with a unique reference → enter the UTR → pending →
// our team approves it and the plan or credits arrive. No card, no gateway, nothing added before approval.
const $ = (s) => document.querySelector(s);
const root = $('#co');
const token = () => localStorage.getItem('aaas_clinic_token') || '';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const inr = (n) => '₹' + Number(n).toLocaleString('en-IN');
const when = (t) => t ? new Date(t).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '';
const STATUS = { created: 'Not paid yet', pending: 'Checking', approved: 'Approved', rejected: 'Not found' };
async function api(path, body) {
  const r = await fetch(path, { method: body === undefined ? 'GET' : 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token() }, body: body === undefined ? undefined : JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (r.status === 401) { location.href = '/start'; throw new Error('Please sign in.'); }
  if (!r.ok) throw Object.assign(new Error(d.message || 'Something went wrong.'), { code: d.error, status: r.status });
  return d;
}
let info = null;
const q = new URLSearchParams(location.search);

function payHistory() {
  const rows = (info.payments || []).filter((p) => p.status !== 'created').map((p) => `<tr><td>${esc(p.name)}<div class="muted small">${esc(when(p.submittedAt || p.at))} · ref ${esc(p.ref)}</div></td><td>${inr(p.inr)}</td><td><span class="co-pill ${esc(p.status)}">${esc(STATUS[p.status] || p.status)}</span>${p.reason ? `<div class="muted small">${esc(p.reason)}</div>` : ''}</td></tr>`).join('');
  return rows ? `<h2 class="co-h">Your payments</h2><table class="co-table"><thead><tr><th>What</th><th>Amount</th><th>Status</th></tr></thead><tbody>${rows}</tbody></table>` : '';
}
function pickView() {
  const pl = info.plan;
  const cur = pl.plan === 'free' ? 'You are on the <b>Free trial</b>.' : `You are on <b>${esc(pl.name)}</b> until <b>${esc(new Date(pl.until).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' }))}</b>.`;
  const card = (it) => `<button class="co-card${it.popular ? ' pop' : ''}" data-kind="${it.kind}" data-id="${esc(it.id)}">${it.popular ? '<span class="co-pill approved">Most popular</span>' : ''}<b>${esc(it.kind === 'plan' ? it.name : it.name)}</b><b class="amt">${inr(it.inr)}${it.kind === 'plan' ? '<small class="muted"> / month</small>' : ''}</b><span class="muted">${it.kind === 'plan' ? `${it.credits.toLocaleString('en-IN')} AI credits${it.workspaces > 1 ? ' · ' + it.workspaces + ' workspaces' : ''}` : 'Lasts 12 months'}</span>${it.includes ? `<ul>${it.includes.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}</button>`;
  root.innerHTML = `<p class="lg-kicker">Plan &amp; billing</p><h1>Upgrade or add credits</h1><p class="sub">${cur} Pay by UPI from any app (Google Pay, PhonePe, Paytm, BHIM). We confirm the payment and add it to your account, usually within a few hours.</p>
    ${info.upi.ready ? '' : '<div class="co-msg wait"><b>UPI payments are coming soon.</b> Your free credits keep working. Want a plan now? Email <a href="mailto:contact.aidentify@gmail.com">contact.aidentify@gmail.com</a>.</div>'}
    <h2 class="co-h">Monthly plans</h2><div class="co-grid">${info.catalog.plans.map(card).join('')}</div>
    <h2 class="co-h">Credit packs</h2><div class="co-grid">${info.catalog.packs.map(card).join('')}</div>
    <p class="muted small" style="margin-top:12px">Prices are before 18% GST; GST is shown as a separate line before you pay. Plan credits reset each billing date; top-up credits last 12 months and are used after plan credits. Plans are prepaid for 30 days and do not renew by themselves. <a href="/terms#payments">Payment and refund terms</a>.</p>
    ${payHistory()}`;
  root.querySelectorAll('[data-kind]').forEach((b) => b.onclick = () => { if (!info.upi.ready) return; const u = new URL(location.href); u.search = '?' + b.dataset.kind + '=' + b.dataset.id; history_push(u); start(b.dataset.kind, b.dataset.id); });
}
const history_push = (u) => window.history.pushState(null, '', u);
async function start(kind, id) {
  root.innerHTML = '<p>Preparing your UPI payment…</p>';
  try { const d = await api('/api/pay/checkout', { kind, id }); payView(d.payment, d.upi); }
  catch (e) { root.innerHTML = `<div class="co-msg err">${esc(e.message)}</div><a class="co-btn" href="/checkout">Back</a>`; }
}
function payView(p, upi) {
  const done = p.status === 'pending' || p.status === 'approved';
  root.innerHTML = `<p class="lg-kicker">Pay by UPI</p><h1>${esc(p.name)}</h1><p class="sub">${p.credits ? `${p.credits.toLocaleString('en-IN')} AI credits` : ''} · <b>${inr(p.inr)}</b></p>
  <div class="co-pay">
    <div><div class="co-qr">${upi.qr ? `<img src="${upi.qr}" alt="UPI QR code to pay ${inr(p.inr)} to ${esc(upi.name)}" width="300" height="300">` : '<p>QR not available. Use the UPI ID.</p>'}</div>
      <p class="muted small" style="text-align:center;margin:8px 0 0">Scan with any UPI app. The amount and reference are filled in.</p>
      <p style="text-align:center;margin:10px 0 0"><a class="co-btn pri co-phone" href="${esc(upi.link)}">Open UPI app</a></p></div>
    <div>
      <dl class="co-kv"><dt>Pay to</dt><dd>${esc(upi.name)}</dd><dt>UPI ID</dt><dd>${esc(upi.vpa)} <button class="co-btn" style="min-height:30px;padding:2px 10px;font-size:13px" data-copy="${esc(upi.vpa)}">Copy</button></dd><dt>Amount</dt><dd>${inr(p.inr)}</dd><dt>Reference</dt><dd>${esc(p.ref)} <button class="co-btn" style="min-height:30px;padding:2px 10px;font-size:13px" data-copy="${esc(p.ref)}">Copy</button></dd></dl>
      <ol class="co-steps"><li>Pay <b>${inr(p.inr)}</b> to the UPI ID above${upi.qr ? ' or scan the QR' : ''}. Keep <b>${esc(p.ref)}</b> in the note.</li><li>Open the payment in your UPI app and copy the <b>UPI transaction ID / UTR</b> (usually 12 digits).</li><li>Paste it below and press <b>I have paid</b>. We check it and add your ${p.kind === 'plan' ? 'plan and credits' : 'credits'}.</li></ol>
      ${p.status === 'approved' ? '<div class="co-msg ok"><b>Approved.</b> Your account is updated. Thank you!</div>' : p.status === 'pending' ? `<div class="co-msg wait"><b>Thanks! We are checking your payment</b> (UTR ${esc(p.utr)}). Most payments are confirmed within a few hours. You can close this page; we add it to your account as soon as it is confirmed.</div>` : p.status === 'rejected' ? `<div class="co-msg err"><b>We could not find that payment.</b> ${esc(p.reason)} Check the transaction ID and send it again, or email us.</div>` : ''}
      ${done ? '' : `<form id="utrF" novalidate><label for="utr" style="font-weight:600;font-size:14px">UPI transaction ID (UTR)</label><input id="utr" class="co-in" inputmode="numeric" autocomplete="off" maxlength="30" placeholder="e.g. 412345678901" required><div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap"><button class="co-btn pri" type="submit">I have paid</button><a class="co-btn" href="/checkout">Choose something else</a></div><div id="utrMsg"></div></form>`}
      <p class="muted small">Nothing is added until our team confirms the payment in our bank account. Paid by mistake or twice? Email <a href="mailto:contact.aidentify@gmail.com?subject=Payment%20${esc(p.ref)}">contact.aidentify@gmail.com</a> with the reference.</p>
    </div></div>
  ${done ? '<p style="margin-top:16px"><a class="co-btn" href="/start">Back to dashboard</a> <a class="co-btn" href="/checkout">Plan &amp; billing</a></p>' : ''}`;
  root.querySelectorAll('[data-copy]').forEach((b) => b.onclick = () => { navigator.clipboard?.writeText(b.dataset.copy); b.textContent = 'Copied'; setTimeout(() => { b.textContent = 'Copy'; }, 1500); });
  const f = $('#utrF');
  if (f) f.onsubmit = async (e) => {
    e.preventDefault(); const btn = f.querySelector('button[type=submit]'); btn.disabled = true; btn.textContent = 'Sending…';
    try { const d = await api(`/api/pay/${p.id}/utr`, { utr: $('#utr').value }); payView(d.payment, upi); }
    catch (er) { $('#utrMsg').innerHTML = `<div class="co-msg err">${esc(er.message)}</div>`; btn.disabled = false; btn.textContent = 'I have paid'; }
  };
}
async function boot() {
  if (!token()) { root.innerHTML = '<h1>Plan &amp; billing</h1><p class="sub">Sign in to upgrade or add credits.</p><a class="co-btn pri" href="/start">Sign in</a>'; return; }
  try { info = await api('/api/pay'); } catch (e) { root.innerHTML = `<div class="co-msg err">${esc(e.message)}</div>`; return; }
  const kind = q.get('plan') ? 'plan' : q.get('pack') ? 'pack' : '', id = q.get('plan') || q.get('pack');
  const open = (info.payments || []).find((p) => p.id === q.get('id'));
  if (open) { const d = await api('/api/pay/' + open.id); return payView(d.payment, d.upi); }
  if (kind && info.upi.ready) return start(kind, id);
  pickView();
}
window.addEventListener('popstate', () => location.reload());
boot();
