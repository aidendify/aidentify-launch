// One tool-calling loop for both AI providers.
//   Anthropic  (ANTHROPIC_API_KEY)  — Messages API with tool_use / tool_result blocks
//   OpenRouter (OPENROUTER_API_KEY) — OpenAI-compatible chat completions with tool_calls
//   Amazon Bedrock (AWS_BEARER_TOKEN_BEDROCK, a Bedrock API key) — the Converse API, any Bedrock model, with tools
// AI_PROVIDER=openrouter tries OpenRouter first; the other provider is the fallback if the first call fails.
import { AsyncLocalStorage } from 'node:async_hooks';
import { obsAi, obs } from './obs.js';
import { noTrailingSlash } from './text.js';
const env = (k, d = '') => (process.env[k] ?? d).toString().trim();
// Per-request AI context (lib/aikeys.js builds it): a customer's own key (BYOK) and the shared-key budget hooks.
//   { byok: { provider, key } | null, check: async () => {} (throws when over a limit), record: (usage) => {} }
// With BYOK only that provider is used (never the platform key as a silent fallback).
const ALS = new AsyncLocalStorage();
let defaultCtx = null;
export const aiScope = (ctx, fn) => ALS.run(ctx, fn);
export const aiCtx = () => ALS.getStore() || defaultCtx;
export function setDefaultAiContext(ctx) { defaultCtx = ctx; }
// ---- METER-3: prompt caching. A caller may build its system prompt as stable prefix + SYSTEM_TAIL + variable tail; the
// stable part is sent with cache_control (Anthropic models, direct or via OpenRouter); other providers get the plain join.
export const SYSTEM_TAIL = '\n\u0000AIDENTIFY_TAIL\u0000\n';
export const sysParts = (system) => { const s = String(system || ''); const i = s.indexOf(SYSTEM_TAIL); return i < 0 ? { stable: s, tail: '' } : { stable: s.slice(0, i), tail: s.slice(i + SYSTEM_TAIL.length) }; };
export const sysText = (system) => { const { stable, tail } = sysParts(system); return tail ? stable + '\n\n' + tail : stable; };
const cacheable = (model) => /(^|\/)claude/i.test(String(model || ''));
export function cachedSystemParts(system, model) {
  const { stable, tail } = sysParts(system);
  if (!stable && !tail) return null;
  if (!cacheable(model)) return null;
  return [...(stable ? [{ type: 'text', text: stable, cache_control: { type: 'ephemeral' } }] : []), ...(tail ? [{ type: 'text', text: tail }] : [])];
}
const byokFor = (p) => { const b = aiCtx()?.byok; return b && b.provider === p ? b.key : ''; };
import { PLACEHOLDER_KEY, realKey } from './placeholders.js';
import { tierModels } from './pricing.js';
export { PLACEHOLDER_KEY, realKey };
const platformKey = (name) => { const v = env(name); return realKey(v) ? v : ''; };
// Hosted credit accounts (lib/credits.js) run OpenRouter on their own sub-key or the platform key, set per request in ctx.orKey.
const keyOf = (p, name) => { const c = aiCtx(); if (c?.byok) return byokFor(p); if (p === 'openrouter' && c?.orKey && realKey(c.orKey)) return c.orKey; return platformKey(name); };
// the customer's chosen model for their own key (empty = provider default from env)
const byokModel = (p) => { const b = aiCtx()?.byok; return b && b.provider === p && b.model ? b.model : ''; };
// Providers. Every value is read at call time, so Settings changes apply live.
// OpenAI-compatible: OpenRouter, OpenAI, xAI Grok, Google Gemini (OpenAI-compatible endpoint), Ollama / any local server.
// Default OpenRouter model when nothing else picks one: Claude Haiku (cheap, capable). Sonnet is no longer the default;
// hosted accounts use Auto mode (lib/router.js) and reach Sonnet only for hard reasoning or when the user picks it.
export const DEFAULT_OPENROUTER_MODEL = 'anthropic/claude-haiku-5.5';
const OAI = {
  openrouter: () => ({ key: keyOf('openrouter', 'OPENROUTER_API_KEY'), base: env('OPENROUTER_BASE_URL') || 'https://openrouter.ai/api/v1', model: byokModel('openrouter') || env('OPENROUTER_MODEL', DEFAULT_OPENROUTER_MODEL), name: 'OpenRouter', extra: { 'HTTP-Referer': env('APP_URL') || 'https://github.com/aidendify/AIdentify', 'X-Title': 'AIdentify' } }),
  openai: () => ({ key: keyOf('openai', 'OPENAI_API_KEY'), base: env('OPENAI_BASE_URL') || 'https://api.openai.com/v1', model: byokModel('openai') || env('OPENAI_MODEL', 'gpt-4o-mini'), name: 'OpenAI', extra: {} }),
  xai: () => ({ key: keyOf('xai', 'XAI_API_KEY'), base: env('XAI_BASE_URL') || 'https://api.x.ai/v1', model: byokModel('xai') || env('XAI_MODEL', 'grok-4.5'), name: 'xAI Grok', extra: {} }),
  google: () => ({ key: keyOf('google', 'GOOGLE_AI_API_KEY'), base: env('GOOGLE_AI_BASE_URL') || 'https://generativelanguage.googleapis.com/v1beta/openai', model: byokModel('google') || env('GOOGLE_AI_MODEL', 'gemini-2.5-flash'), name: 'Google Gemini', extra: {} }),
  ollama: () => ({ key: env('OLLAMA_API_KEY') || 'ollama', base: noTrailingSlash(env('OLLAMA_BASE_URL') || ''), model: env('OLLAMA_MODEL', 'llama3.1'), name: 'Ollama/local', extra: {} }),
};
export const PROVIDERS = ['anthropic', 'openrouter', 'bedrock', 'openai', 'xai', 'google', 'ollama'];
const KEY = { anthropic: 'ANTHROPIC_API_KEY', openrouter: 'OPENROUTER_API_KEY', bedrock: 'AWS_BEARER_TOKEN_BEDROCK', openai: 'OPENAI_API_KEY', xai: 'XAI_API_KEY', google: 'GOOGLE_AI_API_KEY', ollama: 'OLLAMA_BASE_URL' };
// ---- mock provider (tests and staging only) ----
// Needs BOTH AI_PROVIDER=mock and AI_MOCK=on, so a stray AI_PROVIDER value can never switch a real server to canned answers.
// While on, it is the only provider (never falls back to a real, paid one). See mockTurn below.
export const mockOn = () => env('AI_PROVIDER').toLowerCase() === 'mock' && env('AI_MOCK').toLowerCase() === 'on';
export const providerOn = (p) => { if (p === 'mock') return mockOn(); const c = aiCtx(), b = c?.byok; if (b) return b.provider === p && !!b.key; if (p === 'openrouter' && ((c?.orKey && realKey(c.orKey)) || c?.orReady)) return true; return !!platformKey(KEY[p]); };
export const platformAiOn = () => PROVIDERS.some((p) => !!platformKey(KEY[p]));
export const llmReady = () => mockOn() || PROVIDERS.some(providerOn);
export function providerOrder() {
  if (mockOn()) return ['mock']; // AI_PROVIDER goes first; the others (with a key) are fallbacks
  const pick = env('AI_PROVIDER').toLowerCase().replace('grok', 'xai');
  return (PROVIDERS.includes(pick) ? [pick, ...PROVIDERS.filter((p) => p !== pick)] : PROVIDERS).filter(providerOn);
}
// keys an image generator can use (the customer's own key when they have one, else the server's)
export function imageKeys() {
  const b = aiCtx()?.byok, out = {};
  const or = OAI.openrouter(), oa = OAI.openai(), bd = bedrockConfig();
  if ((!b || b.provider === 'openrouter') && or.key) out.openrouter = { key: or.key, base: or.base };
  if ((!b || b.provider === 'openai') && oa.key) out.openai = { key: oa.key, base: oa.base };
  if ((!b || b.provider === 'bedrock') && bd.key) out.bedrock = { key: bd.key, region: bd.region };
  return out;
}
export function providerConfig(p) { if (p === 'bedrock') return bedrockConfig(); return p === 'anthropic' ? { key: keyOf('anthropic', 'ANTHROPIC_API_KEY'), base: env('ANTHROPIC_BASE_URL') || 'https://api.anthropic.com', model: byokModel('anthropic') || env('ANTHROPIC_MODEL', 'claude-sonnet-4-5'), name: 'Anthropic' } : OAI[p](); }

