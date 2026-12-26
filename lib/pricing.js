// The one source of AIdentify prices (Dec 2026). /pricing, /pricing.js and the terms read these numbers through the
// {{TOKENS}} below, filled in when the page is served or built. Prices are rupees per month before 18% GST.
// mode 'tiers' is what customers see now. 'single' (one full-access plan + recharge packs) is kept as config only.

export const MODE = 'tiers';
export const GST = 0.18;

export function inr(n) {
  return '₹' + Number(n).toLocaleString('en-IN');
}

export const TIERS = [
  { id: 'free', name: 'Free', priceInr: 0, credits: 50, workspaces: 1, blurb: 'Try it on your own business.',
    includes: ['1 website on a free /s/ link', 'AI chat widget', 'Lead CRM', 'Chief, your AI manager', 'Approve every follow-up'] },
  { id: 'standard', name: 'Standard', priceInr: 499, credits: 500, workspaces: 1, popular: true, blurb: 'For one business that wants steady leads.',
    includes: ['Everything in Free', 'Connect your own domain', 'WhatsApp + email follow-ups', 'Invoices with UPI QR'] },
  { id: 'premium', name: 'Premium', priceInr: 1499, credits: 2500, workspaces: 1, blurb: '5x the credits for growing teams.',
    includes: ['Everything in Standard', '5x the AI credits', 'Social posts and replies', 'Priority WhatsApp support'] },
  { id: 'agency', name: 'Agency', priceInr: 4999, credits: 5000, workspaces: 5, blurb: 'Run it for your clients.',
    includes: ['5 client workspaces', '5,000 credits shared', 'Your brand on client pages', 'Client usage reports'] },
  { id: 'free_byok', name: 'Free (BYOK)', priceInr: 0, credits: 0, byok: true, workspaces: 1, blurb: 'Try AIdentify free with your own OpenRouter key.',
    includes: ['1 website on a free /s/ link', 'AI chat widget (starter)', 'Lead CRM (up to 50 leads)', 'Chief, your AI manager (uses your OpenRouter key)', 'Approve every follow-up'] },
];
export const BYOK_PLAN_ID = 'free_byok';
export const isByokPlan = (id) => String(id || '') === BYOK_PLAN_ID;
export function planLimits(id) {
  if (isByokPlan(id)) return { maxLeads: 50, maxSites: 1, customDomain: false, requiresByok: true };
  return { maxLeads: Infinity, maxSites: id === 'agency' ? 5 : 1, customDomain: id !== 'free' && !!id, requiresByok: false };
}
// Kept for later (Phani likes it too); not shown anywhere while MODE is 'tiers'.
export const SINGLE = { id: 'full', name: 'Full access', priceInr: 499, credits: 500, signupCredits: 50, blurb: 'Every feature. Recharge credits when you need more.' };

// PLANS: what /api/clinic returns. Same shape the dashboard already reads (id, name, priceInr, setupInr, period, includes).
export const PLANS = TIERS.map((t) => ({ ...t, setupInr: 0, period: 'month' }));
export const planById = (id) => TIERS.find((t) => t.id === id) || null;
export const withGst = (n) => Math.round(Number(n) * (1 + GST));

export function pricingPublic() {
  return {
    mode: MODE,
    plans: PLANS,
    gst: GST,
    sameFeatures: 'Every plan has websites, the chat widget, the CRM and your AI team. Bigger plans add credits and features.',
    gstNote: 'Prices are per month, before 18% GST.',
    creditNote: '₹1 buys 1 AI credit. Everyone starts with 50 free credits.',
  };
}

const TOKENS = {
  '{{FREE_CREDITS}}': () => String(TIERS[0].credits),
  '{{STANDARD_INR}}': () => inr(TIERS[1].priceInr),
  '{{PREMIUM_INR}}': () => inr(TIERS[2].priceInr),
  '{{AGENCY_INR}}': () => inr(TIERS[3].priceInr),
  '{{STANDARD_AMOUNT}}': () => String(TIERS[1].priceInr),
  '{{PREMIUM_AMOUNT}}': () => String(TIERS[2].priceInr),
  '{{AGENCY_AMOUNT}}': () => String(TIERS[3].priceInr),
  '{{STANDARD_CREDITS}}': () => String(TIERS[1].credits),
  '{{PREMIUM_CREDITS}}': () => String(TIERS[2].credits),
  '{{AGENCY_CREDITS}}': () => String(TIERS[3].credits),
  '{{AGENCY_WORKSPACES}}': () => String(TIERS[3].workspaces),
  '{{SINGLE_AMOUNT}}': () => String(SINGLE.priceInr),
  '{{SINGLE_CREDITS}}': () => String(SINGLE.credits),
};

export function applyPriceTokens(html) {
  let out = String(html);
  for (const [token, value] of Object.entries(TOKENS)) out = out.split(token).join(value());
  return out;
}
