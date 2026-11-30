/* Pricing page (/pricing).
   ===== EDIT PRICES HERE: this one block is the whole pricing page. =====
   - Prices are in rupees per month, before 18% GST (the page shows the GST-inclusive total under each price).
   - mode: 'tiers'  -> Free / Standard / Premium / Agency cards (current recommendation, Nov 2026).
     mode: 'single' -> one full-access plan + credit recharge packs (the option Phani is also considering).
     Both use the same `topups` list, so switching is one word.
   - Every button goes to sign-up. Paid plans are paid by UPI inside the app (Settings › Plan & billing) and start once the payment is confirmed. */
const PRICING = {
  mode: 'tiers',
  gst: 0.18,
  note: 'Recommended pricing, Nov 2026. Easy to change: edit the PRICING block in pricing.js.',
  tiers: [
    { id: 'free', name: 'Free', price: 0, credits: 50, blurb: 'Try it on your own business.', cta: 'Start free',
      features: ['1 website on a free link', 'AI chat widget', 'Lead CRM', 'Chief, your AI manager', 'Approve every follow-up'] },
    { id: 'standard', name: 'Standard', price: 499, credits: 500, blurb: 'For one business that wants steady leads.', cta: 'Choose Standard', popular: true,
      features: ['Everything in Free', 'Connect your own domain', 'WhatsApp + email follow-ups', 'Invoices with UPI QR', 'Pay by UPI, no card needed'] },
    { id: 'premium', name: 'Premium', price: 1499, credits: 2500, blurb: '5x the credits for growing teams.', cta: 'Choose Premium',
      features: ['Everything in Standard', '5x the AI credits', 'Best AI model for page builds', 'Social posts and replies', 'Priority WhatsApp support'] },
    { id: 'agency', name: 'Agency', price: 4999, credits: 5000, workspaces: 5, blurb: 'Run it for your clients.', cta: 'Choose Agency',
      features: ['5 client workspaces', '5,000 credits shared', 'Your brand on client pages', 'Client usage reports', 'Add workspaces as you grow'] },
  ],
  single: { id: 'full', name: 'Full access', price: 499, credits: 500, signupCredits: 50, blurb: 'Every feature. Recharge credits when you need more.', cta: 'Start with 50 free credits',
    features: ['Websites, chat widget, CRM', 'WhatsApp + email follow-ups', 'Chief and every agent', 'Invoices with UPI QR', 'Pick any AI model (costlier models use more credits)'] },
  topups: [
    // same packs as the in-app Recharge button (lib/credits.js DEFAULTS.packs; admins can change them in Admin > AI credits)
    { credits: 200, price: 199 },
    { credits: 550, price: 499 },
    { credits: 1200, price: 999 },
  ],
  credit: '₹1 buys 1 credit. Each AI job uses credits based on its real cost, so a quick chat reply uses a fraction of a credit and building a full website uses a few. Everyone starts with 50 free credits. Unused monthly credits do not roll over; recharge credits last 12 months.',
  faq: [
    ['Do I need my own AI key?', 'No. AI costs are included in your credits. Advanced users can still add their own key in Settings.'],
    ['What happens when I run out of credits?', 'Your page and chat widget stay online. New AI work pauses until next month or until you recharge.'],
    ['Can I change or cancel my plan?', 'Yes, any time. Paid plans are monthly; there is no lock-in.'],
    ['Are prices with GST?', 'Prices shown are before 18% GST. The total with GST is shown under each price.'],
  ],
};
/* ===== end of the pricing block ===== */

const inr = (n) => '₹' + Number(n).toLocaleString('en-IN');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const withGst = (p) => Math.round(p * (1 + PRICING.gst));
const signup = (id) => '/Aesthetic#signup';
function card(t) {
  const per = t.price ? `<span class="per">/month</span>` : '';
  return `<article class="plan${t.popular ? ' popular' : ''}" data-plan="${esc(t.id)}">
    ${t.popular ? '<span class="tag">Most popular</span>' : ''}
    <h3>${esc(t.name)}</h3><p class="plan-blurb">${esc(t.blurb)}</p>
    <p class="amt"><b>${t.price ? inr(t.price) : '₹0'}</b>${per}</p>
    <p class="gst">${t.price ? `${inr(withGst(t.price))} with 18% GST` : 'Free forever, no card'}</p>
    <p class="credits"><b>${t.credits.toLocaleString('en-IN')}</b> AI credits / month${t.workspaces ? ` · <b>${t.workspaces}</b> workspaces` : ''}</p>
    <a class="btn ${t.popular ? 'primary' : 'ghost'} block" href="${signup(t.id)}" data-plan-cta="${esc(t.id)}">${esc(t.cta)}</a>
    <ul class="feat">${t.features.map((f) => `<li>${esc(f)}</li>`).join('')}</ul>
  </article>`;
}
function render() {
  const root = document.getElementById('plans');
  const plans = PRICING.mode === 'single' ? [{ ...PRICING.single, popular: true }] : PRICING.tiers;
  root.className = 'plans ' + (PRICING.mode === 'single' ? 'one' : 'four');
  root.innerHTML = plans.map(card).join('');
  document.getElementById('topups').innerHTML = PRICING.topups.map((t) => `<li><b>${t.credits.toLocaleString('en-IN')} credits</b><span>${inr(t.price)} <small>+ GST</small></span></li>`).join('');
  document.getElementById('creditNote').textContent = PRICING.credit;
  document.getElementById('pricingNote').textContent = PRICING.note;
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
