// ENV-1.3: .env.example stays in step with the code. A variable the code reads must be in the file (or in the short, reasoned allowlist
// below); a variable in the file must still be read; every key an operator must fill in is an active line set to keyyyy.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers.mjs';
import { SECRET_LIKE, realKey } from '../lib/placeholders.js';

const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const example = read('.env.example');

// every .js / .mjs the app or its scripts run (tests and docs excluded)
const files = [path.join(ROOT, 'server.js')];
const SKIP = new Set(['node_modules', 'data', '.git', 'test', 'docs']);
const walk = (d) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { if (!SKIP.has(f.name)) walk(p); } else if (/\.(js|mjs|cjs)$/.test(f.name)) files.push(p); } };
for (const d of ['lib', 'api', 'scripts', 'deploy']) if (fs.existsSync(path.join(ROOT, d))) walk(path.join(ROOT, d));
const code = files.map((f) => fs.readFileSync(f, 'utf8')).join('\n');

// the variables the code reads: process.env.X, process.env['X'] and the env('X') helpers
const READ = /(?:process\.env\.([A-Z][A-Z0-9_]+))|(?:\b(?:env|envv|envOr|getEnv|cfg)\(\s*['"]([A-Z][A-Z0-9_]+)['"])|(?:process\.env\[\s*['"]([A-Z][A-Z0-9_]+)['"]\s*\])/g;
const reads = new Set([...code.matchAll(READ)].map((m) => m[1] || m[2] || m[3]));
const mentioned = (n) => new RegExp('(^|[^A-Z0-9_])' + n + '([^A-Z0-9_]|$)').test(code);

const lines = example.split(/\r?\n/);
const named = new Set(), active = new Map();
for (const l of lines) { const m = /^(#\s*)?([A-Z][A-Z0-9_]+)=(.*)$/.exec(l); if (!m) continue; named.add(m[2]); if (!m[1]) active.set(m[2], m[3].trim()); }

// Read by the code but deliberately not offered to operators. Each group says why; a name here must still be read and must not be in the file.
const NOT_FOR_OPERATORS = {
  'set by the platform (Vercel, Node, the OS), not by an operator': ['VERCEL', 'VERCEL_ENV', 'VERCEL_GIT_COMMIT_SHA', 'VERCEL_REGION', 'NODE_ENV', 'PATH', 'DISPLAY', 'AWS_LAMBDA_FUNCTION_NAME', 'NOW_REGION', 'NODE_TEST_CONTEXT'],
  'test, mock and demo switches': ['AIDENTIFY_ENV_FILE', 'AIDENTIFY_WORKERS', 'APP_URL_RAW', 'AI_MOCK', 'AI_MOCK_DELAY_MS', 'AI_KEY_CHECK', 'CHANNELS_MOCK', 'LEADSRC_STUB', 'OUTREACH_DNS_STUB', 'BROWSER_ALLOW_PRIVATE_FOR_TESTS', 'DEMO_MODE', 'DEMO_USER_EMAIL', 'DEMO_USER_PASSWORD', 'APPROVAL_SITE', 'OBS_LOG', 'SMTP_ALLOW_PRIVATE'],
  'endpoint overrides (tests point these at a local fake; real servers use the provider default)': ['ANTHROPIC_BASE_URL', 'BEDROCK_BASE_URL', 'BEDROCK_CONTROL_URL', 'BEDROCK_IMAGE_REGION', 'GOOGLE_AI_BASE_URL', 'OPENAI_BASE_URL', 'OPENROUTER_BASE_URL', 'XAI_BASE_URL', 'GCAL_API_BASE', 'GMAIL_API_BASE', 'GOOGLE_CALENDAR_BASE_URL', 'GOOGLE_TOKEN_URL', 'GOOGLE_USERINFO_URL', 'LINKEDIN_API_BASE', 'LINKEDIN_AUTH_URL', 'LINKEDIN_TOKEN_URL', 'MSG91_API_BASE', 'SLACK_API_BASE', 'TWILIO_API_BASE', 'WHATSAPP_API_BASE', 'X_API_BASE', 'X_AUTH_URL', 'X_WEB_BASE', 'VERCEL_API_BASE', 'COMPOSIO_MCP_URL', 'COMPOSIO_SITE', 'COMPOSIO_CATALOG_COUNTS', 'COMPOSIO_ACTIONS_', 'COMPOSIO_AUTH_CONFIG_', 'COMPOSIO_TOOLS_'],
  'internal tuning with a good default (timeouts, polling, limits)': ['AGENT_MAX_STEPS', 'AGENT_MEMORY', 'AGENT_PERSONA', 'AGENT_TIER_DEFAULT', 'LLM_DEADLINE_MS', 'LLM_MAX_TOKENS', 'LLM_TEMPERATURE', 'PUBLIC_AI_TIMEOUT_MS', 'CHIEF_FAST', 'SITE_POLL_MS', 'SLACK_HEARTBEAT_MIN', 'SLACK_WATCHDOG_SEC', 'LINKEDIN_POLL_MS', 'LINKEDIN_VERSION', 'LINKEDIN_WAIT_MS', 'X_BROWSER_GAP_MS', 'IMAGE_FALLBACK', 'IMAGE_MODELS', 'IMAGE_HOST_URL', 'BROWSER_DISPLAY', 'BROWSER_KEEP_LOGINS', 'BROWSER_LOCALE', 'BROWSER_SHOW_MS', 'BROWSER_START_URL', 'LOGIN_BROWSER', 'NOVNC_DIR', 'REMOTE_BROWSER_IDLE_MIN', 'REMOTE_BROWSER_MAX_MIN', 'REMOTE_BROWSER_OPENS_PER_HOUR', 'REMOTE_BROWSER_TUNNEL', 'DATA_DIR'],
  'aliases of a variable the file already lists': ['JWT_SECRET', 'GOOGLE_API_KEY', 'AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_SESSION_TOKEN', 'MEDIA_S3_SESSION_TOKEN'],
  'test-only flags used by automated tests, never in production': ['PAYMENTS_TEST', 'SITES_ALLOW_TEST_HOSTS'],
  'maintenance scripts run by hand (npm run ...), not by the server': ['AAAS_APP_PASSWORD', 'BACKUP_KEY', 'PGADMIN_PASSWORD', 'SHOT_DIR', 'SOCIAL_ANALYTICS_DIR', 'SOCIAL_FB_USER', 'SOCIAL_LI_NAME', 'SOCIAL_RETRY_MIN', 'SOCIAL_X_USER'],
};
const allowed = new Map(Object.entries(NOT_FOR_OPERATORS).flatMap(([why, names]) => names.map((n) => [n, why])));

// The keys an operator must fill in before the matching feature works: each is an active line set to keyyyy.
const MUST_FILL = ['OPENROUTER_API_KEY', 'SESSION_SECRET', 'DATABASE_URL', 'ADMIN_PASSWORD', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'COMPOSIO_API_KEY', 'TAVILY_API_KEY', 'VERCEL_TOKEN', 'CRON_SECRET', 'SLACK_BOT_TOKEN', 'SLACK_APP_TOKEN', 'SLACK_OWNER_USER_ID', 'SLACK_ACCOUNT_EMAIL'];

test('every key an operator must fill in is an active line set to keyyyy, and the app reads it', () => {
  for (const k of MUST_FILL) {
    assert.equal(active.get(k), 'keyyyy', `${k} must be an uncommented line set to keyyyy in .env.example`);
    assert.ok(mentioned(k), `${k} is no longer read by the code: remove it here and from MUST_FILL`);
    assert.ok(SECRET_LIKE.test(k), `${k} is not matched by SECRET_LIKE (lib/placeholders.js), so a leftover keyyyy would NOT be cleared at startup`);
  }
});

test('no active line holds a real-looking value: secrets are keyyyy or empty, and a placeholder is never treated as a value', () => {
  for (const [k, v] of active) {
    if (SECRET_LIKE.test(k) && v) assert.equal(realKey(v), false, `${k} must be keyyyy or empty in .env.example`);
  }
  assert.doesNotMatch(example, /sk-or-|sk-ant-|xox[bpa]-|ghp_|github_pat_|AIza[0-9A-Za-z_-]{20}|GOCSPX-/);
});

test('every variable named in .env.example is still read by the code (no stale entries)', () => {
  const stale = [...named].filter((n) => !mentioned(n));
  assert.deepEqual(stale, [], `these are in .env.example but nothing reads them any more: ${stale.join(', ')}`);
});

test('every variable the code reads is in .env.example, or on the reasoned allowlist in this test', () => {
  const missing = [...reads].filter((n) => !named.has(n) && !allowed.has(n)).sort();
  assert.deepEqual(missing, [], `the code reads these but .env.example does not mention them. Add each to .env.example (commented, with a one-line note), or to NOT_FOR_OPERATORS in test/env-example.test.mjs with the reason: ${missing.join(', ')}`);
});

test('the allowlist does not rot: each entry is still read by the code and is not in .env.example', () => {
  const gone = [...allowed.keys()].filter((n) => !mentioned(n));
  assert.deepEqual(gone, [], `no longer read, delete from NOT_FOR_OPERATORS: ${gone.join(', ')}`);
  const listed = [...allowed.keys()].filter((n) => named.has(n));
  assert.deepEqual(listed, [], `already in .env.example, delete from NOT_FOR_OPERATORS: ${listed.join(', ')}`);
});

test('the file explains the keyyyy rule, and CI can copy it as .env', () => {
  assert.match(example, /ending in =keyyyy/);
  assert.match(read('.github/workflows/ci.yml'), /cp \.env\.example \.env/);
});