class LlmError extends Error { constructor(m, status, code) { super(m); this.status = status; if (code) this.code = code; } }
// Time limits. Serverless hosts stop a request at maxDuration (300 s on this Vercel project, Fluid Compute), so there
// one AI call gets at most 90 s and the whole request's AI work must finish 240 s after the request started
// (LLM_DEADLINE_MS); past that the call fails cleanly with 504 ai_timeout instead of the host killing the request.
// Local servers keep 180 s per call and no whole-request deadline. Env overrides still win.
const HOSTED = !!process.env.VERCEL;
const turnCap = () => Math.max(5000, Number(env('LLM_TIMEOUT_MS', HOSTED ? '90000' : '180000')) || 180000);
const deadlineMs = () => Number(env('LLM_DEADLINE_MS', HOSTED ? '240000' : '0')) || 0;
const deadline = () => { const d = deadlineMs(); return d > 0 ? (obs()?.t0 || Date.now()) + d : Infinity; };
// Hosted defaults and the live caps, for tests and diagnostics. Env overrides are reflected.
export function timeBudget() {
  return { hosted: HOSTED, timeoutMs: turnCap(), deadlineMs: deadlineMs(), wrapReserveMs: wrapReserveMs() };
}
const turnMs = () => { const left = deadline() - Date.now(); if (left < 3000) throw new LlmError('The AI ran out of time for this request.', 504, 'ai_timeout'); return Math.min(turnCap(), left); };
const asTimeout = (e) => (e && (e.name === 'TimeoutError' || e.name === 'AbortError') ? new LlmError('The AI took too long to answer.', 504, 'ai_timeout') : e);
const maxTok = () => Math.min(32000, Math.max(256, Number(env('LLM_MAX_TOKENS', '2000')) || 2000));
const temp = () => { const t = env('LLM_TEMPERATURE'); return t === '' || !Number.isFinite(Number(t)) ? {} : { temperature: Number(t) }; };

