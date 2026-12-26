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
    includes: ['1 Funnel on a free /s/ link', 'AI chat widget', 'Lead CRM', 'Chief, your AI manager', 'Approve every follow-up'] },
  { id: 'standard', name: 'Standard', priceInr: 1499, credits: 2000, workspaces: 1, popular: true, leads: { trial: 0, monthly: 200 }, blurb: 'For one business that wants steady leads.',
    includes: ['Everything in the trial', 'Connect your own domain', 'WhatsApp + email follow-ups', 'Invoices with UPI QR'] },
  { id: 'premium', name: 'Premium', priceInr: 3999, credits: 6000, workspaces: 1, leads: { trial: 0, monthly: 1000 }, blurb: '3x the credits for growing teams.',
    includes: ['Everything in Standard', '3x the AI credits', 'Social posts and replies', 'Priority WhatsApp support'] },
  { id: 'agency', name: 'Agency', priceInr: 9999, credits: 18000, workspaces: 5, pooled: true, leads: { trial: 0, monthly: 2500 }, blurb: 'Run it for your clients.',
    includes: ['5 client workspaces', '18,000 credits pooled across workspaces', 'Your brand on client pages', 'Client usage reports'] },
  // Free (BYOK): appended last so the paid tier indices (TIERS[1..3]) used by the price tokens never shift.
  { id: 'free_byok', name: 'Free (BYOK)', priceInr: 0, credits: 0, byok: true, workspaces: 1, leads: { trial: 0, monthly: 50 }, blurb: 'Use AIdentify free with your own OpenRouter key.',
    includes: ['1 website on a free /s/ link', 'AI chat widget (starter)', 'Lead CRM (up to 50 leads)', 'Chief, your AI manager (uses your OpenRouter key)', 'Approve every follow-up'] },
].map((t) => ({ ...t, annualInr: t.priceInr ? annualPrice(t.priceInr) : 0, annualMonthlyInr: t.priceInr ? annualMonthly(t.priceInr) : 0, frontDeskReplies: frontDeskReplies(t.credits) }));
export const BYOK_PLAN_ID = 'free_byok';
export const isByokPlan = (id) => String(id || '') === BYOK_PLAN_ID;
export function planLimits(id) {
  if (isByokPlan(id)) return { maxLeads: 50, maxSites: 1, customDomain: false, requiresByok: true };
  return { maxLeads: Infinity, maxSites: id === 'agency' ? 5 : 10, customDomain: id !== 'free' && !!id, requiresByok: false };
}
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
    sameFeatures: 'Every plan has Funnels, the chat widget, the CRM and your AI team. Bigger plans add credits and features.',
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
  '{{CREDITS_FRONTDESK_REPLY}}': () => String(creditsFor('frontdesk_reply')),
  '{{CREDITS_WEBSITE_BUILD}}': () => String(creditsFor('website_build')),
  '{{CREDITS_WEBSITE_EDIT}}': () => String(creditsFor('website_edit')),
  '{{CREDITS_SOCIAL_IMAGE}}': () => String(creditsFor('social_post_with_image')),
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

// ======================================================================================================
// Credit metering (Dec 2026). Everything that charges, routes or prices AI work reads the values below:
// lib/metering.js (ledger), lib/gateway.js (runAgentAction), lib/llm.js (model routing), the Plans / Usage pages and the
// admin cost dashboard. No other file may hard-code a credit amount, a plan price, a model id or an exchange rate.
// ======================================================================================================
const envOf = (k, d = '') => { try { const v = process.env[k]; return v == null || String(v).trim() === '' ? d : String(v).trim(); } catch { return d; } };
const numOf = (k, d) => { const v = Number(envOf(k, '')); return Number.isFinite(v) && envOf(k, '') !== '' ? v : d; };

// Real landed cost of one US$ in rupees (card FX + bank fees + GST on the OpenRouter invoice). Env USD_TO_INR_LANDED.
export const usdToInrLanded = () => numOf('USD_TO_INR_LANDED', 100.60);
// Founding offer toggle: env FOUNDING_OFFER=on (config default above stays off).
export const foundingOfferOn = () => ['on', '1', 'true', 'yes'].includes(envOf('FOUNDING_OFFER', FOUNDING_OFFER.enabled ? 'on' : 'off').toLowerCase());

