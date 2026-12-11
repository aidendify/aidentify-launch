// The one source of AIdentify prices. /, /pricing, /pricing.js, /checkout, /terms and dashboard billing read from here.
// Prices are rupees per month before 18% GST (GST is always shown as a separate line).
// Credits are fixed per completed action (never per token). Plan credits reset each billing date (no rollover);
// top-up credits last 12 months and are spent only after plan credits run out.
// mode 'tiers' is what customers see now. 'single' is kept as config only.

export const MODE = 'tiers';
export const GST = 0.18;
export const GST_RATE = GST;
export const gstPrice = (n) => Math.round(Number(n) * (1 + GST));

export const SELF_HOSTED_INR = 2999;
export const HOSTED_INR = 4999;
export const SETUP_INR = 9999;

export function inr(n) {
  return '₹' + Number(n).toLocaleString('en-IN');
}

// Trial: 150 credits once, 14 days, 1 workspace, no card.
export const TRIAL = { credits: 150, days: 14, workspaces: 1, card: false };
// Annual billing: 10 x the monthly price (2 months free); credits are still granted monthly.
export const ANNUAL_MONTHS = 10;
export const annualPrice = (monthly) => Math.round(Number(monthly) * ANNUAL_MONTHS);
export const annualMonthly = (monthly) => Math.round(annualPrice(monthly) / 12);
// Founding offer: 30% off for the first 6 months (off by default).
export const FOUNDING_OFFER = { enabled: false, pct: 30, months: 6 };
// Helper line on plan cards: "about N Front Desk replies" (a Front Desk reply is 1 credit).
export const FRONTDESK_REPLY_CREDITS = 1;
export const frontDeskReplies = (credits) => Math.floor(Number(credits) / FRONTDESK_REPLY_CREDITS);
export const TOPUP_VALID_MONTHS = 12;

export const TIERS = [
  { id: 'free', name: 'Free trial', priceInr: 0, credits: TRIAL.credits, trialDays: TRIAL.days, workspaces: 1, leads: { trial: 20, monthly: 0 }, blurb: `${TRIAL.days} days on your own business. No card needed.`,
    includes: ['1 website on a free /s/ link', 'AI chat widget', 'Lead CRM', 'Chief, your AI manager', 'Approve every follow-up'] },
  { id: 'standard', name: 'Standard', priceInr: 1499, credits: 2000, workspaces: 1, popular: true, leads: { trial: 0, monthly: 200 }, blurb: 'For one business that wants steady leads.',
    includes: ['Everything in the trial', 'Connect your own domain', 'WhatsApp + email follow-ups', 'Invoices with UPI QR'] },
  { id: 'premium', name: 'Premium', priceInr: 3999, credits: 6000, workspaces: 1, leads: { trial: 0, monthly: 1000 }, blurb: '3x the credits for growing teams.',
    includes: ['Everything in Standard', '3x the AI credits', 'Social posts and replies', 'Priority WhatsApp support'] },
  { id: 'agency', name: 'Agency', priceInr: 9999, credits: 18000, workspaces: 5, pooled: true, leads: { trial: 0, monthly: 2500 }, blurb: 'Run it for your clients.',
    includes: ['5 client workspaces', '18,000 credits pooled across workspaces', 'Your brand on client pages', 'Client usage reports'] },
].map((t) => ({ ...t, annualInr: t.priceInr ? annualPrice(t.priceInr) : 0, annualMonthlyInr: t.priceInr ? annualMonthly(t.priceInr) : 0, frontDeskReplies: frontDeskReplies(t.credits) }));
export const SINGLE = { id: 'full', name: 'Full access', priceInr: TIERS[1].priceInr, credits: TIERS[1].credits, signupCredits: TRIAL.credits, blurb: 'Every feature. Top up credits when you need more.' };

// PLANS & SAAS_PLANS: unified shape used across /api/clinic, pricing pages, and leadsource quotas.
export const PLANS = TIERS.map((t) => ({ ...t, gstInr: gstPrice(t.priceInr), setupInr: 0, period: 'month' }));
export const SAAS_PLANS = PLANS;
// One-time top-up packs: valid 12 months, spent after plan credits (oldest first).
export const EXTRA_PACKS = [
  { id: 't500', credits: 500, priceInr: 499 },
  { id: 't1100', credits: 1100, priceInr: 999 },
  { id: 't2400', credits: 2400, priceInr: 1999 },
];
export const TOPUP_PACKS = EXTRA_PACKS;
export const planById = (id) => PLANS.find((t) => t.id === id) || null;
export const withGst = (n) => Math.round(Number(n) * (1 + GST));