// ---- usage, cost and the spending cap (hooks set by lib/usage.js) ----
let usageSink = null, spendGuard = null;
export function setUsageHooks({ sink, guard }) { usageSink = sink; spendGuard = guard; }
const note = (u) => {
  try { obsAi(u); } catch { /* logging never breaks a call */ }
  const c = aiCtx();
  if (c?.byok) u = { ...u, byok: true };
  if (usageSink && !u.byok) { try { usageSink(u); } catch { /* never break a call */ } } // the server's own spend only
  if (c?.record) { try { c.record(u); } catch { /* never break a call */ } }
};
// For paid lookups made outside complete()/turn (web search fallback): charged to the same user, like any AI call.
export const noteUsage = (u) => note(u);
const checkCtx = async () => { const c = aiCtx(); if (c?.check) await c.check(); };

async function anthropicTurn(system, msgs, tools, model, meta = {}) {
  const m = (model && /^claude/.test(model) ? model : '') || byokModel('anthropic') || env('ANTHROPIC_MODEL', 'claude-sonnet-4-5');
  const r = await fetch((env('ANTHROPIC_BASE_URL') || 'https://api.anthropic.com') + '/v1/messages', {
    method: 'POST', signal: AbortSignal.timeout(turnMs()),
    headers: { 'content-type': 'application/json', 'x-api-key': keyOf('anthropic', 'ANTHROPIC_API_KEY'), 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: m, max_tokens: meta.max || maxTok(), ...temp(), ...(system ? { system: cachedSystemParts(system, m) || sysText(system) } : {}), messages: msgs,
      ...(tools.length ? { tools: tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.schema })) } : {}) }),
  });
  if (!r.ok) throw new LlmError('Anthropic ' + r.status + ': ' + (await r.text()).slice(0, 200), r.status);
  const d = await r.json(), content = d.content || [];
  note({ provider: 'anthropic', model: d.model || m, in: (d.usage?.input_tokens || 0) + (d.usage?.cache_read_input_tokens || 0) + (d.usage?.cache_creation_input_tokens || 0), out: d.usage?.output_tokens || 0, cached: d.usage?.cache_read_input_tokens || 0, cacheWrite: d.usage?.cache_creation_input_tokens || 0, cost: null, agent: meta.agent, cls: meta.cls });
  return { content, text: content.filter((b) => b.type === 'text').map((b) => b.text).join(''), truncated: d.stop_reason === 'max_tokens',
    calls: content.filter((b) => b.type === 'tool_use').map((b) => ({ id: b.id, name: b.name, input: b.input || {} })) };
}
async function openrouterTurn(system, msgs, tools, prov = 'openrouter', model = '', meta = {}) {
  const P = OAI[prov]();
  if (model && (prov === 'openrouter' ? model.includes('/') : (prov === 'ollama' || !model.includes('/')))) P.model = model; // per-agent model (OpenRouter ids look like vendor/model)
  if (!P.base) throw new LlmError(P.name + ': no base URL set', 400);
  const r = await fetch(P.base + '/chat/completions', {
    method: 'POST', signal: AbortSignal.timeout(turnMs()),
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + P.key, ...P.extra },
    body: JSON.stringify({ model: P.model, max_tokens: meta.max || maxTok(), ...temp(), messages: [...(system ? [{ role: 'system', content: (prov === 'openrouter' && cachedSystemParts(system, P.model)) || sysText(system) }] : []), ...msgs],
      ...(prov === 'openrouter' ? { usage: { include: true } } : {}),
      ...(tools.length ? { tools: tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.schema } })) } : {}) }),
  });
  if (!r.ok) throw new LlmError(P.name + ' ' + r.status + ': ' + (await r.text()).slice(0, 200), r.status);
  const d = await r.json(), m = d.choices?.[0]?.message;
  note({ provider: prov, model: d.model || P.model, in: d.usage?.prompt_tokens || 0, out: d.usage?.completion_tokens || 0, cached: d.usage?.prompt_tokens_details?.cached_tokens || 0, cacheWrite: d.usage?.prompt_tokens_details?.cache_write_tokens || 0, cost: typeof d.usage?.cost === 'number' ? d.usage.cost : null, agent: meta.agent, cls: meta.cls });
  if (!m) throw new LlmError(P.name + ' returned no message');
  const calls = (m.tool_calls || []).map((c) => { let input = {}; try { input = JSON.parse(c.function?.arguments || '{}'); } catch {} return { id: c.id, name: c.function?.name, input }; });
  // finish_reason 'length' = the model hit max_tokens. Models that think first spend part of that budget on reasoning, which can leave only a few words of the answer.
  return { message: m, text: typeof m.content === 'string' ? m.content : '', calls, truncated: d.choices?.[0]?.finish_reason === 'length' };
}
// ---- Amazon Bedrock (Converse API with a Bedrock API key) ----
// The key goes in "Authorization: Bearer". The region comes from the customer's saved key, BEDROCK_REGION / AWS_REGION, or a
// short-term key itself (it carries its region). The loop keeps OpenAI-style messages; they are converted here, so tools,
// approvals and fallbacks work exactly as with the other providers.
export const BEDROCK_DEFAULT_MODEL = 'global.anthropic.claude-sonnet-4-5-20250929-v1:0';
export function bedrockKeyRegion(key) { // short-term keys are "bedrock-api-key-" + base64(presigned URL with X-Amz-Credential=…/<region>/bedrock/…)
  const k = String(key || '');
  if (!k.startsWith('bedrock-api-key-')) return '';
  try { const u = Buffer.from(k.slice(16), 'base64').toString('utf8'); const m = decodeURIComponent(u).match(/X-Amz-Credential=[^&]*?\/\d{8}\/([a-z]{2}(?:-gov)?-[a-z]+-\d)\/bedrock\//); return m ? m[1] : ''; } catch { return ''; }
}
export const bedrockRegionOk = (r) => /^[a-z]{2}(-gov)?-[a-z]+-\d$/.test(String(r || ''));
function bedrockConfig() {
  const b = aiCtx()?.byok, own = b && b.provider === 'bedrock';
  const key = keyOf('bedrock', 'AWS_BEARER_TOKEN_BEDROCK');
  const region = (own && bedrockRegionOk(b.region) && b.region) || bedrockKeyRegion(key) || env('BEDROCK_REGION') || env('AWS_REGION') || 'us-east-1';
  return { key, region, base: env('BEDROCK_BASE_URL') || `https://bedrock-runtime.${region}.amazonaws.com`, model: byokModel('bedrock') || env('BEDROCK_MODEL', BEDROCK_DEFAULT_MODEL), name: 'Amazon Bedrock' };
}
const isBedrockId = (m) => /^([a-z]+\.)?[a-z0-9-]+\.[a-z0-9.:-]+$/i.test(m) && !m.includes('/') || /^arn:aws/.test(m);
// OpenAI-style transcript → Converse messages. Converse needs alternating roles, no empty text, and tool results as
// toolResult blocks in a user turn. Without tools on this call (the wrap-up), earlier tool steps become plain text.
export function toConverse(msgs, withTools) {
  const out = [];
  const push = (role, blocks) => { blocks = blocks.filter(Boolean); if (!blocks.length) return; const last = out[out.length - 1]; if (last && last.role === role) last.content.push(...blocks); else out.push({ role, content: blocks }); };
  const txt = (t) => (String(t || '').trim() ? { text: String(t) } : null);
  for (const m of msgs) {
    if (m.role === 'tool') {
      push('user', [withTools ? { toolResult: { toolUseId: m.tool_call_id, content: [{ text: String(m.content || '(empty)') }] } } : txt('Result of an earlier step:\n' + m.content)]);
    } else if (m.role === 'assistant') {
      const calls = (m.tool_calls || []).map((c) => { let input = {}; try { input = JSON.parse(c.function?.arguments || '{}'); } catch {} return withTools ? { toolUse: { toolUseId: c.id, name: c.function?.name, input } } : txt(`(I used ${c.function?.name} with ${JSON.stringify(input).slice(0, 600)})`); });
      push('assistant', [txt(typeof m.content === 'string' ? m.content : textOf(m.content)), ...calls]);
    } else push('user', [txt(typeof m.content === 'string' ? m.content : textOf(m.content))]);
  }
  while (out.length && out[0].role !== 'user') out.shift();
  if (!out.length) out.push({ role: 'user', content: [{ text: 'Hello' }] });
  return out;
}
async function bedrockTurn(system, msgs, tools, model = '', meta = {}) {
  const P = bedrockConfig();
  if (model && isBedrockId(model)) P.model = model; // a per-agent Bedrock model id
  if (!P.key) throw new LlmError('Amazon Bedrock: no API key set', 400);
  const r = await fetch(`${P.base}/model/${encodeURIComponent(P.model)}/converse`, {
    method: 'POST', signal: AbortSignal.timeout(turnMs()),
    headers: { 'content-type': 'application/json', accept: 'application/json', authorization: 'Bearer ' + P.key },
    body: JSON.stringify({
      messages: toConverse(msgs, tools.length > 0), ...(system ? { system: [{ text: sysText(system) }] } : {}),
      inferenceConfig: { maxTokens: meta.max || maxTok(), ...temp() },
      ...(tools.length ? { toolConfig: { tools: tools.map((t) => ({ toolSpec: { name: t.name, description: String(t.description || t.name).slice(0, 1000), inputSchema: { json: t.schema || { type: 'object', properties: {} } } } })) } } : {}),
    }),
  });
  if (!r.ok) {
    const body = (await r.text()).slice(0, 300);
    let msg = body; try { msg = JSON.parse(body).message || body; } catch { /* plain text */ }
    throw new LlmError(`Amazon Bedrock ${r.status} (${P.region}, ${P.model}): ${msg}`, r.status);
  }
  const d = await r.json(), blocks = d.output?.message?.content || [];
  note({ provider: 'bedrock', model: P.model, in: d.usage?.inputTokens || 0, out: d.usage?.outputTokens || 0, cost: null, agent: meta.agent, cls: meta.cls });
  const text = blocks.filter((b) => typeof b.text === 'string').map((b) => b.text).join('');
  const calls = blocks.filter((b) => b.toolUse).map((b) => ({ id: b.toolUse.toolUseId, name: b.toolUse.name, input: b.toolUse.input || {} }));
  // handed back in OpenAI shape, so the loop treats Bedrock like the other OpenAI-style providers
  const message = { role: 'assistant', content: text, ...(calls.length ? { tool_calls: calls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.input) } })) } : {}) };
  return { message, text, calls, truncated: d.stopReason === 'max_tokens' };
}
// Deterministic canned answers with fake usage. Directives in the latest user message let tests drive tools:
//   [[mock:tool_name {"json":"input"}]]   → the first turn calls that tool (several directives = several calls)
// BYOK keys containing "nocredit" answer 402, keys containing "badkey" answer 401 (to test clean BYOK errors).
export const MOCK_PRICE = { in: 0.1 / 1e6, out: 0.4 / 1e6 };
const fnv = (s) => { let h = 0x811c9dc5; for (const c of String(s)) { h ^= c.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(16).padStart(8, '0'); };
const textOf = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((b) => (typeof b === 'string' ? b : b.text || b.content || '')).join(' ') : '');
export async function mockTurn(system, msgs, tools, meta = {}) {
  const b = aiCtx()?.byok;
  if (b && /nocredit/.test(b.key)) throw new LlmError('Mock 402: insufficient credits', 402);
  if (b && /badkey/.test(b.key)) throw new LlmError('Mock 401: invalid key', 401);
  const delay = Number(env('AI_MOCK_DELAY_MS', '0')) || 0;
  if (delay > 0) { const ms = turnMs(); await new Promise((r) => setTimeout(r, Math.min(delay, ms, 60000))); if (delay > ms) { const e = new Error('mock timeout'); e.name = 'TimeoutError'; throw e; } }
  const last = msgs[msgs.length - 1] || {}, afterTools = last.role === 'tool' || (Array.isArray(last.content) && last.content.some((x) => x && x.type === 'tool_result'));
  const userText = textOf([...msgs].reverse().find((m) => m.role === 'user' && !(Array.isArray(m.content) && m.content.some((x) => x && x.type === 'tool_result')))?.content);
  if (!afterTools && String(system || '').includes('AIDENTIFY_WORKFLOW_JSON')) {
    const { mockWorkflowJson } = await import('./workflows.js');
    const text = mockWorkflowJson(userText);
    const inTok = Math.ceil((String(system || '').length + userText.length) / 4);
    note({ provider: 'mock', model: 'mock-1', in: inTok, out: Math.ceil(text.length / 4), cost: inTok * MOCK_PRICE.in + Math.ceil(text.length / 4) * MOCK_PRICE.out, agent: meta.agent, cls: meta.cls, mock: true });
    return { message: { role: 'assistant', content: text }, text, calls: [] };
  }
  if (!afterTools && (String(system || '').includes('AIDENTIFY_SITE_JSON') || userText.includes('AIDENTIFY_SITE_JSON'))) {
    const { mockSiteJson } = await import('./launch/generate.js');
    const text = mockSiteJson(userText);
    const inTok = Math.ceil((String(system || '').length + userText.length) / 4);
    note({ provider: 'mock', model: 'mock-1', in: inTok, out: Math.ceil(text.length / 4), cost: inTok * MOCK_PRICE.in + Math.ceil(text.length / 4) * MOCK_PRICE.out, agent: meta.agent, mock: true });
    return { message: { role: 'assistant', content: text }, text, calls: [] };
  }
  if (!afterTools && (String(system || '').includes('AIDENTIFY_SITECHAT_JSON') || userText.includes('AIDENTIFY_SITECHAT_JSON'))) {
    const { mockSiteChatJson } = await import('./sitechat.js');
    const text = mockSiteChatJson(userText);
    const inTok = Math.ceil((String(system || '').length + userText.length) / 4);
    note({ provider: 'mock', model: 'mock-1', in: inTok, out: Math.ceil(text.length / 4), cost: inTok * MOCK_PRICE.in + Math.ceil(text.length / 4) * MOCK_PRICE.out, agent: meta.agent, cls: meta.cls, mock: true });
    return { message: { role: 'assistant', content: text }, text, calls: [] };
  }
  if (!afterTools && String(system || '').includes('AIDENTIFY_FRONTDESK_JSON')) {
    const { mockFrontDeskJson } = await import('./frontdesk.js');
    const text = mockFrontDeskJson(userText);
    const inTok = Math.ceil((String(system || '').length + userText.length) / 4);
    note({ provider: 'mock', model: 'mock-1', in: inTok, out: Math.ceil(text.length / 4), cost: inTok * MOCK_PRICE.in + Math.ceil(text.length / 4) * MOCK_PRICE.out, agent: meta.agent, cls: meta.cls, mock: true });
    return { message: { role: 'assistant', content: text }, text, calls: [] };
  }
  const calls = [];
  if (!afterTools && tools.length) for (const m of userText.matchAll(/\[\[mock:([A-Za-z0-9_]+)\s*(\{[\s\S]*?\})?\]\]/g)) {
    if (!tools.some((t) => t.name === m[1])) continue;
    let input = {}; try { input = JSON.parse(m[2] || '{}'); } catch { /* bad json → empty input */ }
    calls.push({ id: 'mock_' + fnv(m[0] + calls.length), name: m[1], input });
  }
  const inTok = Math.ceil((String(system || '').length + msgs.reduce((n, m) => n + textOf(m.content).length, 0)) / 4), outTok = calls.length ? 20 : 60;
  const tail = afterTools ? ' Tool results: ' + msgs.filter((m) => m.role === 'tool').map((m) => textOf(m.content).slice(0, 160)).join(' | ') : '';
  const text = calls.length ? '' : `[mock ${fnv(userText)}] Here is a draft for: ${userText.replace(/\[\[mock:[\s\S]*?\]\]/g, '').replace(/\s+/g, ' ').trim().slice(0, 140)}.${tail}`;
  note({ provider: 'mock', model: 'mock-1', in: inTok, out: outTok, cost: inTok * MOCK_PRICE.in + outTok * MOCK_PRICE.out, agent: meta.agent, cls: meta.cls, mock: true });
  const tc = calls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.input) } }));
  return { message: { role: 'assistant', content: text, ...(tc.length ? { tool_calls: tc } : {}) }, text, calls };
}
const turnFor = async (...a) => { try { return await turnFor0(...a); } catch (e) { throw asTimeout(e); } };
const turnFor0 = async (provider, system, msgs, tools, model, meta) => { await checkCtx(); if (!meta.max && aiCtx()?.maxTokens) meta = { ...meta, max: aiCtx().maxTokens }; if (provider === 'mock') { if (!mockOn()) throw new LlmError('mock provider is off', 503); return mockTurn(sysText(system), msgs, tools, meta); } return provider === 'anthropic' ? anthropicTurn(system, msgs, tools, model, meta) : provider === 'bedrock' ? bedrockTurn(system, msgs, tools, model, meta) : openrouterTurn(system, msgs, tools, provider, model, meta); };

