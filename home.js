/* Home page ("/"): idea box -> saved locally -> sign up -> the app hands the idea to Chief. Theme toggle. */
const $ = (s, r = document) => r.querySelector(s);
const KEY = 'aidentify_pending_prompt'; // read by clinic.html after sign-in (takePendingPrompt)
const SUN = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';
const MOON = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5Z"/></svg>';
const html = document.documentElement;
const mq = window.matchMedia ? matchMedia('(prefers-color-scheme: dark)') : { matches: false };
const isDark = () => html.dataset.theme ? html.dataset.theme === 'dark' : mq.matches;
function paintTheme() {
  const b = $('#themeBtn'); if (!b) return;
  b.innerHTML = isDark() ? SUN : MOON;
  b.setAttribute('aria-label', isDark() ? 'Switch to light theme' : 'Switch to dark theme');
}
paintTheme();
$('#themeBtn')?.addEventListener('click', () => {
  const next = isDark() ? 'light' : 'dark';
  html.dataset.theme = next;
  try { localStorage.setItem('as_theme', next); } catch (e) { /* private mode */ }
  paintTheme();
});
if (mq.addEventListener) mq.addEventListener('change', paintTheme);

const topBar = $(".top");
const onScroll = () => topBar && topBar.classList.toggle('scrolled', scrollY > 8);
addEventListener('scroll', onScroll, { passive: true }); onScroll();

const form = $('#idea'), ta = $('#ideaText'), status = $('#ideaStatus');
const grow = () => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 260) + 'px'; };
ta.addEventListener('input', grow);
try { const saved = JSON.parse(localStorage.getItem(KEY) || 'null'); if (saved && saved.text) { ta.value = saved.text; grow(); } } catch (e) { /* ignore */ }

// rotating placeholder examples (stops once the visitor types)
const EX = [
  'Describe your business and what you want help with',
  'A skin clinic in Hyderabad. I want quick replies to WhatsApp enquiries, more bookings and follow-ups with no-shows…',
  'A salon in Bengaluru. I want weekend appointments filled, reminders for regulars and festive posts on Instagram…',
  'A business coach. I want discovery calls booked, leads followed up and weekly LinkedIn posts…',
  'A broker in Pune with 2 and 3 BHK flats. I want every enquiry in a CRM, fast replies and site visits booked…',
];
let ei = 0;
const rot = setInterval(() => { if (ta.value || document.activeElement === ta) return; ei = (ei + 1) % EX.length; ta.placeholder = EX[ei]; }, 3500);

function fill(text) {
  ta.value = text; grow();
  document.querySelectorAll('.chip').forEach((c) => c.setAttribute('aria-pressed', String(c.dataset.idea === text)));
  ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length);
}
document.querySelectorAll('[data-idea]').forEach((b) => b.addEventListener('click', () => {
  fill(b.dataset.idea);
  if (b.classList.contains('tpl')) form.scrollIntoView({ behavior: 'smooth', block: 'center' });
}));
document.querySelectorAll('[data-focus-idea]').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); form.scrollIntoView({ behavior: 'smooth', block: 'center' }); setTimeout(() => ta.focus(), 350); }));

ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit ? form.requestSubmit() : form.submit(); } });
form.addEventListener('submit', (e) => {
  e.preventDefault();
  const text = ta.value.trim();
  if (text.length < 8) {
    status.textContent = 'Tell us a little about your business first.';
    form.classList.remove('shake'); void form.offsetWidth; form.classList.add('shake');
    ta.focus(); return;
  }
  clearInterval(rot);
  // launch_prompt (this tab) is what the dashboard's Website builder reads; the localStorage copy survives a new tab (email link, Google).
  try { sessionStorage.setItem('launch_prompt', text.slice(0, 2000)); } catch (e) { /* private mode */ }
  try { localStorage.setItem(KEY, JSON.stringify({ text: text.slice(0, 2000), at: Date.now(), from: 'home' })); } catch (e) { /* private mode: the ?prompt= below still carries it */ }
  status.textContent = 'Saved. Taking you to sign up…';
  const signedIn = (() => { try { return !!localStorage.getItem('aaas_clinic_token'); } catch (e) { return false; } })();
  setTimeout(() => { location.href = signedIn ? '/start' : '/start#signup'; }, 250);
});