export const CREDIT_RULES = [
  'Fixed credits per completed action, never per token. A Front Desk reply is 1 credit.',
  'Plan credits reset on each billing date. Unused plan credits do not roll over.',
  `Top-up credits last ${TOPUP_VALID_MONTHS} months and are used only after your plan credits run out.`,
];

export function pricingPublic() {
  return {
    mode: MODE,
    plans: PLANS,
    packs: EXTRA_PACKS,
    gst: GST,
    trial: TRIAL,
    annualMonths: ANNUAL_MONTHS,
    sameFeatures: 'Every plan has websites, the chat widget, the CRM and your AI team. Bigger plans add credits and features.',
    gstNote: 'Prices are per month, before 18% GST.',
    creditNote: `Credits are fixed per completed action, never per token. Every new account starts with a ${TRIAL.days}-day trial and ${TRIAL.credits} free credits.`,
    creditRules: CREDIT_RULES,
  };
}
export const saasPricingPublic = pricingPublic;

const n = (x) => Number(x).toLocaleString('en-IN');
const TOKENS = {
  '{{FREE_CREDITS}}': () => String(TRIAL.credits),
  '{{TRIAL_CREDITS}}': () => String(TRIAL.credits),
  '{{TRIAL_DAYS}}': () => String(TRIAL.days),
  '{{STANDARD_INR}}': () => inr(TIERS[1].priceInr),
  '{{PREMIUM_INR}}': () => inr(TIERS[2].priceInr),
  '{{AGENCY_INR}}': () => inr(TIERS[3].priceInr),
  '{{STANDARD_AMOUNT}}': () => String(TIERS[1].priceInr),
  '{{PREMIUM_AMOUNT}}': () => String(TIERS[2].priceInr),
  '{{AGENCY_AMOUNT}}': () => String(TIERS[3].priceInr),
  '{{STANDARD_CREDITS}}': () => String(TIERS[1].credits),
  '{{PREMIUM_CREDITS}}': () => String(TIERS[2].credits),
  '{{AGENCY_CREDITS}}': () => String(TIERS[3].credits),
  '{{STANDARD_CREDITS_FMT}}': () => n(TIERS[1].credits),
  '{{PREMIUM_CREDITS_FMT}}': () => n(TIERS[2].credits),
  '{{AGENCY_CREDITS_FMT}}': () => n(TIERS[3].credits),
  '{{STANDARD_ANNUAL_INR}}': () => inr(TIERS[1].annualInr),
  '{{PREMIUM_ANNUAL_INR}}': () => inr(TIERS[2].annualInr),
  '{{AGENCY_ANNUAL_INR}}': () => inr(TIERS[3].annualInr),
  '{{ANNUAL_MONTHS}}': () => String(ANNUAL_MONTHS),
  '{{AGENCY_WORKSPACES}}': () => String(TIERS[3].workspaces),
  '{{GST_PCT}}': () => String(Math.round(GST * 100)),
  '{{PACK1_INR}}': () => inr(EXTRA_PACKS[0].priceInr),
  '{{PACK2_INR}}': () => inr(EXTRA_PACKS[1].priceInr),
  '{{PACK3_INR}}': () => inr(EXTRA_PACKS[2].priceInr),
  '{{PACK1_CREDITS}}': () => n(EXTRA_PACKS[0].credits),
  '{{PACK2_CREDITS}}': () => n(EXTRA_PACKS[1].credits),
  '{{PACK3_CREDITS}}': () => n(EXTRA_PACKS[2].credits),
  '{{PACKS_JSON}}': () => JSON.stringify(EXTRA_PACKS.map((p) => ({ credits: p.credits, price: p.priceInr }))),
  '{{TOPUP_MONTHS}}': () => String(TOPUP_VALID_MONTHS),
  '{{SINGLE_AMOUNT}}': () => String(SINGLE.priceInr),
  '{{SINGLE_CREDITS}}': () => String(SINGLE.credits),
  '{{SELF_INR}}': () => inr(SELF_HOSTED_INR),
  '{{HOSTED_INR}}': () => inr(HOSTED_INR),
  '{{SETUP_INR}}': () => inr(SETUP_INR),
  '{{SELF_AMOUNT}}': () => String(SELF_HOSTED_INR),
  '{{HOSTED_AMOUNT}}': () => String(HOSTED_INR),
  '{{SETUP_AMOUNT}}': () => String(SETUP_INR),
};

export function applyPriceTokens(html) {
  let out = String(html);
  for (const [token, value] of Object.entries(TOKENS)) out = out.split(token).join(value());
  return out;
}