// Which model a run uses: the agent's own model, else the tier model from Settings (AI_MODEL_CHEAP / AI_MODEL_STRONG),
// else the provider default. "provider:model" pins a provider.
export function resolveModel({ agentModel = '', tier = '' } = {}) {
  if (agentModel) return agentModel;
  if (aiCtx()?.byok?.model) return ''; // a customer's own key + chosen model beats the server's tier defaults
  const t = tier || env('AGENT_TIER_DEFAULT', 'cheap');
  return (t === 'strong' && env('AI_MODEL_STRONG')) || env('AI_MODEL_CHEAP') || '';
}
const split = (m) => { const x = String(m || '').match(/^(anthropic|openrouter|bedrock|openai|xai|google|ollama):(.+)$/); return x ? { provider: x[1], model: x[2] } : { provider: '', model: String(m || '') }; };
// Attempt plan: [{provider, model}] = the main model on the first provider (or its pinned provider), then Settings
// fallbacks, then every other provider with its default model (the old behaviour).
export function attemptPlan(model) {
  if (mockOn()) return [{ provider: 'mock', model: 'mock-1' }];
  const avail = providerOrder(), main = split(model), plan = [];
  const add = (p, m) => { if (providerOn(p) && !plan.some((x) => x.provider === p && x.model === m)) plan.push({ provider: p, model: m }); };
  if (main.provider) add(main.provider, main.model); else if (avail[0]) add(avail[0], main.model);
  for (const line of env('AI_FALLBACKS').split(/\n|,/).map((s) => s.trim()).filter(Boolean)) { const f = split(line); if (f.provider) add(f.provider, f.model); }
  for (const p of avail) add(p, main.provider ? '' : main.model);
  return plan;
}

