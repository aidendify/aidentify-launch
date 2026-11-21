// Copy lint for anything that leaves AIdentify: links in first-touch DMs, the word "free", em-dashes,
// prices, AI vendor names and unsupported metrics. Returns a list of problems; empty means it passes.
const VENDORS = /\b(claude|anthropic|openai|open ai|chatgpt|gpt-?\d|gemini|deepseek|mistral|llama|openrouter|grok|xai|copilot)\b/i;
const LINK = /(https?:\/\/|www\.|\b[a-z0-9-]+\.(com|in|io|ai|co|net|org|online|app|me|link|ly)\b(\/\S*)?)/i;
const PRICE = /(₹|\brs\.?\s?\d|\binr\b|\$\s?\d|\d+\s?(\/|per)\s?(month|mo|year|yr)\b|\b\d+(,\d{3})*\s?(rupees|lakh|lakhs)\b)/i;
const METRIC = /(\b\d+(\.\d+)?\s?%|\b\d+x\b|\b\d+\s?times (more|faster|better)\b)/i;
const DM_CHANNELS = new Set(['instagram', 'facebook', 'linkedin', 'x', 'whatsapp']);

// ctx: { channel, replied } replied = the business has written back at least once
export function lintCopy(text, { channel = 'email', replied = false } = {}) {
  const t = String(text || ''), out = [];
  const add = (rule, m, msg) => out.push({ rule, match: m ? m[0] : '', message: msg });
  if (DM_CHANNELS.has(channel) && !replied) { const m = t.match(LINK); if (m) add('no_link_first_touch', m, 'No links in a DM until the business replies.'); }
  { const m = t.match(/\bfree\b/i); if (m) add('no_free', m, 'Do not use the word "free".'); }
  { const m = t.match(/\u2014/); if (m) add('no_em_dash', m, 'Use a comma or full stop instead of an em-dash.'); }
  { const m = t.match(PRICE); if (m) add('no_price', m, 'No prices in outreach copy.'); }
  { const m = t.match(VENDORS); if (m) add('no_vendor', m, 'Do not name an AI vendor or model.'); }
  { const m = t.match(METRIC); if (m) add('no_unbacked_metric', m, 'No percentages or multipliers we cannot back up.'); }
  return out;
}
