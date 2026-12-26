/* Pricing page (/pricing), dark editorial theme (Dec 2026).
   - Prices, credits, annual prices and top-up packs come from lib/pricing.js (the one price source): the double-brace price tokens
     are filled in when this file is served (server.js) or built (scripts/vercel-build.mjs). Copy and features live here.
   - Prices are in rupees, before 18% GST (GST is shown as its own line under each price).
   - Annual billing = 10 x the monthly price (2 months free); credits are still given every month.
   - Every button goes to sign-up. Paid plans are paid by UPI inside the app (Settings › Plan & billing). */
const PRICING = {
  gst: Number('{{GST_PCT}}') / 100,
  annualMonths: Number('{{ANNUAL_MONTHS}}'),
  trial: { id: 'free', name: 'Free trial', credits: Number('{{TRIAL_CREDITS}}'), days: Number('{{TRIAL_DAYS}}'), cta: 'Start free' },
  tiers: [
    { id: 'free_byok', name: 'Free (BYOK)', price: 0, credits: 0, workspaces: 1, byok: true, blurb: 'Use AIdentify free with your own OpenRouter key.', cta: 'Start with OpenRouter key',
      features: ['Use your own OpenRouter API key', '1 website on a free /s/ link', 'AI chat widget (starter)', 'Lead CRM (up to 50 leads)', 'Chief, your AI manager', 'Upgrade to a paid plan any time'] },
    { id: 'standard', name: 'Standard', price: Number('{{STANDARD_AMOUNT}}'), credits: Number('{{STANDARD_CREDITS}}'), workspaces: 1, blurb: 'For one business that wants steady leads.', cta: 'Choose Standard', popular: true,
      features: ['Funnel on your own domain', 'AI chat widget + Front Desk', 'Lead CRM with follow-ups', 'WhatsApp + email follow-ups', 'Invoices with UPI QR'] },
    { id: 'premium', name: 'Premium', price: Number('{{PREMIUM_AMOUNT}}'), credits: Number('{{PREMIUM_CREDITS}}'), workspaces: 1, blurb: '3x the credits for growing teams.', cta: 'Choose Premium',
      features: ['Everything in Standard', '3x the AI credits', 'Social posts and replies', 'Weekly reports from Chief', 'Priority WhatsApp support'] },
    { id: 'agency', name: 'Agency', price: Number('{{AGENCY_AMOUNT}}'), credits: Number('{{AGENCY_CREDITS}}'), workspaces: Number('{{AGENCY_WORKSPACES}}'), pooled: true, blurb: 'Run it for your clients.', cta: 'Choose Agency',
      features: ['{{AGENCY_WORKSPACES}} client workspaces', 'Credits pooled across workspaces', 'Your brand on client pages', 'Client usage reports', 'Everything in Premium'] },
  ],
  topups: JSON.parse('{{PACKS_JSON}}'),
  topupMonths: Number('{{TOPUP_MONTHS}}'),
  faq: [
    ['How does the free trial work?', 'Every new account gets {{TRIAL_CREDITS}} AI credits for {{TRIAL_DAYS}} days on one workspace, with no card. When the trial ends or the credits are used, pick a plan or add a top-up.'],
    ['What is a credit?', 'Each completed action uses a fixed number of credits, never a per-token charge. A Front Desk reply is 1 credit, so 2,000 credits is about 2,000 replies. Bigger jobs like a social post with an image or a full Funnel build use more, and we always show the cost before a big job runs.'],
    ['Do unused credits roll over?', 'Plan credits reset on each billing date and do not roll over. Top-up credits last {{TOPUP_MONTHS}} months and are used only after your plan credits run out.'],
    ['How does annual billing work?', 'You pay {{ANNUAL_MONTHS}} times the monthly price for 12 months, so 2 months are free. Your plan credits are still given every month.'],
    ['What happens when I run out of credits?', 'Your page and chat widget stay online and Front Desk keeps answering for a short grace period. Other AI work pauses until your plan renews or you add a top-up.'],
    ['Do I need my own AI key?', 'No for the Free trial and the paid plans: AI costs are included in your credits. If you pick Free (BYOK), you paste your own OpenRouter API key during onboarding and pay OpenRouter directly.'],
    ['Are prices with GST?', 'Prices shown are before 18% GST. GST is shown as a separate line under each price and before you pay.'],
  ],
};
/* ===== end of the pricing block ===== */