// Some models write tool calls as text (e.g. <｜DSML｜tool_calls>…, <tool_call>…). Strip that so it never reaches a user.
export function stripToolText(t) {
  return String(t || '')
    .replace(/<[｜|]DSML[｜|]tool_calls>[\s\S]*?(<\/[｜|]DSML[｜|]tool_calls>|$)/g, '')
    .replace(/<tool_call>[\s\S]*?(<\/tool_call>|$)/g, '')
    .replace(/<[｜|]tool[▁_]calls[▁_]begin[｜|]>[\s\S]*?(<[｜|]tool[▁_]calls[▁_]end[｜|]>|$)/g, '')
    .trim();
}
const WRAP_UP = 'Step limit reached. Do not call any tools. Using only what you already found above, write your final answer now: the finished deliverable, clearly marking anything unknown or not checked.';
const TIME_WRAP_UP = 'Time budget is nearly up; do not call more tools. Give a concise, helpful answer based on what you found so far and suggest the next step.';
// Keep this much of the request deadline for one final tool-free answer after at least one tool round.
const wrapReserveMs = () => Math.max(3000, Number(env('LLM_WRAP_RESERVE_MS', '20000')) || 20000);
const remainingMs = () => deadline() - Date.now();
function toolNotes(msgs) {
  const bits = [];
  for (const m of msgs || []) {
    if (m.role === 'tool') bits.push(String(m.content || ''));
    else if (m.role === 'user' && Array.isArray(m.content)) {
      for (const c of m.content) if (c && c.type === 'tool_result') bits.push(typeof c.content === 'string' ? c.content : textOf(c.content));
    }
  }
  return bits.map((b) => b.replace(/\s+/g, ' ').trim()).filter(Boolean);
}
function partialSummary(msgs, text) {
  const found = [];
  if (text && String(text).trim()) found.push(String(text).trim());
  for (const b of toolNotes(msgs)) if (!found.includes(b)) found.push(b);
  if (!found.length) return 'I ran out of time before finishing. Please try again, or split this into smaller steps.';
  return 'I ran out of time before finishing, so here is what I found so far:\n\n' + found.slice(0, 8).map((b) => '- ' + b.slice(0, 400)).join('\n') + '\n\nAsk me to continue from here, or split this into smaller steps.';
}