// voice input (Chrome / Android): "Speak" fills the idea box
const mic = $('#mic'), SR = window.SpeechRecognition || window.webkitSpeechRecognition;
if (mic && SR) {
  mic.hidden = false;
  mic.addEventListener('click', () => {
    const rec = new SR(); rec.lang = 'en-IN'; rec.interimResults = false;
    rec.onresult = (e) => { ta.value = (ta.value ? ta.value + ' ' : '') + e.results[0][0].transcript; grow(); };
    rec.onend = () => mic.classList.remove('on');
    try { rec.start(); mic.classList.add('on'); status.textContent = 'Listening…'; setTimeout(() => { if (status.textContent === 'Listening…') status.textContent = ''; }, 6000); } catch (x) { /* already listening */ }
  });
}

// /features, /faq, /how-it-works … serve this page; scroll to the matching section
{ const sec = { '/why-aidentify': 'problem', '/benefits': 'features', '/features': 'features', '/how-it-works': 'how', '/who-its-for': 'templates', '/faq': 'faq' }[location.pathname.replace(/\/+$/, '')];
  const el = sec && document.getElementById(sec); if (el && !location.hash) requestAnimationFrame(() => el.scrollIntoView()); }

// "Do the math" calculator: tools you pay for today vs the AIdentify plan that covers them (prices come from lib/pricing.js at build time).
{ const calc = $('#calc');
  if (calc) {
    const num = (v, d) => { const n = Number(v); return Number.isFinite(n) && n >= 0 ? n : d; };
    const gst = num(calc.dataset.gst, 18) / 100;
    const PLANS = { standard: { name: 'Standard', inr: num(calc.dataset.standard, 0) }, premium: { name: 'Premium', inr: num(calc.dataset.premium, 0) }, agency: { name: 'Agency', inr: num(calc.dataset.agency, 0) } };
    const RANK = { standard: 1, premium: 2, agency: 3 };
    const HINT = { standard: 'Standard covers websites, chat widget, CRM, WhatsApp + email follow-ups and UPI invoices.', premium: 'Premium adds social posts and replies and 3x the AI credits.', agency: 'Agency runs 5 client workspaces under your own brand, with credits pooled.' };
    const rupees = (n) => '\u20B9' + Math.round(n).toLocaleString('en-IN');
    const rows = [...calc.querySelectorAll('[data-tool]')];
    const segs = [...calc.querySelectorAll('[data-plan]')];
    let plan = 'standard', manual = false;
    const needed = () => rows.filter((r) => r.classList.contains('on')).reduce((m, r) => (RANK[r.dataset.need] > RANK[m] ? r.dataset.need : m), 'standard');
    function paint() {
      const need = needed();
      if (!manual || RANK[plan] < RANK[need]) plan = need;
      segs.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.plan === plan)));
      const on = rows.filter((r) => r.classList.contains('on'));
      const them = on.reduce((t, r) => t + num(r.querySelector('input').value, 0), 0);
      const us = Math.round(PLANS[plan].inr * (1 + gst));
      const mo = Math.max(0, them - us);
      $('#toolCount').textContent = on.length + (on.length === 1 ? ' tool' : ' tools') + ', per month';
      $('#themMo').textContent = rupees(them);
      $('#planName').textContent = PLANS[plan].name;
      $('#usMo').textContent = rupees(us);
      $('#saveYr').textContent = rupees(mo * 12);
      $('#saveMo').textContent = mo > 0 ? 'That is ' + rupees(mo) + ' a month, every month.' : on.length ? 'At these numbers your tools cost less. Edit them to match your real bills.' : 'Switch on the tools you pay for to see your savings.';
      $('#planHint').textContent = HINT[plan];
    }
    rows.forEach((r) => {
      const sw = r.querySelector('.sw'), inp = r.querySelector('input');
      const set = (v) => { r.classList.toggle('on', v); sw.setAttribute('aria-checked', String(v)); manual = false; paint(); };
      r.addEventListener('click', (e) => { if (e.target.closest('.amt-in')) return; set(!r.classList.contains('on')); });
      inp.addEventListener('input', () => { if (!r.classList.contains('on')) { r.classList.add('on'); sw.setAttribute('aria-checked', 'true'); } paint(); });
    });
    segs.forEach((b) => b.addEventListener('click', () => {
      if (RANK[b.dataset.plan] < RANK[needed()]) { $('#planHint').textContent = 'Social posts and replies come with Premium, so we kept Premium.'; return; }
      plan = b.dataset.plan; manual = true; paint();
    }));
    paint();
  }
}

// capability filter tabs
{ const tabs = [...document.querySelectorAll('.tab[data-cat]')], caps = [...document.querySelectorAll('.cap[data-cat]')];
  tabs.forEach((t) => t.addEventListener('click', () => {
    tabs.forEach((x) => x.setAttribute('aria-selected', String(x === t)));
    caps.forEach((c) => { c.hidden = t.dataset.cat !== 'all' && c.dataset.cat !== t.dataset.cat; });
  }));
}
