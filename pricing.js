/* Pricing page (/pricing).
   - Prices and credits come from lib/pricing.js (the one price source): the double-brace price tokens are filled in when this file
     is served (server.js) or built (scripts/vercel-build.mjs). Copy and features live here.
   - Prices are in rupees per month, before 18% GST (the page shows the GST-inclusive total under each price).
   - mode: 'tiers'  -> Free / Standard / Premium / Agency cards (current recommendation, Nov 2026).
     mode: 'single' -> one full-access plan + credit recharge packs (the option Phani is also considering).
     Both use the same `topups` list, so switching is one word.
   - Every button goes to sign-up. Paid plans are paid by UPI inside the app (Settings › Plan & billing) and start once the payment is confirmed. */
const PRICING = {
  mode: 'tiers',
  gst: 0.18,
  note: '',
  tiers: [
    { id: 'free', name: 'Free', price: 0, credits: Number('{{FREE_CREDITS}}'), oneTime: true, blurb: 'Try it on your own business.', cta: 'Start free',
      features: ['1 website on a free link', 'AI chat widget', 'Lead CRM', 'Chief, your AI manager', 'Approve every follow-up'] },
    { id: 'free_byok', name: 'Free (BYOK)', price: 0, credits: 0, byok: true, blurb: 'Try AIdentify free with your own OpenRouter key.', cta: 'Start with OpenRouter key',
      features: ['Use your own OpenRouter API key', '1 website on a free link', 'AI chat widget (starter)', 'Lead CRM (up to 50 leads)', 'Chief, your AI manager', 'Upgrade to a paid plan any time'] },
    { id: 'standard', name: 'Standard', price: Number('{{STANDARD_AMOUNT}}'), credits: Number('{{STANDARD_CREDITS}}'), blurb: 'For one business that wants steady leads.', cta: 'Choose Standard', popular: true,
      features: ['Everything in Free', 'Connect your own domain', 'WhatsApp + email follow-ups', 'Invoices with UPI QR', 'Pay by UPI, no card needed'] },
    { id: 'premium', name: 'Premium', price: Number('{{PREMIUM_AMOUNT}}'), credits: Number('{{PREMIUM_CREDITS}}'), blurb: '5x the credits for growing teams.', cta: 'Choose Premium',
      features: ['Everything in Standard', '5x the AI credits', 'Best AI model for page builds', 'Social posts and replies', 'Priority WhatsApp support'] },
    { id: 'agency', name: 'Agency', price: Number('{{AGENCY_AMOUNT}}'), credits: Number('{{AGENCY_CREDITS}}'), workspaces: Number('{{AGENCY_WORKSPACES}}'), blurb: 'Run it for your clients.', cta: 'Choose Agency',
      features: ['{{AGENCY_WORKSPACES}} client workspaces', Number('{{AGENCY_CREDITS}}').toLocaleString('en-IN') + ' credits shared', 'Your brand on client pages', 'Client usage reports', 'Add workspaces as you grow'] },
  ],
  single: { id: 'full', name: 'Full access', price: Number('{{SINGLE_AMOUNT}}'), credits: Number('{{SINGLE_CREDITS}}'), signupCredits: Number('{{FREE_CREDITS}}'), blurb: 'Every feature. Recharge credits when you need more.', cta: 'Start with {{FREE_CREDITS}} free credits',
    features: ['Websites, chat widget, CRM', 'WhatsApp + email follow-ups', 'Chief and every agent', 'Invoices with UPI QR', 'Pick any AI model (costlier models use more credits)'] },
  topups: [
    // same packs as the in-app Recharge button (lib/credits.js DEFAULTS.packs; admins can change them in Admin > AI credits)
    { credits: 200, price: 199 },
    { credits: 550, price: 499 },
    { credits: 1200, price: 999 },
  ],
  credit: '₹1 buys 1 credit. Each AI job uses credits based on its real cost, so a quick chat reply uses a fraction of a credit and building a full website uses a few. Everyone starts with {{FREE_CREDITS}} free credits when they sign up. Unused monthly credits do not roll over; recharge credits last 12 months.',
  faq: [
    ['Do I need my own AI key?', 'No for Standard, Premium, Agency, and the Free credit trial: AI costs are included in your credits. If you pick Free (BYOK), you paste your own OpenRouter API key during onboarding and pay OpenRouter directly.'],
    ['Is there a free plan?', 'You can start free: every new account gets {{FREE_CREDITS}} AI credits to try it on your own business, with no card. When they are used up, pick a plan or recharge.'],
    ['What happens when I run out of credits?', 'Your page and chat widget stay online. New AI work pauses until your plan renews or you recharge.'],
    ['Can I change or cancel my plan?', 'Yes, any time. Paid plans are monthly; there is no lock-in.'],
    ['Are prices with GST?', 'Prices shown are before 18% GST. The total with GST is shown under each price.'],
  ],
};
/* ===== end of the pricing block ===== */