// history: [{role:'user'|'assistant', text}]  →  provider transcript
function seed(provider, history) {
  const h = history.filter((m) => m.text && m.text.trim());
  // both APIs want the conversation to start with the user
  while (h.length && h[0].role !== 'user') h.shift();
  return h.map((m) => ({ role: m.role, content: m.text }));
}

// Auto mode: a hosted credit account's context carries route(req) → { cls, plan } (lib/router.js planFor). Customers on
// their own key (BYOK) and the mock provider keep the old attempt plan.
const CREDIT_STOP = new Set(['no_credits', 'ai_paused', 'monthly_cap']);
// METER-3: an action run through runAgentAction carries tier fast|smart → its model then its fallback (lib/pricing.js),
// on OpenRouter when that is set up; anything else (own key, mock, no OpenRouter) keeps the old plan.
export function tierPlan(tier = aiCtx()?.tier) {
  const c = aiCtx();
  if (!tier || tier === 'none' || c?.byok || mockOn() || !providerOn('openrouter')) return null;
  return { cls: tier, plan: tierModels(tier).filter(Boolean).map((model) => ({ provider: 'openrouter', model })) };
}
async function routedPlan(req) {
  const c = aiCtx();
  const t = tierPlan();
  if (t) return t;
  if (!c || typeof c.route !== 'function' || c.byok || mockOn()) return null;
  const r = await c.route(req);
  return r && Array.isArray(r.plan) && r.plan.length ? r : null;
}
// image URLs (https or data:) for vision requests, as OpenAI-style content parts
const withImages = (text, images) => (images && images.length ? [{ type: 'text', text }, ...images.slice(0, 8).map((url) => ({ type: 'image_url', image_url: { url: String(url) } }))] : text);

