// Website plan and AI Team plan. Gating only. Payments are a Razorpay test stub.
// Prices stay off the public landing page. Nothing here charges a card.

export const PLAN_WEBSITE = 'website';
export const PLAN_TEAM = 'team';

// Default on, so every account can open the AI Team. Set AI_TEAM_UNLOCKED=false to bring the lock back.
export function teamUnlocked() {
  const v = String(process.env.AI_TEAM_UNLOCKED ?? 'true').trim().toLowerCase();
  return !['0', 'false', 'off', 'no'].includes(v);
}
export function teamOpen(planId) {
  return teamUnlocked() || planId === PLAN_TEAM;
}

export function aiCap(planId) {
  const team = planId === PLAN_TEAM;
  const raw = process.env[team ? 'LAUNCH_TEAM_AI_CALLS' : 'LAUNCH_WEBSITE_AI_CALLS'];
  const n = raw == null || raw === '' ? (team ? 400 : 40) : Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : (team ? 400 : 40);
}

export function publicPlans() {
  return [
    { id: PLAN_WEBSITE, name: 'Website', blurb: 'A hosted website, your link, and a lead inbox in the CRM.', aiCalls: aiCap(PLAN_WEBSITE), agents: false },
    { id: PLAN_TEAM, name: 'AI Team', blurb: 'Website plus the agents that follow up, draft posts, and prepare invoices. You still approve anything that goes out.', aiCalls: aiCap(PLAN_TEAM), agents: true },
  ];
}

export function razorpayStub({ email, plan }) {
  const key = String(process.env.RAZORPAY_KEY_ID || '').trim();
  if (key && !key.startsWith('rzp_test_')) {
    const err = new Error('Only a Razorpay test key is accepted. Live keys are ignored.');
    err.status = 400; err.code = 'live_key_blocked'; throw err;
  }
  const orderId = 'order_test_' + Buffer.from(String(email)).toString('hex').slice(0, 12) + '_' + plan;
  return {
    provider: 'razorpay',
    mode: 'test',
    charged: false,
    orderId,
    keyId: key ? key.slice(0, 8) + '…' : '',
    plan,
    note: 'Test mode. No charge is made and no live key is used.',
  };
}