const inr = (n) => '₹' + Number(n).toLocaleString('en-IN');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const withGst = (p) => Math.round(p * (1 + PRICING.gst));
const signup = (id) => id === 'free_byok' ? '/start?plan=free_byok#signup' : '/start#signup';
function card(t) {
  const per = t.price ? `<span class="per">/month</span>` : '';
  const tag = t.popular ? '<span class="tag">Most popular</span>' : t.byok ? '<span class="tag tag-byok">Bring your own key</span>' : '';
  const gst = t.price ? `${inr(withGst(t.price))} with 18% GST · No API key needed` : t.byok ? 'No card needed · Uses your OpenRouter key' : 'No card needed';
  const credLine = t.byok
    ? '<b>Your OpenRouter key</b> · 0 platform credits used'
    : `<b>${t.credits.toLocaleString('en-IN')}</b> ${t.oneTime ? 'free AI credits to start' : 'AI credits / month'}${t.workspaces ? ` · <b>${t.workspaces}</b> workspaces` : ''}`;
  return `<article class="plan${t.popular ? ' popular' : ''}${t.byok ? ' byok' : ''}" id="${esc(t.id)}" data-plan="${esc(t.id)}">
    ${tag}
    <h3>${esc(t.name)}</h3><p class="plan-blurb">${esc(t.blurb)}</p>
    <p class="amt"><b>${t.price ? inr(t.price) : '₹0'}</b>${per}</p>
    <p class="gst">${gst}</p>
    <p class="credits">${credLine}</p>
    <a class="btn ${t.popular ? 'primary' : 'ghost'} block" href="${signup(t.id)}" data-plan-cta="${esc(t.id)}">${esc(t.cta)}</a>
    <ul class="feat">${t.features.map((f) => `<li>${esc(f)}</li>`).join('')}</ul>
  </article>`;
}
function render() {
  const root = document.getElementById('plans');
  const plans = PRICING.mode === 'single' ? [{ ...PRICING.single, popular: true }] : PRICING.tiers;
  root.className = 'plans ' + (PRICING.mode === 'single' ? 'one' : (plans.length >= 5 ? 'five' : 'four'));
  root.innerHTML = plans.map(card).join('');
  document.getElementById('topups').innerHTML = PRICING.topups.map((t) => `<li><b>${t.credits.toLocaleString('en-IN')} credits</b><span>${inr(t.price)} <small>+ GST</small></span></li>`).join('');
  document.getElementById('creditNote').textContent = PRICING.credit;
  const note = document.getElementById('pricingNote'); note.textContent = PRICING.note; note.hidden = !PRICING.note;
  document.getElementById('pfaq').innerHTML = PRICING.faq.map(([q, a]) => `<details><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join('');
  if (PRICING.mode === 'single') document.getElementById('lead').textContent = `Sign up and get ${PRICING.single.signupCredits} free credits. One plan with every feature, then recharge when you need more.`;
}
render();
// remember which plan was picked so the app can suggest it after sign-up (no payment is taken here)
document.addEventListener('click', (e) => { const a = e.target.closest('[data-plan-cta]'); if (a) try { sessionStorage.setItem('aidentify_plan_hint', a.dataset.planCta); } catch (x) { /* ignore */ } });
// theme toggle (same as the home page)
const html = document.documentElement, mq = matchMedia('(prefers-color-scheme: dark)');
const isDark = () => html.dataset.theme ? html.dataset.theme === 'dark' : mq.matches;
const tb = document.getElementById('themeBtn');
const SUN = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';
const MOON = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5Z"/></svg>';
const paint = () => { if (!tb) return; tb.innerHTML = isDark() ? SUN : MOON; tb.setAttribute('aria-label', isDark() ? 'Switch to light theme' : 'Switch to dark theme'); };
paint(); tb?.addEventListener('click', () => { const n = isDark() ? 'light' : 'dark'; html.dataset.theme = n; try { localStorage.setItem('as_theme', n); } catch (e) { /* ignore */ } paint(); });
const topBar = document.querySelector('.top'); addEventListener('scroll', () => topBar.classList.toggle('scrolled', scrollY > 8), { passive: true });