// Metering plan ids. The public tier "free" is the metering plan "trial".
export const PLAN_ALIASES = { free: 'trial', trial: 'trial', standard: 'standard', premium: 'premium', agency: 'agency' };
export const normalizePlanId = (id) => PLAN_ALIASES[String(id || '').toLowerCase()] || null;
export const METER_PLANS = TIERS.filter((t) => !t.byok).map((t) => ({
  id: normalizePlanId(t.id), tierId: t.id, name: t.id === 'free' ? 'Trial' : t.name,
  priceInr: t.priceInr, annualInr: t.annualInr, credits: t.credits, workspaces: t.workspaces, pooled: !!t.pooled,
  trialDays: t.id === 'free' ? TRIAL.days : 0, once: t.id === 'free',
}));
export const meterPlan = (id) => METER_PLANS.find((p) => p.id === normalizePlanId(id)) || null;
// Price the customer pays for one billing period, before GST, with the founding offer applied when on.
export function planCharge(planId, { billing = 'monthly', founding = foundingOfferOn() } = {}) {
  const p = meterPlan(planId);
  if (!p) return null;
  const base = billing === 'annual' ? p.annualInr : p.priceInr;
  const off = founding && p.priceInr > 0 && billing === 'monthly' ? Math.round(base * FOUNDING_OFFER.pct / 100) : 0;
  const net = base - off;
  return { planId: p.id, billing, baseInr: base, discountInr: off, netInr: net, gstInr: Math.round(net * GST), totalInr: Math.round(net * (1 + GST)) };
}
export const topupPack = (id) => EXTRA_PACKS.find((p) => p.id === String(id || '')) || null;

// Model tiers (OpenRouter ids, checked against GET https://openrouter.ai/api/v1/models on 11 Dec 2026).
// Env MODEL_FAST / MODEL_SMART / MODEL_IMAGE and *_FALLBACK override them per deployment.
export const MODEL_DEFAULTS = {
  fast: 'anthropic/claude-haiku-5.5', fast_fallback: 'anthropic/claude-haiku-4.5',
  smart: 'anthropic/claude-sonnet-5', smart_fallback: 'anthropic/claude-sonnet-4.5',
  image: 'google/gemini-2.5-flash-image',
};
export function models() {
  return {
    fast: envOf('MODEL_FAST', MODEL_DEFAULTS.fast), fastFallback: envOf('MODEL_FAST_FALLBACK', MODEL_DEFAULTS.fast_fallback),
    smart: envOf('MODEL_SMART', MODEL_DEFAULTS.smart), smartFallback: envOf('MODEL_SMART_FALLBACK', MODEL_DEFAULTS.smart_fallback),
    image: envOf('MODEL_IMAGE', MODEL_DEFAULTS.image),
  };
}
export const tierModels = (tier) => { const m = models(); return tier === 'smart' ? [m.smart, m.smartFallback] : [m.fast, m.fastFallback]; };
// US$ per 1M tokens, used only when OpenRouter does not return usage.cost. cacheRead / cacheWrite per 1M cached tokens.
export const MODEL_PRICES_USD = {
  'anthropic/claude-haiku-5.5': { in: 0.10, out: 0.50, cacheRead: 0.01, cacheWrite: 0.125 },
  'anthropic/claude-haiku-4.5': { in: 1.00, out: 5.00, cacheRead: 0.10, cacheWrite: 1.25 },
  'anthropic/claude-sonnet-5': { in: 2.00, out: 10.00, cacheRead: 0.20, cacheWrite: 2.50 },
  'anthropic/claude-sonnet-4.5': { in: 3.00, out: 15.00, cacheRead: 0.30, cacheWrite: 3.75 },
  'google/gemini-2.5-flash-image': { in: 0.30, out: 2.50, cacheRead: 0.03, cacheWrite: 0.08 },
};
// One generated image when the provider reports no cost.
export const imageFallbackUsd = () => numOf('IMAGE_COST_USD', 0.039);