const inr = (n) => '₹' + Math.round(Number(n)).toLocaleString('en-IN');
const num = (n) => Number(n).toLocaleString('en-IN');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const signup = (id) => id === 'free_byok' ? '/start?plan=free_byok#signup' : '/start#signup';
let annual = false;
function byokCard(t) {
  return `<article class="plan byok" id="${esc(t.id)}" data-plan="${esc(t.id)}">
    <div class="plan-top"><h3>${esc(t.name)}</h3><span class="tag tag-byok">Bring your own key</span></div>
    <p class="plan-blurb">${esc(t.blurb)}</p>
    <p class="amt"><b>₹0</b></p>
    <p class="gst">No card needed <span>· uses your OpenRouter key</span></p>
    <p class="yr">0 platform credits used</p>
    <ul class="spec">
      <li><b>Your OpenRouter key</b> runs the AI</li>
      <li><b>${t.workspaces}</b> workspace</li>
      <li class="fd">pay OpenRouter directly for AI usage</li>
    </ul>
    <a class="btn ghost block" href="${signup(t.id)}" data-plan-cta="${esc(t.id)}">${esc(t.cta)} <span class="arr" aria-hidden="true">→</span></a>
    <ul class="feat">${t.features.map((f) => `<li>${esc(f)}</li>`).join('')}</ul>
  </article>`;
}
function card(t) {
  if (t.byok) return byokCard(t);
  const yr = t.price * PRICING.annualMonths;
  const amt = annual ? yr : t.price;
  const per = annual ? '/year' : '/month';
  const sub = annual ? `${inr(yr / 12)}/mo billed yearly · 2 months free` : `or ${inr(yr)}/year with 2 months free`;
  return `<article class="plan${t.popular ? ' popular' : ''}" id="${esc(t.id)}" data-plan="${esc(t.id)}">
    <div class="plan-top"><h3>${esc(t.name)}</h3>${t.popular ? '<span class="tag">Most popular</span>' : ''}</div>
    <p class="plan-blurb">${esc(t.blurb)}</p>
    <p class="amt"><b>${inr(amt)}</b><span class="per">${per}</span></p>
    <p class="gst">+{{GST_PCT}}% GST <span>(${inr(amt * (1 + PRICING.gst))} total)</span></p>
    <p class="yr">${sub}</p>
    <ul class="spec">
      <li><b>${num(t.credits)}</b> credits / month</li>
      <li><b>${t.workspaces}</b> ${t.workspaces === 1 ? 'workspace' : 'workspaces'}${t.pooled ? ', credits pooled' : ''}</li>
      <li class="fd">about ${num(t.credits)} Front Desk replies</li>
    </ul>
    <a class="btn ${t.popular ? 'white' : 'ghost'} block" href="${signup(t.id)}" data-plan-cta="${esc(t.id)}">${esc(t.cta)} <span class="arr" aria-hidden="true">→</span></a>
    <ul class="feat">${t.features.map((f) => `<li>${esc(f)}</li>`).join('')}</ul>
  </article>`;
}
function render() {
  const plansEl = document.getElementById('plans'); plansEl.innerHTML = PRICING.tiers.map(card).join(''); plansEl.classList.toggle('four', PRICING.tiers.length >= 4);
  document.querySelectorAll('[data-billing]').forEach((b) => b.setAttribute('aria-pressed', String((b.dataset.billing === 'annual') === annual)));
}
const bonus = (t) => { const b = PRICING.topups[0]; return Math.round(((t.credits / t.price) / (b.credits / b.price) - 1) * 100); };
document.getElementById('topups').innerHTML = PRICING.topups.map((t, i) => `<li class="pack${i === 2 ? ' best' : ''}"><span class="pk-c"><b>${num(t.credits)}</b> credits</span><span class="pk-p">${inr(t.price)} <small>+ GST</small></span><span class="pk-n">${bonus(t) > 0 ? `${bonus(t)}% more credits per rupee` : 'One-time top-up'} · valid ${PRICING.topupMonths} months</span></li>`).join('');
document.getElementById('pfaq').innerHTML = PRICING.faq.map(([q, a], i) => `<details${i ? '' : ' open'}><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join('');
document.querySelectorAll('[data-billing]').forEach((b) => b.addEventListener('click', () => { annual = b.dataset.billing === 'annual'; render(); }));
render();
// remember which plan was picked so the app can suggest it after sign-up (no payment is taken here)
document.addEventListener('click', (e) => { const a = e.target.closest('[data-plan-cta]'); if (a) try { sessionStorage.setItem('aidentify_plan_hint', a.dataset.planCta); sessionStorage.setItem('aidentify_billing_hint', annual ? 'annual' : 'monthly'); } catch (x) { /* ignore */ } });
const topBar = document.querySelector('.top'); const onScroll = () => topBar && topBar.classList.toggle('scrolled', scrollY > 8); addEventListener('scroll', onScroll, { passive: true }); onScroll();