// Runs the model with tools until it answers or hits maxSteps.
// exec(name, input) → string (tool result shown to the model). stop() → true ends the loop after the current step.
// model: optional per-agent model id; providers that can't serve it use their default from .env
export async function runWithTools({ system, history, tools, exec, maxSteps = 6, stop = () => false, model = '', meta = {} }) {
  const routed = await routedPlan({ system, messages: history.map((m) => ({ role: m.role, content: m.text })), tools, meta });
  if (routed) meta = { ...meta, cls: routed.cls };
  const plan = routed ? routed.plan : attemptPlan(model);
  if (!plan.length) throw new LlmError('no_key', 503);
  if (spendGuard && !aiCtx()?.byok) spendGuard(); // throws when the monthly cap is reached and the action is block
  let lastErr;
  for (const { provider, model: pm } of plan) {
    const model = pm;
    const msgs = seed(provider, history);
    let text = '';
    let toolRounds = 0;
    let timeWrap = false;
    const partial = () => ({ text: partialSummary(msgs, text), provider, model, wrapped: true, partial: true });
    try {
      for (let step = 0; step < maxSteps; step++) {
        // After at least one tool round, if the remaining deadline is inside the wrap-up reserve,
        // stop calling more tools and ask for a final answer from what we already have.
        if (toolRounds > 0 && Number.isFinite(remainingMs()) && remainingMs() < wrapReserveMs()) { timeWrap = true; break; }
        let turn;
        try {
          turn = await turnFor(provider, system, msgs, tools, model, meta);
        } catch (e) {
          if (e && e.code === 'ai_timeout' && toolRounds > 0) return partial();
          throw e;
        }
        const clean = stripToolText(turn.text);
        text = clean || text;
        if (!turn.calls.length && clean) return { text: clean, provider, model };
        if (!turn.calls.length) break; // only tool-call text, nothing usable: wrap up below
        // several tool calls in one turn (e.g. ask two agents) run at the same time
        const results = await Promise.all(turn.calls.map(async (c) => {
          let out;
          try { out = await exec(c.name, c.input || {}); } catch (e) { out = 'Tool error: ' + e.message; }
          return { id: c.id, out: typeof out === 'string' ? out : JSON.stringify(out) };
        }));
        if (provider === 'anthropic') {
          msgs.push({ role: 'assistant', content: turn.content });
          msgs.push({ role: 'user', content: results.map((r) => ({ type: 'tool_result', tool_use_id: r.id, content: r.out.slice(0, 12000) })) });
        } else {
          msgs.push({ role: 'assistant', content: turn.message.content || '', tool_calls: turn.message.tool_calls });
          for (const r of results) msgs.push({ role: 'tool', tool_call_id: r.id, content: r.out.slice(0, 12000) });
        }
        toolRounds++;
        if (stop()) return { text: clean || text, provider, stopped: true };
      }
      // Step limit hit, the model only wrote tool-call text, or the time budget is nearly up:
      // one last call with no tools, asking for the final answer.
      if (timeWrap && remainingMs() < 3000) return partial();
      const note = timeWrap ? TIME_WRAP_UP : WRAP_UP;
      if (provider === 'anthropic') {
        const lastMsg = msgs[msgs.length - 1];
        if (lastMsg && lastMsg.role === 'user' && Array.isArray(lastMsg.content)) lastMsg.content.push({ type: 'text', text: note });
        else msgs.push({ role: 'user', content: note });
      } else msgs.push({ role: 'user', content: note });
      try {
        const fin = await turnFor(provider, system, msgs, [], model, meta);
        const finText = stripToolText(fin.text);
        if (finText) return { text: finText, provider, wrapped: true, ...(timeWrap ? { partial: true } : {}) };
        if (timeWrap || toolRounds > 0) return { text: text || partialSummary(msgs, text), provider, wrapped: true, ...(timeWrap ? { partial: true } : {}) };
        return { text: text || 'I ran out of steps before finishing. Please run this again or narrow it down.', provider, wrapped: true };
      } catch (e) {
        if (e && e.code === 'ai_timeout' && toolRounds > 0) return partial();
        throw e;
      }
    } catch (e) {
      lastErr = e; console.error('LLM', provider, e.message);
      if (e.code === 'ai_timeout' || CREDIT_STOP.has(e.code)) throw e; // out of time / out of credit: another model can't help
      if (msgs.length > seed(provider, history).length) throw e; // tools already ran: don't replay them on the other provider
    }
  }
  throw lastErr || new LlmError('upstream', 502);
}