// Credits per completed action. Fixed, never per token. tier = which model runs it (fast | smart | none = no model).
//   escalate: a FAST answer that says it needs help is re-run once on SMART (same credits, counted as an escalation).
//   confirm:  the customer confirms before it runs (any action of CONFIRM_AT credits or more).
//   perUnit:  charged per recipient / item (qty).   internal: never charged (logged in usage_events with its real cost).
//   maxTokens: output cap per model call for this action.
export const ACTIONS = {
  frontdesk_reply:         { credits: 1,   tier: 'fast',  escalate: true, maxTokens: 400,  label: 'Front Desk reply' },
  lead_capture:            { credits: 2,   tier: 'none',  label: 'New lead qualified and saved to CRM' },
  followup_message:        { credits: 1,   tier: 'fast',  maxTokens: 500,  label: 'Follow-up message' },
  whatsapp_marketing_send: { credits: 3,   tier: 'none',  perUnit: true, label: 'WhatsApp marketing send (per recipient)' },
  appointment_reminder:    { credits: 1,   tier: 'fast',  maxTokens: 300,  label: 'Appointment reminder' },
  social_caption:          { credits: 3,   tier: 'fast',  maxTokens: 900,  label: 'Social caption' },
  social_post_with_image:  { credits: 15,  tier: 'fast',  maxTokens: 900,  label: 'Social post with image' },
  chief_route:             { credits: 0,   tier: 'fast',  maxTokens: 120,  internal: true, label: 'Chief routing (free)' },
  chief_plan:              { credits: 5,   tier: 'smart', maxTokens: 2000, label: 'Chief plan (several agents)' },
  agent_reply:             { credits: 1,   tier: 'fast',  maxTokens: 1500, label: 'Agent reply' },
  website_build:           { credits: 100, tier: 'smart', maxTokens: 1800, label: 'Funnel build' },
  website_edit:            { credits: 8,   tier: 'smart', maxTokens: 1500, label: 'Funnel edit (one section)' },
  weekly_report:           { credits: 20,  tier: 'fast',  maxTokens: 600,  label: 'Weekly report' },
  history_summary:         { credits: 0,   tier: 'fast',  maxTokens: 400,  internal: true, label: 'Conversation summary (free)' },
  internal:                { credits: 0,   tier: 'fast',  maxTokens: 1500, internal: true, label: 'Internal helper (free)' },
};
export const actionOf = (name) => ACTIONS[name] || null;
export const creditsFor = (name, qty = 1) => { const a = ACTIONS[name]; if (!a) return 0; return a.perUnit ? a.credits * Math.max(1, Math.floor(Number(qty) || 1)) : a.credits; };

// Metering rules.
export const METERING = {
  frontDeskGraceFloor: -50,      // Front Desk replies keep working down to −50 credits; everything else stops at 0
  warnAtFraction: 0.20,          // banner + owner email/WhatsApp at 20% left, and again at 0
  confirmAt: 15,                 // actions of 15+ credits show "This uses N credits. You have M left." first
  historyKeep: 10,               // agent chats send the last 10 messages …
  historySummaryEvery: 20,       // … plus a running summary of older turns, refreshed on FAST every 20 messages (free)
  costPerCreditAlertInr: 0.36,   // admin dashboard flags an action whose average cost per credit is above this
  marginAlertPct: 60,            // … and any account whose gross margin falls below this
  targets: { frontdeskReplyInr: 0.10, chiefPlanInr: 2, blendedPerCreditInr: 0.20, cacheHitPct: 70 },
};
export const needsConfirm = (name, qty = 1) => creditsFor(name, qty) >= METERING.confirmAt;
// Which action an un-wrapped model call belongs to (meta.agent → action). Anything unknown is 'internal' (free, logged).
export const ACTION_BY_AGENT = { frontdesk: 'frontdesk_reply', 'inbox.draft': 'followup_message', insights: 'weekly_report', outreach: 'followup_message', social: 'social_caption',
  kb: 'internal', 'inbox.classify': 'internal', rules: 'internal', workflow: 'internal' };