// One plain completion (no tools) with the same providers, fallbacks, usage tracking and cap. Used by /api/ai.
export async function complete(prompt, { max = 1500, model = '', meta = {}, images = [] } = {}) {
  const routed = await routedPlan({ prompt, images, meta });
  if (routed) meta = { ...meta, cls: routed.cls };
  const plan = routed ? routed.plan : attemptPlan(model || resolveModel({}));
  if (!plan.length) throw new LlmError('no_key', 503);
  if (spendGuard && !aiCtx()?.byok) spendGuard();
  let last; const failed = [];
  for (const { provider, model: m } of plan) {
    try {
      const msgs = [{ role: 'user', content: provider === 'anthropic' || provider === 'bedrock' ? prompt : withImages(prompt, images) }];
      let t = await turnFor(provider, '', msgs, [], m, { ...meta, max });
      // Cut off by the token limit (a thinking model can use most of a small limit before it writes): ask again once with a bigger limit instead of handing back half a sentence.
      if (t.truncated && Math.min(6000, max * 4) > max) t = await turnFor(provider, '', msgs, [], m, { ...meta, max: Math.min(6000, max * 4) });
      return { text: stripToolText(t.text), provider, model: m, failed, ...(t.truncated ? { truncated: true } : {}), ...(routed ? { cls: routed.cls } : {}) };
    }
    catch (e) { last = e; failed.push(`${provider}${m ? ':' + m : ''}`); console.error('LLM', provider, e.message); if (e.code === 'ai_timeout' || CREDIT_STOP.has(e.code)) break; }
  }
  throw last || new LlmError('upstream', 502);
}
export { LlmError };
