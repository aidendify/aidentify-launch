// Connectors: real sign-in with each provider's official OAuth page, or an API key for services without OAuth.
// Tokens and keys are encrypted (AES-256-GCM, key derived from SESSION_SECRET) and stored server-side under
// "as_conn:<email>". They are never sent to the browser, not even to admins.
//
// Each provider needs an app registered with that company. Put its credentials in .env:
//   <GROUP>_CLIENT_ID and <GROUP>_CLIENT_SECRET   (e.g. GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET)
// and register this redirect URL in the provider's console:
//   <APP_URL>/api/connectors/callback
import crypto from 'node:crypto';
import { reach } from './tenancy.js';
import { composioOn, TOOLKIT, composioLink, composioConfirm, composioDelete, isCx, composioToolkits, prettyToolkit, toolkitOf, composioApps, composioAppInfo, connectorIdFor, INSTANT , NO_SHARED_MSG } from './composio.js';
import { accountModeOn, accountSignedIn, accountSignIn, accountFinish, accountSignOut, accountConnected, accountConnect, accountIsConnected, accountDisconnect, refreshAccount } from './composio-account.js';
import { publicCatalog, publicAppInfo } from './composio-catalog.js';
import { noTrailingSlash, isEmail } from './text.js';

const env = (k) => (process.env[k] ?? '').toString().trim();
const trimTrailingSlashes = (url) => { while (url.endsWith('/')) url = url.slice(0, -1); return url; };
export const liApi = () => trimTrailingSlashes(env('LINKEDIN_API_BASE') || 'https://api.linkedin.com');
export const xApi = () => trimTrailingSlashes(env('X_API_BASE') || 'https://api.x.com');

// group → OAuth endpoints. {sub} is replaced by the customer's store / subdomain where a service needs one.
const GROUPS = {
  GOOGLE: { auth: 'https://accounts.google.com/o/oauth2/v2/auth', token: 'https://oauth2.googleapis.com/token', extra: { access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true' }, base: 'openid email' },
  MICROSOFT: { auth: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize', token: 'https://login.microsoftonline.com/common/oauth2/v2.0/token', base: 'openid email offline_access User.Read' },
  GITHUB: { auth: 'https://github.com/login/oauth/authorize', token: 'https://github.com/login/oauth/access_token' },
  SLACK: { auth: 'https://slack.com/oauth/v2/authorize', token: 'https://slack.com/api/oauth.v2.access', scopeParam: 'user_scope' },
  NOTION: { auth: 'https://api.notion.com/v1/oauth/authorize', token: 'https://api.notion.com/v1/oauth/token', extra: { owner: 'user' }, basic: true, json: true },
  DROPBOX: { auth: 'https://www.dropbox.com/oauth2/authorize', token: 'https://api.dropboxapi.com/oauth2/token', extra: { token_access_type: 'offline' } },
  BOX: { auth: 'https://account.box.com/api/oauth2/authorize', token: 'https://api.box.com/oauth2/token' },
  ZOOM: { auth: 'https://zoom.us/oauth/authorize', token: 'https://zoom.us/oauth/token', basic: true },
  HUBSPOT: { auth: 'https://app.hubspot.com/oauth/authorize', token: 'https://api.hubapi.com/oauth/v1/token' },
  SALESFORCE: { auth: 'https://login.salesforce.com/services/oauth2/authorize', token: 'https://login.salesforce.com/services/oauth2/token' },
  ASANA: { auth: 'https://app.asana.com/-/oauth_authorize', token: 'https://app.asana.com/-/oauth_token' },
  ATLASSIAN: { auth: 'https://auth.atlassian.com/authorize', token: 'https://auth.atlassian.com/oauth/token', extra: { audience: 'api.atlassian.com', prompt: 'consent' }, json: true },
  LINEAR: { auth: 'https://linear.app/oauth/authorize', token: 'https://api.linear.app/oauth/token', scopeSep: ',' },
  FIGMA: { auth: 'https://www.figma.com/oauth', token: 'https://api.figma.com/v1/oauth/token', basic: true },
  CANVA: { auth: 'https://www.canva.com/api/oauth/authorize', token: 'https://api.canva.com/rest/v1/oauth/token', basic: true, pkce: true },
  CALENDLY: { auth: 'https://auth.calendly.com/oauth/authorize', token: 'https://auth.calendly.com/oauth/token' },
  AIRTABLE: { auth: 'https://airtable.com/oauth2/v1/authorize', token: 'https://airtable.com/oauth2/v1/token', basic: true, pkce: true },
  // X (Twitter) with the owner's own X app: X_CLIENT_ID / X_CLIENT_SECRET (OAuth 2.0, confidential client, PKCE)
  X: { get auth() { return env('X_AUTH_URL') || 'https://x.com/i/oauth2/authorize'; }, get token() { return xApi() + '/2/oauth2/token'; }, basic: true, pkce: true },
  // LinkedIn with the owner's own LinkedIn app: LINKEDIN_CLIENT_ID / LINKEDIN_CLIENT_SECRET (products: Share on LinkedIn + Sign In with OpenID Connect)
  LINKEDIN: { get auth() { return env('LINKEDIN_AUTH_URL') || 'https://www.linkedin.com/oauth/v2/authorization'; }, get token() { return env('LINKEDIN_TOKEN_URL') || 'https://www.linkedin.com/oauth/v2/accessToken'; } },
  INTUIT: { auth: 'https://appcenter.intuit.com/connect/oauth2', token: 'https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer', basic: true },
  MAILCHIMP: { auth: 'https://login.mailchimp.com/oauth2/authorize', token: 'https://login.mailchimp.com/oauth2/token' },
  XERO: { auth: 'https://login.xero.com/identity/connect/authorize', token: 'https://identity.xero.com/connect/token', basic: true },
  DOCUSIGN: { auth: 'https://account.docusign.com/oauth/auth', token: 'https://account.docusign.com/oauth/token', basic: true },
  ZENDESK: { auth: 'https://{sub}.zendesk.com/oauth/authorizations/new', token: 'https://{sub}.zendesk.com/oauth/tokens', sub: 'Zendesk subdomain', subRe: /^[a-z0-9][a-z0-9-]{0,62}$/ },
  SHOPIFY: { auth: 'https://{sub}.myshopify.com/admin/oauth/authorize', token: 'https://{sub}.myshopify.com/admin/oauth/access_token', sub: 'Store name', subRe: /^[a-z0-9][a-z0-9-]{0,62}$/, scopeSep: ',', noRespType: true },
  INTERCOM: { auth: 'https://app.intercom.com/oauth', token: 'https://api.intercom.io/auth/eagle/token', noScope: true },
  STRIPE: { auth: 'https://connect.stripe.com/oauth/authorize', token: 'https://connect.stripe.com/oauth/token' },
};

// connector id → how it connects
export const CONNECTORS = {
  gmail: { g: 'GOOGLE', scope: 'https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.compose' },
  li: { g: 'LINKEDIN', n: 'LinkedIn', scope: 'openid profile w_member_social' + (env('LINKEDIN_ORG_ID') ? ' w_organization_social' : '') },
  x: { g: 'X', n: 'X (Twitter)', scope: 'tweet.read tweet.write users.read media.write offline.access' },
  gcal: { g: 'GOOGLE', scope: 'https://www.googleapis.com/auth/calendar.readonly https://www.googleapis.com/auth/calendar.events' },
  gdrive: { g: 'GOOGLE', scope: 'https://www.googleapis.com/auth/drive.readonly' },
  gsheets: { g: 'GOOGLE', scope: 'https://www.googleapis.com/auth/spreadsheets' },
  m365: { g: 'MICROSOFT', scope: 'Mail.Read Calendars.Read Files.Read.All Sites.Read.All' },
  outlook: { g: 'MICROSOFT', scope: 'Mail.ReadWrite Mail.Send Calendars.ReadWrite' },
  // MAIL-1: any business mailbox by SMTP (Zoho, GoDaddy, Hostinger, Titan, Microsoft 365, Google Workspace, a company server)
  smtp: { n: 'Business email', key: [['user', 'email address'], ['pass', 'password or app password'], ['host', 'SMTP server'], ['port', 'port']] },
  teams: { g: 'MICROSOFT', scope: 'Chat.Read ChannelMessage.Send Team.ReadBasic.All' },
  github: { g: 'GITHUB', scope: 'repo read:user' },
  slack: { g: 'SLACK', scope: 'channels:read channels:history chat:write search:read' },
  notion: { g: 'NOTION', scope: '' },
  dropbox: { g: 'DROPBOX', scope: 'files.metadata.read files.content.read' },
  box: { g: 'BOX', scope: '' },
  zoom: { g: 'ZOOM', scope: '' },
  hubspot: { g: 'HUBSPOT', scope: 'oauth crm.objects.contacts.read crm.objects.deals.read' },
  salesforce: { g: 'SALESFORCE', scope: 'api refresh_token' },
  asana: { g: 'ASANA', scope: 'default' },
  jira: { g: 'ATLASSIAN', scope: 'read:jira-work write:jira-work read:jira-user offline_access' },
  confluence: { g: 'ATLASSIAN', scope: 'read:confluence-content.all search:confluence offline_access' },
  linear: { g: 'LINEAR', scope: 'read' },
  figma: { g: 'FIGMA', scope: 'file_content:read' },
  canva: { g: 'CANVA', scope: 'design:meta:read design:content:read design:content:write asset:read' },
  calendly: { g: 'CALENDLY', scope: '' },
  airtable: { g: 'AIRTABLE', scope: 'data.records:read data.records:write schema.bases:read' },
  quickbooks: { g: 'INTUIT', scope: 'com.intuit.quickbooks.accounting' },
  mailchimp: { g: 'MAILCHIMP', scope: '' },
  xero: { g: 'XERO', scope: 'openid profile email offline_access accounting.transactions.read accounting.contacts.read' },
  docusign: { g: 'DOCUSIGN', scope: 'signature' },
  zendesk: { g: 'ZENDESK', scope: 'read write' },
  shopify: { g: 'SHOPIFY', scope: 'read_orders,read_products,read_customers' },
  intercom: { g: 'INTERCOM', scope: '' },
  // services that use an API key or token instead of a sign-in page
  // Stripe: the customer pastes a restricted (read-only) key from dashboard.stripe.com/apikeys; no app registration needed
  stripe: { key: [['key', 'Restricted or secret key (rk_… / sk_…)']], check: 'stripe' },
  finance: { key: [['client_id', 'Plaid client ID'], ['secret', 'Plaid secret']] },
  vercel: { key: [['token', 'Access token']] },
  wix: { key: [['api_key', 'API key'], ['site_id', 'Site ID']] },
  trello: { key: [['api_key', 'API key'], ['token', 'Token']] },
  twilio: { key: [['sid', 'Account SID'], ['token', 'Auth token']] },
  whatsapp: { key: [['token', 'Access token'], ['phone_id', 'Phone number ID']] },
  postgres: { key: [['url', 'Connection string (postgres://…)']] },
  granola: { key: [['api_key', 'API key']] },
};

const ownApp = (id) => { const c = CONNECTORS[id]; return !!c && !c.key && !!(env(c.g + '_CLIENT_ID') && env(c.g + '_CLIENT_SECRET')); };
// post-login asks the owner has answered (Connect or Skip). One row per account: as_prompts:<email> = { id: time }
export const PROMPT_IDS = ['channels', 'google'];
export const promptsKey = (email) => 'as_prompts:' + email;
export async function promptsOf(st, email) {
  try { const v = JSON.parse((await st.get(promptsKey(email)))?.v || 'null'); return v && typeof v === 'object' ? v : {}; } catch { return {}; }
}
// a connector without its own OAuth app signs in through Composio when COMPOSIO_API_KEY is set
// As in open-dot, Composio's managed sign-in is used for every app it covers when COMPOSIO_API_KEY is set (no Google /
// Microsoft OAuth app or redirect URL to register). CONNECTORS_OAUTH=own prefers your own OAuth apps where configured.
const preferOwn = () => env('CONNECTORS_OAUTH').toLowerCase() === 'own';
const viaComposio = (id) => { if (isCx(id)) return composioOn(); const c = CONNECTORS[id]; return !!c && !c.key && composioOn() && !!TOOLKIT[id] && !(preferOwn() && ownApp(id)); };
const viaAccount = (id) => { if (!accountOn()) return false; if (isCx(id)) return true; const c = CONNECTORS[id]; return !!c && !c.key && !!TOOLKIT[id] && !(preferOwn() && ownApp(id)); };
const configured = (id) => { if (isCx(id)) return composioOn() || accountOn(); const c = CONNECTORS[id]; return !!c && (c.key ? true : ownApp(id) || viaComposio(id) || viaAccount(id)); };

// MAIL-1: a business mail server the owner typed. The server is reached from OUR machine, so a name that points into a
// private network (127.x, 10.x, 192.168.x, …) is refused: the form must not become a way to probe internal machines.
// SMTP_ALLOW_PRIVATE=on (tests only) lets the fake mail server on 127.0.0.1 through.
const allowPrivateSmtp = () => env('SMTP_ALLOW_PRIVATE').toLowerCase() === 'on';
export function privateIp(ip) {
  const s = String(ip || '').toLowerCase();
  const v4 = s.startsWith('::ffff:') ? s.slice(7) : s;
  const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(v4);
  if (m) { const [a, b] = [Number(m[1]), Number(m[2])]; return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224; }
  return s === '::' || s === '::1' || /^f[cd]/.test(s) || /^fe[89ab]/.test(s);
}
async function checkSmtpFields(f) {
  const bad = (code, message) => Object.assign(new Error(message), { status: 400, code });
  const user = String(f.user).trim().toLowerCase(), pass = String(f.pass), host = String(f.host).trim().toLowerCase().replace(/\.$/, ''), port = Number(f.port);
  if (!isEmail(user)) throw bad('bad_email', 'Enter your full email address.');
  const hostOk = /^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host) || (allowPrivateSmtp() && /^\d+\.\d+\.\d+\.\d+$/.test(host));
  if (!hostOk) throw bad('bad_host', 'Enter the SMTP server name your email provider gives, like smtp.zoho.com.');
  if (allowPrivateSmtp() ? !(port > 0 && port < 65536) : ![465, 587].includes(port)) throw bad('bad_port', 'Use port 465 (SSL) or 587 (STARTTLS), as your email provider lists it.');
  if (!allowPrivateSmtp()) {
    const dns = await import('node:dns/promises');
    let addrs = [];
    try { addrs = await dns.lookup(host, { all: true }); } catch { throw bad('bad_host', 'That mail server name does not exist: ' + host + '. Check it with your email provider.'); }
    if (!addrs.length || addrs.some((a) => privateIp(a.address))) throw bad('bad_host', 'That mail server points to a private network address, which is not allowed.');
  }
  try { const { smtpVerify } = await import('./mailer.js'); await smtpVerify(user, pass, { host, port }); }
  catch (e) {
    const m = String((e && e.message) || e);
    throw bad('bad_login', /auth|535|534|username|credential|password/i.test(m) ? 'Your mail server rejected this email and password. Check them; if your provider uses two-step sign-in, create an app password and use that.' : 'Could not reach ' + host + ':' + port + ' (' + m.slice(0, 120) + '). Check the server and port with your email provider.');
  }
  const { imapFor } = await import('./mail-presets.js');
  return { user, pass, host, port, imap: imapFor(host) };
}

// Gmail without a Google OAuth app: Gmail address + app password (sending via SMTP)
const GMAIL_KEY = [['user', 'Gmail address'], ['pass', 'App password (16 letters, from myaccount.google.com/apppasswords)']];
const keyOf = (id) => CONNECTORS[id] && (CONNECTORS[id].key || (id === 'gmail' && !configured('gmail') ? GMAIL_KEY : null));
/* ----- encryption ----- */
async function encKey(secret) { return crypto.createHash('sha256').update(String(await secret()) + ':connectors').digest(); }
async function seal(obj, secret) {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', await encKey(secret), iv);
  const ct = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), ct].map((b) => b.toString('base64url')).join('.');
}
async function open(s, secret) {
  const [iv, tag, ct] = String(s || '').split('.').map((x) => Buffer.from(x || '', 'base64url'));
  const d = crypto.createDecipheriv('aes-256-gcm', await encKey(secret), iv); d.setAuthTag(tag);
  return JSON.parse(Buffer.concat([d.update(ct), d.final()]).toString('utf8'));
}

const parse = (s, d) => { try { return JSON.parse(s) ?? d; } catch { return d; } };
const appUrl = (headers) => {
  const u = env('APP_URL'); if (u) return noTrailingSlash(u);
  const host = headers['x-forwarded-host'] || headers.host || 'localhost:3000';
  const proto = (headers['x-forwarded-proto'] || '').split(',')[0] || (/^(localhost|127\.)/.test(host) ? 'http' : 'https');
  return proto + '://' + host;
};
const sub = (u, s) => u.replace('{sub}', s || '');

/* ----- sign-in guardrails: every OAuth state is single-use and bound to the browser that started it -----
   Stops (1) replaying a callback URL and (2) "link-jacking": someone starts a sign-in on their own account and
   tricks another person into finishing it, which would hand that person's app tokens to the wrong account. */
const PEND = 'as_conno:';
const cookieName = (c) => 'as_cn_' + String(c).replace(/[^a-z0-9_-]/gi, '');
function readCookie(headers, name) {
  for (const part of String(headers.cookie || '').split(';')) { const i = part.indexOf('='); if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim()); }
  return '';
}
const secureFlag = (origin) => (/^https:/.test(origin) ? '; Secure' : '');
const setBind = (c, v, origin, maxAge) => `${cookieName(c)}=${encodeURIComponent(v)}; HttpOnly; SameSite=Lax; Path=/api/connectors; Max-Age=${maxAge}${secureFlag(origin)}`;
const sameStr = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y); };
async function newPending(st, email, c, ttl) {
  const n = crypto.randomBytes(12).toString('hex'), b = crypto.randomBytes(24).toString('base64url'), now = Date.now();
  const cur = parse((await st.get(PEND + email))?.v, {}) || {};
  for (const [k, v] of Object.entries(cur)) if (!v || v.x < now) delete cur[k];
  cur[n] = { c, x: now + ttl };
  const keep = Object.entries(cur).sort((p, q) => q[1].x - p[1].x).slice(0, 20); // at most 20 sign-ins in flight
  await st.put(PEND + email, JSON.stringify(Object.fromEntries(keep)), now);
  return { n, b };
}
// Returns '' when the callback may continue, else the reason to stop. Consumes the nonce either way.
// The page and APP_URL can be two names for this same computer (127.0.0.1:3000 vs localhost:3000). Browsers keep
// cookies per name, so the binding cookie set for one never reaches a callback on the other. In that case only, the
// sign-in window first opens a one-time hop on the APP_URL name, which sets the cookie there and goes on to the
// provider. Hops are single-use, expire in 2 minutes, and only exist between loopback names of the same port.
const LOOP = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;
const hopKey = (t) => 'as_conntk:' + crypto.createHash('sha256').update(String(t)).digest('hex');
async function bindOrHop({ st, headers, origin, c, b, maxAge, url }) {
  const pageHost = String(headers['x-forwarded-host'] || headers.host || '').split(',')[0].trim().toLowerCase();
  let appHost = ''; try { appHost = new URL(origin).host.toLowerCase(); } catch { /* bad APP_URL */ }
  const port = (h) => (h.match(/:(\d+)$/) || [])[1] || '';
  if (pageHost && appHost && pageHost !== appHost && LOOP.test(pageHost) && LOOP.test(appHost) && port(pageHost) === port(appHost)) {
    const t = crypto.randomBytes(24).toString('base64url');
    await st.put(hopKey(t), JSON.stringify({ c, b, u: url, m: maxAge, x: Date.now() + 2 * 60e3 }), Date.now());
    return { url: origin + '/api/connectors/go?t=' + t };
  }
  return { url, __cookie: setBind(c, b, origin, maxAge) };
}
async function usePending(st, s, headers) {
  if (!s || !s.e || !s.n || !s.b) return 'This sign-in link is from an older version. Start again from AaaS.';
  const cur = parse((await st.get(PEND + s.e))?.v, {}) || {};
  const row = cur[s.n];
  if (row) { delete cur[s.n]; await st.put(PEND + s.e, Object.keys(cur).length ? JSON.stringify(cur) : null, Date.now()); }
  if (!row || row.c !== s.c || row.x < Date.now()) return 'This sign-in link was already used or has expired. Start again from AaaS.';
  if (!sameStr(readCookie(headers, cookieName(s.c)), s.b)) return 'This sign-in was started in a different browser or account. Start again from AaaS in this browser.';
  return '';
}

async function loadConns(st, email, secret) { const row = await st.get('as_conn:' + email); return parse(row?.v, {}) || {}; }
async function saveConns(st, email, all) { await st.put('as_conn:' + email, Object.keys(all).length ? JSON.stringify(all) : null, Date.now()); }

// ----- Composio account mode (no COMPOSIO_API_KEY): the owner signs in to their own Composio account -----
const accountOn = () => !composioOn() && accountModeOn();
export const acctCtx = (st, email, secret) => ({ st, email, seal: (o) => seal(o, secret), open: (v) => open(v, secret) });
// an app connected in the owner's Composio account shows up as a normal AaaS connection (via composio-account)
async function recordAccountApp(st, email, secret, slug) {
  const id = connectorIdFor(slug), all = await loadConns(st, email);
  if (all[id] && all[id].via === 'composio-account') return id;
  all[id] = { at: Date.now(), acct: '', via: 'composio-account', ...(isCx(id) ? { name: prettyToolkit(slug) } : {}), t: await seal({ via: 'composio-account' }, secret) };
  await saveConns(st, email, all);
  return id;
}
// keep the local list in step with the Composio account (apps connected or removed on composio.dev show up here)
async function syncAccountApps(st, email, secret, slugs) {
  const all = await loadConns(st, email), want = new Set(slugs.map(connectorIdFor));
  let changed = false;
  for (const slug of slugs) { const id = connectorIdFor(slug); if (!all[id]) { all[id] = { at: Date.now(), acct: '', via: 'composio-account', ...(isCx(id) ? { name: prettyToolkit(slug) } : {}), t: await seal({ via: 'composio-account' }, secret) }; changed = true; } }
  for (const [id, x] of Object.entries(all)) if (x.via === 'composio-account' && !want.has(id)) { delete all[id]; changed = true; }
  if (changed) await saveConns(st, email, all);
}

const page = (origin, msg) => `<!doctype html><meta charset="utf-8"><title>AaaS</title>
<body style="font:15px system-ui;padding:32px;color:#333">${msg.ok ? 'Connected. You can close this window.' : 'Couldn’t connect: ' + String(msg.error || 'unknown error').replace(/[<>&]/g, '')}
<script>const m=${JSON.stringify({ type: 'as-conn', ...msg })};
// sign-in pages often cut the link to the opener (COOP), so also tell the app over a same-origin channel
try{new BroadcastChannel('as-conn').postMessage(m)}catch(e){}try{opener&&opener.postMessage(m,${JSON.stringify(origin)})}catch(e){}setTimeout(()=>window.close(),${msg.ok ? (msg.c === 'cfy' ? 12000 : 600) : 4000})</script>`;

// Routes. Returns undefined when the path isn't a connectors route.
// One app, one row: when the same app is connected both by name ("slack") and through the catalogue ("cx:slack"),
// the catalogue copy is not listed again.
export function sameAppTwice(id, all) {
  if (!isCx(id)) return false;
  const slug = id.slice(3).toLowerCase().replace(/[^a-z0-9]/g, '');
  const norm = (n) => String(n || '').toLowerCase().replace(/[^a-z0-9]/g, '').replace(/bot$/, '');
  const mine = norm(all[id].name || prettyToolkit(id.slice(3))) || norm(slug);
  const keys = Object.keys(all);
  return keys.some((other) => other !== id && (
    (!isCx(other) && [other, (TOOLKIT && TOOLKIT[other]) || '', (CONNECTORS[other] && (CONNECTORS[other].n || CONNECTORS[other].name)) || ''].some((n) => norm(n) === mine || norm(n) === norm(slug)))
    || (isCx(other) && keys.indexOf(other) < keys.indexOf(id) && norm(all[other].name || prettyToolkit(other.slice(3))) === mine)));
}
export async function connectorRoutes({ method, pathname, query, headers, st, secret, who, HttpError, json }) {
  if (!pathname.startsWith('/api/connectors')) return undefined;
  const origin = appUrl(headers), redirect = origin + '/api/connectors/callback';

  // the provider sends the browser back here (no session header: the encrypted state identifies the user)
  if (pathname === '/api/connectors/callback' && method === 'GET') {
    let s;
    try { s = await open(query.get('state'), secret); } catch { return { __html: page(origin, { ok: false, error: 'This sign-in link is invalid. Start again from AaaS.' }) }; }
    if (!s.x || s.x < Date.now()) return { __html: page(origin, { ok: false, c: s.c, error: 'The sign-in took too long. Try again.' }) };
    st = await reach(st, s.e, 'connector sign-in'); // TEN-1: the server-sealed state names the account
    const clear = setBind(s.c || 'x', '', origin, 0);
    const why = await usePending(st, s, headers);
    if (why) return { __html: page(origin, { ok: false, c: s.c, error: why }), __cookie: clear };
    if (query.get('error')) return { __html: page(origin, { ok: false, c: s.c, error: query.get('error') === 'access_denied' ? 'You cancelled the sign-in.' : (query.get('error_description') || query.get('error')) }) };
    const code = query.get('code'); if (!code) return { __html: page(origin, { ok: false, c: s.c, error: 'No authorization code was returned.' }) };
    const c = CONNECTORS[s.c], G = GROUPS[c.g], id = env(c.g + '_CLIENT_ID'), sec = env(c.g + '_CLIENT_SECRET');
    const p = { grant_type: 'authorization_code', code, redirect_uri: redirect };
    if (!G.basic) { p.client_id = id; p.client_secret = sec; }
    if (G.pkce) p.code_verifier = s.v;
    const h = { Accept: 'application/json', 'Content-Type': G.json ? 'application/json' : 'application/x-www-form-urlencoded' };
    if (G.basic) h.Authorization = 'Basic ' + Buffer.from(id + ':' + sec).toString('base64');
    let tok;
    try {
      const r = await fetch(sub(G.token, s.sub), { method: 'POST', headers: h, body: G.json ? JSON.stringify(p) : new URLSearchParams(p) });
      tok = await r.json().catch(() => ({}));
      if (!r.ok || tok.ok === false || tok.error || !(tok.access_token || tok.authed_user?.access_token)) throw new Error(tok.error_description || tok.error || 'token exchange failed (' + r.status + ')');
    } catch (e) { return { __html: page(origin, { ok: false, c: s.c, error: e.message === 'fetch failed' ? 'Couldn’t reach the provider to finish signing in. Try again.' : e.message }) }; }
    let acct = '';
    if (tok.id_token) { try { acct = JSON.parse(Buffer.from(tok.id_token.split('.')[1], 'base64url').toString()).email || ''; } catch {} }
    if (!acct && tok.workspace_name) acct = tok.workspace_name; // Notion
    if (!acct && tok.team?.name) acct = tok.team.name;          // Slack
    if (!acct && s.sub) acct = s.sub;
    if (!acct && s.c === 'li') { try { const me = await (await fetch(liApi() + '/v2/userinfo', { headers: { Authorization: 'Bearer ' + tok.access_token } })).json(); if (me && (me.name || me.email)) acct = me.name || me.email; } catch {} }
    if (!acct && s.c === 'x') { try { const me = await (await fetch(xApi() + '/2/users/me', { headers: { Authorization: 'Bearer ' + tok.access_token } })).json(); if (me && me.data && me.data.username) acct = '@' + me.data.username; } catch {} }
    const all = await loadConns(st, s.e);
    all[s.c] = { at: Date.now(), acct, sub: s.sub || '', t: await seal({ ...tok, got: Date.now() }, secret) };
    await saveConns(st, s.e, all);
    return { __html: page(origin, { ok: true, c: s.c, acct }), __cookie: clear };
  }

  // Composio sends the browser back here after its hosted sign-in
  if (pathname === '/api/connectors/composio' && method === 'GET') {
    let s;
    try { s = await open(query.get('state'), secret); } catch { return { __html: page(origin, { ok: false, error: 'This sign-in link is invalid. Start again from AaaS.' }) }; }
      if (s.x < Date.now()) return { __html: page(origin, { ok: false, c: s.c, error: 'The sign-in took too long. Try again.' }) };
    st = await reach(st, s.e, 'composio sign-in'); // TEN-1: the server-sealed state names the account
    const clearC = setBind(s.c || 'x', '', origin, 0);
    const whyC = await usePending(st, s, headers);
    if (whyC) return { __html: page(origin, { ok: false, c: s.c, error: whyC }), __cookie: clearC };
    const pend = parse((await st.get('as_connp:' + s.e))?.v, {}) || {};
    const ca = pend[s.c];
    if (!ca) return { __html: page(origin, { ok: false, c: s.c, error: 'This sign-in was already used. Start again from AaaS.' }) };
    if (/fail|error|cancel/i.test(query.get('status') || '')) return { __html: page(origin, { ok: false, c: s.c, error: 'You cancelled the sign-in.' }) };
    let acct = '';
    try { acct = (await composioConfirm({ ca, email: s.e })).acct; }
    catch (e) { return { __html: page(origin, { ok: false, c: s.c, error: e.message }) }; }
    delete pend[s.c]; await st.put('as_connp:' + s.e, Object.keys(pend).length ? JSON.stringify(pend) : null, Date.now());
    const all = await loadConns(st, s.e);
    all[s.c] = { at: Date.now(), acct, via: 'composio', ...(isCx(s.c) ? { name: prettyToolkit(s.c.slice(3)) } : {}), t: await seal({ via: 'composio', ca }, secret) };
    await saveConns(st, s.e, all);
    return { __html: page(origin, { ok: true, c: s.c, acct }), __cookie: clearC };
  }

  // Composio sends the browser back here after the owner signs in to their Composio account
  if (pathname === '/api/connectors/account/callback' && method === 'GET') {
    let s;
    try { s = await open(query.get('state'), secret); } catch { return { __html: page(origin, { ok: false, c: 'cfy', error: 'This sign-in link is invalid. Start again from AaaS.' }) }; }
    if (!s.x || s.x < Date.now() || s.c !== 'cfy') return { __html: page(origin, { ok: false, c: 'cfy', error: 'The sign-in took too long. Try again.' }) };
    st = await reach(st, s.e, 'composio account sign-in'); // TEN-1: the server-sealed state names the account
    const clearA = setBind('cfy', '', origin, 0);
    const whyA = await usePending(st, s, headers);
    if (whyA) return { __html: page(origin, { ok: false, c: 'cfy', error: whyA }), __cookie: clearA };
    if (query.get('error')) return { __html: page(origin, { ok: false, c: 'cfy', error: query.get('error') === 'access_denied' ? 'You cancelled the sign-in.' : (query.get('error_description') || query.get('error')) }), __cookie: clearA };
    const code = query.get('code');
    if (!code) return { __html: page(origin, { ok: false, c: 'cfy', error: 'No authorization code was returned.' }), __cookie: clearA };
    try {
      const ctx = acctCtx(st, s.e, secret);
      await accountFinish(ctx, code);
      await syncAccountApps(st, s.e, secret, await accountConnected(ctx));
    } catch (e) { return { __html: page(origin, { ok: false, c: 'cfy', error: String(e.message || e).slice(0, 300) }), __cookie: clearA }; }
    return { __html: page(origin, { ok: true, c: 'cfy' }), __cookie: clearA };
  }

  if (pathname === '/api/connectors/go' && method === 'GET') {
    const t = String((query && query.get('t')) || '');
    if (t.length < 20 || t.length > 80) return { __html: page(origin, { ok: false, error: 'This sign-in link is invalid. Start again from AaaS.' }) };
    const k = hopKey(t), rec = parse((await st.get(k))?.v, null);
    if (rec) await st.put(k, null, Date.now());
    if (!rec || rec.x < Date.now()) return { __html: page(origin, { ok: false, error: 'This sign-in link was already used or has expired. Start again from AaaS.' }) };
    return { __redirect: rec.u, __cookie: setBind(rec.c, rec.b, origin, rec.m) };
  }
  // Composio delivers trigger events here (one secret URL per trigger, see lib/composio-triggers.js)
  if (pathname === '/api/connectors/composio/event' && method === 'POST') {
    const { handleTriggerEvent } = await import('./composio-triggers.js');
    return handleTriggerEvent({ st, token: query && query.get('t'), body: json() });
  }

  if (!who) throw new HttpError(401, 'signed_out');
  if (who.role === 'admin' || who.role === 'pricing') throw new HttpError(403, 'customers_only', 'Connectors are for customer accounts.');

  // search Composio's whole app catalogue (about 1,500 apps); connect any of them as cx:<slug>
  if (pathname === '/api/connectors/composio/toolkits' && method === 'GET') {
    if (!composioOn()) return { on: false, items: [] };
    const q = String((query && query.get('q')) || '').trim().slice(0, 80);
    try { return { on: true, items: await composioToolkits({ search: q, limit: 24 }) }; }
    catch (e) { throw new HttpError(502, 'composio', 'Couldn’t search Composio’s apps: ' + e.message); }
  }
  // ----- Composio account (no key): sign in / out, connect an app, check it -----
  if (pathname.startsWith('/api/connectors/account')) {
    if (!accountOn()) throw new HttpError(409, 'not_available', composioOn() ? 'This server connects apps with its own Composio key.' : 'Composio sign-in is turned off on this server.');
    const ctx = acctCtx(st, who.email, secret);
    if (pathname === '/api/connectors/account' && method === 'GET') {
      const signedIn = await accountSignedIn(ctx);
      let connected = signedIn ? await accountConnected(ctx) : [];
      if (signedIn && query && query.get('refresh') === '1') { try { connected = await refreshAccount(ctx); await syncAccountApps(st, who.email, secret, connected); } catch (e) { if (e.code === 'composio_signin') return { on: true, signedIn: false, connected: [], expired: true }; } }
      return { on: true, signedIn, connected };
    }
    if (pathname === '/api/connectors/account/signin' && method === 'POST') {
      // Composio only returns to https:// or localhost addresses (OAuth 2.1). Say how to fix it instead of Composio's raw error.
      if (/^http:\/\//i.test(origin) && !/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(origin)) {
        const ip = (origin.match(/^http:\/\/(\d+\.\d+\.\d+\.\d+)/) || [])[1];
        throw new HttpError(409, 'needs_https', `Composio only signs in on an https:// address, and this server is ${origin}. Put it behind HTTPS and set APP_URL to that address: run "sudo bash deploy/https/setup-https.sh"${ip ? ` (it uses https://${ip.replace(/\./g, '-')}.sslip.io when you have no domain)` : ''}, open ports 80 and 443, restart AaaS and open the https address. Details: deploy/https/README.md.`);
      }
      const pb = await newPending(st, who.email, 'cfy', 15 * 60e3);
      const state = await seal({ e: who.email, c: 'cfy', x: Date.now() + 15 * 60e3, n: pb.n, b: pb.b }, secret);
      let url;
      try { url = await accountSignIn(ctx, origin + '/api/connectors/account/callback', state); }
      catch (e) { const m = String(e.message || e).slice(0, 200); throw new HttpError(502, 'composio', 'Couldn’t reach Composio to sign in: ' + m + (/redirect/i.test(m) ? ` The return address this server sent was ${origin}/api/connectors/account/callback. Set APP_URL in .env to exactly your site address (for example APP_URL=https://phanindramalladi.online), restart the server and try again.` : '')); }
      if (!url) { await syncAccountApps(st, who.email, secret, await accountConnected(ctx)); return { signedIn: true }; }
      return bindOrHop({ st, headers, origin, c: 'cfy', b: pb.b, maxAge: 15 * 60, url });
    }
    if (pathname === '/api/connectors/account/signout' && method === 'POST') {
      await accountSignOut(ctx);
      await syncAccountApps(st, who.email, secret, []);
      return { ok: true };
    }
    const slug = String((method === 'GET' ? query && query.get('slug') : json().slug) || '').toLowerCase().trim();
    if (!/^[a-z0-9_]{2,60}$/.test(slug)) throw new HttpError(400, 'bad_app', 'Name the app, e.g. gmail.');
    try {
      if (pathname === '/api/connectors/account/connect' && method === 'POST') {
        const r = await accountConnect(ctx, slug);
        if (r.already) return { already: true, id: await recordAccountApp(st, who.email, secret, slug) };
        return { url: r.url, id: connectorIdFor(slug) };
      }
      if (pathname === '/api/connectors/account/check' && method === 'GET') {
        const on = await accountIsConnected(ctx, slug);
        return { connected: on, id: on ? await recordAccountApp(st, who.email, secret, slug) : connectorIdFor(slug) };
      }
    } catch (e) {
      if (e.code === 'composio_signin') throw new HttpError(409, 'composio_signin', e.message);
      throw new HttpError(502, 'composio', String(e.message || e).slice(0, 300));
    }
    throw new HttpError(404, 'not_found');
  }

  // the Apps page: browse, search, filter and sort every app; one app's tools, triggers and sign-in type
  if (pathname === '/api/connectors/apps' && method === 'GET') {
    const acct = accountOn();
    if (!composioOn() && !acct) return { on: false, total: 0, count: 0, items: [], categories: [], popular: [], next: null };
    const g = (k) => String((query && query.get(k)) || '').trim();
    const account = acct ? { on: true, signedIn: await accountSignedIn(acctCtx(st, who.email, secret)) } : { on: false };
    const mine = await loadConns(st, who.email);
    const conn = new Set(Object.keys(mine).filter((id) => connStatus(mine[id]).status === 'connected').map(toolkitOf).filter(Boolean));
    try {
      const r = await composioApps({ q: g('q').slice(0, 80), category: g('category').slice(0, 80), sort: g('sort') || 'popular', offset: g('offset'), limit: g('limit') || 48, only: g('tab') === 'connected' ? conn : null, instant: g('tab') === 'instant', ...(acct ? { load: publicCatalog } : {}) });
      const mark = (a) => ({ ...a, connected: conn.has(a.slug) });
      return { on: true, account, ...r, items: r.items.map(mark), popular: r.popular.map(mark), instant: (r.instant || []).map(mark), connected: conn.size };
    } catch (e) { throw new HttpError(502, 'composio', 'Couldn’t load the apps from Composio: ' + e.message); }
  }
  if (pathname === '/api/connectors/apps/info' && method === 'GET') {
    if (!composioOn() && !accountOn()) throw new HttpError(409, 'not_configured', 'Browsing apps is turned off on this server.');
    try {
      const sl = String((query && query.get('slug')) || '').trim().toLowerCase();
      const a0 = composioOn() ? await composioAppInfo(sl) : await publicAppInfo(sl);
      const a = { ...a0, id: a0.id || connectorIdFor(a0.slug), ...(INSTANT.includes(a0.slug) ? { instant: true, auth: 'instant' } : {}) };
      const mine = await loadConns(st, who.email), x = mine[a.id];
      return { ...a, connected: !!x && connStatus(x).status === 'connected', acct: (x && x.acct) || '' };
    } catch (e) { throw new HttpError(e.status === 404 || e.status === 400 ? e.status : 502, 'composio', e.message); }
  }
  // the post-login asks ("Connect your channels", "Connect your Google apps") that the owner has answered: Connect or Skip, once per account
  // CONN-3.5: the owner types the Gmail address they connected through Composio, when Composio cannot tell us
  if (pathname === '/api/connectors/sender' && method === 'POST') {
    const id = String(json().id || ''), address = String(json().address || '').trim().toLowerCase();
    if (id !== 'gmail') throw new HttpError(400, 'bad_connector', 'Only the Gmail address can be set this way.');
    if (!isEmail(address)) throw new HttpError(400, 'bad_address', 'Type a valid Gmail address, like name@gmail.com.');
    const all = await loadConns(st, who.email), x = all[id];
    if (!x) throw new HttpError(404, 'not_connected', 'Gmail is not connected.');
    if (x.via !== 'composio') throw new HttpError(400, 'not_composio', 'This Gmail connection already knows its address.');
    all[id] = { ...x, acct: address }; await saveConns(st, who.email, all);
    return { ok: true, acct: address };
  }
  if (pathname === '/api/connectors/prompt' && method === 'POST') {
    const id = String(json().id || '');
    if (!PROMPT_IDS.includes(id)) throw new HttpError(400, 'bad_prompt', 'Unknown prompt.');
    const cur = await promptsOf(st, who.email); cur[id] = Date.now();
    await st.put(promptsKey(who.email), JSON.stringify(cur), Date.now());
    return { prompts: cur };
  }
  if (pathname === '/api/connectors' && method === 'GET') {
    const all = await loadConns(st, who.email);
    return { composio: composioOn(), account: accountOn(), prompts: await promptsOf(st, who.email), x: { own: ownApp('x'), callback: redirect }, li: { own: ownApp('li'), callback: redirect }, items: Object.entries(all).filter(([id]) => !sameAppTwice(id, all)).map(([id, x]) => ({ id, at: x.at, acct: x.acct || '', via: x.via || 'oauth', ...(isCx(id) ? { name: x.name || prettyToolkit(id.slice(3)), toolkit: id.slice(3) } : {}), ...connStatus(x) })),
      setup: Object.fromEntries(Object.keys(CONNECTORS).map((id) => [id, keyOf(id) ? { key: keyOf(id).map(([n, l]) => ({ n, l })), ...(id === 'gmail' && !CONNECTORS[id].key ? { help: 'Google Account → Security → 2-Step Verification on → App passwords → create one for “AaaS”. Your agents send follow-ups from this Gmail after you approve each one.' } : {}) } : { ready: configured(id), sub: viaComposio(id) || viaAccount(id) ? '' : GROUPS[CONNECTORS[id].g].sub || '', via: viaComposio(id) ? 'composio' : viaAccount(id) ? 'account' : '' }])) };
  }
  if (pathname === '/api/connectors/start' && method === 'POST') {
    const b = json();
    if (b.c === 'cx:twitter' && ownApp('x')) b.c = 'x'; // your own X app (X_CLIENT_ID): no Composio in the way
    if (b.c === 'cx:linkedin' && ownApp('li')) b.c = 'li'; // your own LinkedIn app: pictures through LinkedIn's own upload
    const cx = isCx(b.c), c = cx ? { g: 'COMPOSIO' } : CONNECTORS[b.c];
    if (!c || c.key) throw new HttpError(400, 'bad_connector');
    // no Composio key: connect through the owner's own Composio account (unless this app uses your own OAuth app)
    // X has no shared Composio app: with a server Composio key, connect through the owner's own X auth config instead
    const ownX = composioOn() && toolkitOf(b.c) === 'twitter';
    // without that, X would show "You weren't able to give access to the App": say what to do instead of opening it
    if (!ownX && toolkitOf(b.c) === 'twitter' && !ownApp(b.c)) throw new HttpError(409, 'x_needs_app', NO_SHARED_MSG);
    if (!ownX && accountOn() && (cx || TOOLKIT[b.c]) && !(c.g !== 'COMPOSIO' && ownApp(b.c) && preferOwn())) {
      const ctx = acctCtx(st, who.email, secret), slug = toolkitOf(b.c);
      if (!(await accountSignedIn(ctx))) throw new HttpError(409, 'composio_signin', 'Sign in to Composio first: Apps → Sign in to Composio. It’s free and needs no key.');
      try {
        const r = await accountConnect(ctx, slug);
        if (r.already) { await recordAccountApp(st, who.email, secret, slug); return { already: true, id: b.c }; }
        return { url: r.url, poll: slug, id: b.c };
      } catch (e) { throw new HttpError(e.code === 'composio_signin' ? 409 : 502, e.code === 'composio_signin' ? 'composio_signin' : 'composio', String(e.message || e).slice(0, 300)); }
    }
    if (cx && !composioOn()) throw new HttpError(409, 'not_configured', 'Connecting any app needs a Composio sign-in (Apps → Sign in to Composio) or COMPOSIO_API_KEY on the server.');
    const G = GROUPS[c.g] || {};
    if (!configured(b.c)) throw new HttpError(409, 'not_configured', `This connector isn’t set up on the server yet. Add COMPOSIO_API_KEY (managed sign-in for every app), or ${c.g}_CLIENT_ID and ${c.g}_CLIENT_SECRET and register ${redirect} with the provider.`);
    if (viaComposio(b.c)) {
      const pb = await newPending(st, who.email, b.c, 15 * 60e3);
      const state = await seal({ e: who.email, c: b.c, x: Date.now() + 15 * 60e3, n: pb.n, b: pb.b }, secret);
      let r;
      try { r = await composioLink({ id: b.c, email: who.email, st, callbackUrl: origin + '/api/connectors/composio?state=' + encodeURIComponent(state) }); }
      catch (e) {
        // a server set-up gap (key permissions, no auth config) is the operator's job, not the owner's: plain words for the owner, details in the log
        if (/permission|auth[_ ]?config|not authori[sz]ed|forbidden/i.test(String(e.message || '')) && !/developer\.x\.com/.test(String(e.message || ''))) { console.error('[connectors] composio set-up:', String(e.message || e).slice(0, 300)); throw new HttpError(503, 'connect_unavailable', 'Connecting this app isn’t switched on yet on our side. Nothing was connected. Please try again later.'); }
        throw new HttpError(502, 'composio', 'Couldn’t start the sign-in: ' + e.message);
      }
      const pend = parse((await st.get('as_connp:' + who.email))?.v, {}) || {};
      pend[b.c] = r.ca; await st.put('as_connp:' + who.email, JSON.stringify(pend), Date.now());
      return bindOrHop({ st, headers, origin, c: b.c, b: pb.b, maxAge: 15 * 60, url: r.url });
    }
    const subv = G.sub ? String(b.sub || '').trim().toLowerCase().replace(/\.(myshopify|zendesk)\.com.*$/, '').replace(/^https?:\/\//, '') : '';
    if (G.sub && !G.subRe.test(subv)) throw new HttpError(400, 'bad_sub', `Enter your ${G.sub.toLowerCase()}.`);
    const v = G.pkce ? crypto.randomBytes(48).toString('base64url') : '';
    const pb = await newPending(st, who.email, b.c, 10 * 60e3);
    const state = await seal({ e: who.email, c: b.c, x: Date.now() + 10 * 60e3, v, sub: subv, n: pb.n, b: pb.b }, secret);
    const scope = [G.base, c.scope].filter(Boolean).join(' ').split(' ').filter(Boolean).join(G.scopeSep || ' ');
    const q = new URLSearchParams({ client_id: env(c.g + '_CLIENT_ID'), redirect_uri: redirect, state, ...(G.noRespType ? {} : { response_type: 'code' }), ...(G.extra || {}) });
    if (scope && !G.noScope) q.set(G.scopeParam || 'scope', scope);
    if (G.pkce) { q.set('code_challenge', crypto.createHash('sha256').update(v).digest('base64url')); q.set('code_challenge_method', 'S256'); }
    return bindOrHop({ st, headers, origin, c: b.c, b: pb.b, maxAge: 10 * 60, url: sub(G.auth, subv) + '?' + q.toString() });
  }
  // MAIL-1: the mail server for an address (known provider from the domain or its MX record), to pre-fill the form
  if (pathname === '/api/connectors/mail-server' && method === 'POST') {
    const address = String(json().address || '').trim().toLowerCase();
    if (!isEmail(address)) throw new HttpError(400, 'bad_email', 'Enter your full email address.');
    const { guessMailServer } = await import('./mail-presets.js');
    return await guessMailServer(address);
  }
  if (pathname === '/api/connectors/key' && method === 'POST') {
    const b = json(), c = CONNECTORS[b.c], KEY = keyOf(b.c) || (b.c === 'gmail' ? GMAIL_KEY : null);
    if (!c || !KEY) throw new HttpError(400, 'bad_connector');
    const f = {};
    for (const [n, l] of KEY) { const v = String((b.fields || {})[n] || '').trim(); if (!v || v.length > 2000) throw new HttpError(400, 'missing', `Enter the ${l}.`); f[n] = v; }
    let acct = '';
    if (c.check === 'stripe') { // prove the key works before saving it
      if (!/^(sk|rk)_(test|live)_[A-Za-z0-9]+$/.test(f.key)) throw new HttpError(400, 'bad_key', 'That doesn’t look like a Stripe key. It starts with rk_ or sk_.');
      let r;
      try { r = await fetch('https://api.stripe.com/v1/account', { headers: { Authorization: 'Bearer ' + f.key } }); }
      catch { throw new HttpError(502, 'unreachable', 'Couldn’t reach Stripe. Try again.'); }
      const j = await r.json().catch(() => ({}));
      if (r.status === 401) throw new HttpError(400, 'bad_key', 'Stripe rejected that key. Copy it again from dashboard.stripe.com/apikeys.');
      if (r.ok) acct = (j.settings?.dashboard?.display_name || j.business_profile?.name || j.email || j.id || '') + (f.key.includes('_test_') ? ' (test mode)' : '');
      else acct = f.key.includes('_test_') ? 'Stripe test mode' : 'Stripe'; // restricted keys may not read the account; the key is still valid
    }
    let via = '';
    if (b.c === 'gmail' && !c.key) { // prove the app password works before saving it
      f.user = f.user.toLowerCase(); f.pass = f.pass.replace(/\s+/g, '');
      if (!isEmail(f.user)) throw new HttpError(400, 'bad_email', 'Enter your full Gmail address.');
      try { const { smtpVerify } = await import('./mailer.js'); await smtpVerify(f.user, f.pass); }
      catch (e) { throw new HttpError(400, 'bad_login', /auth|535|534|Username|credentials/i.test(e.message) ? 'Gmail rejected that app password. Create a new one at myaccount.google.com/apppasswords (2-Step Verification must be on) and paste it without spaces.' : 'Couldn’t reach Gmail: ' + e.message); }
      acct = f.user; via = 'smtp';
    }
    if (b.c === 'smtp') { // MAIL-1: prove the login works on the owner's own mail server before saving it
      let r;
      try { r = await checkSmtpFields(f); } catch (e) { throw new HttpError(e.status || 400, e.code || 'bad_login', e.message); }
      Object.assign(f, r); acct = f.user; via = 'smtp';
    }
    const all = await loadConns(st, who.email);
    all[b.c] = { at: Date.now(), acct, ...(via ? { via } : {}), ...(b.c === 'smtp' && f.imap ? { rb: 1 } : {}), t: await seal(f, secret) };
    await saveConns(st, who.email, all);
    if (b.c === 'smtp') await st.put('as_mailfrom:' + who.email, 'smtp'); // MAIL-3: connecting a business mailbox is choosing to send from it
    return { ok: true };
  }
  // test a connection now: Gmail (app password over SMTP, or Google sign-in), Slack (auth.test); others report "not checked"
  if (pathname === '/api/connectors/check' && method === 'POST') {
    const id = String(json().c || ''), all = await loadConns(st, who.email), x = all[id];
    if (!x) throw new HttpError(404, 'not_connected', 'That app isn’t connected. Connect it first.');
    let res;
    try { res = await probe(id, await open(x.t, secret), x); }
    catch (e) { res = { ok: false, err: friendly(id, e) }; }
    await markConn(st, who.email, id, res);
    return { id, ...connStatus({ ...x, ...stamp(res) }) };
  }
  if (pathname === '/api/connectors/disconnect' && method === 'POST') {
    const b = json(), all = await loadConns(st, who.email);
    const x = all[String(b.c || '')];
    if (!x) return { ok: true, was: false };
    if (x && x.via === 'composio-account') { try { await accountDisconnect(acctCtx(st, who.email, secret), toolkitOf(String(b.c || ''))); } catch { /* removed locally anyway */ } }
    if (x && x.via === 'composio') {
      try { const { removeTriggersForApp } = await import('./composio-triggers.js'); await removeTriggersForApp(st, who.email, toolkitOf(String(b.c || ''))); } catch { /* best effort */ }
      try { const cr = await open(x.t, secret); if (cr.ca) await composioDelete(cr.ca); } catch {}
    }
    delete all[String(b.c || '')]; await saveConns(st, who.email, all);
    return { ok: true, was: true };
  }
  throw new HttpError(404, 'not_found');
}

// For agents/tools on the server: the decrypted credentials of one of a user's connectors (or null).
// OAuth access tokens are refreshed automatically when they are about to expire.
export async function connectorCredentials(st, email, id, secret) {
  const all = await loadConns(st, email), x = all[id];
  if (!x) return null;
  let cr = await open(x.t, secret);
  const c = CONNECTORS[id];
  if (c && !c.key && cr.refresh_token && cr.expires_in && cr.got + (Number(cr.expires_in) - 60) * 1000 < Date.now()) {
    const G = GROUPS[c.g], cid = env(c.g + '_CLIENT_ID'), sec = env(c.g + '_CLIENT_SECRET');
    const p = { grant_type: 'refresh_token', refresh_token: cr.refresh_token };
    if (!G.basic) { p.client_id = cid; p.client_secret = sec; }
    const h = { Accept: 'application/json', 'Content-Type': G.json ? 'application/json' : 'application/x-www-form-urlencoded' };
    if (G.basic) h.Authorization = 'Basic ' + Buffer.from(cid + ':' + sec).toString('base64');
    try {
      const r = await fetch(sub(G.token, x.sub), { method: 'POST', headers: h, body: G.json ? JSON.stringify(p) : new URLSearchParams(p) });
      const j = await r.json().catch(() => ({}));
      if (r.ok && j.access_token) {
        cr = { ...cr, ...j, refresh_token: j.refresh_token || cr.refresh_token, got: Date.now() };
        all[id] = { ...x, t: await seal(cr, secret) }; await saveConns(st, email, all);
      }
    } catch { /* keep the old token; the call will report the error */ }
  }
  return { ...cr, acct: x.acct, sub: x.sub, ...(x.via ? { via: x.via } : {}) };
}
export async function connectedIds(st, email) { return Object.keys(await loadConns(st, email)); }
// CONN-3.4: keep the sender address on a connection once it is known, so a send does not look it up again
export async function rememberAcct(st, email, id, acct) {
  const all = await loadConns(st, email); if (!all[id] || all[id].acct) return;
  all[id] = { ...all[id], acct }; await saveConns(st, email, all);
}
// CONN-3.5: Gmail connected through Composio whose sender address is not known yet (Outreach asks the owner for it)
export async function gmailSenderMissing(st, email) {
  const x = (await loadConns(st, email)).gmail;
  return !!(x && x.via === 'composio' && !(x.acct && isEmail(x.acct)));
}
// acct = the connected address (shown to the owner); rb = a business mailbox at a known provider, so bounces can be read back
export async function connectedList(st, email) { return Object.entries(await loadConns(st, email)).map(([id, x]) => ({ id, via: x.via || '', acct: x.acct || '', ...(x.rb ? { rb: true } : {}) })); }

// ---------- connection health (v1.14): status, last error, reconnect ----------
// status: "connected" (works or not checked yet) | "error" (last check or use failed: reconnect it)
const stamp = (r) => r.ok === null ? { chk: Date.now() } : r.ok ? { chk: Date.now(), ok: Date.now(), err: '' } : { chk: Date.now(), err: String(r.err || 'It stopped working.').slice(0, 200), errAt: Date.now() };
export function connStatus(x) {
  const bad = !!(x.err && (!x.ok || (x.errAt || 0) > x.ok));
  return { status: bad ? 'error' : 'connected', checked: x.chk || null, error: bad ? x.err : '', reconnect: bad };
}
export async function markConn(st, email, id, res) {
  const all = await loadConns(st, email); if (!all[id]) return;
  all[id] = { ...all[id], ...stamp(res) }; if (all[id].err === '') delete all[id].err;
  await saveConns(st, email, all);
}
function friendly(id, e) {
  const m = String(e && e.message || e || '');
  if (/auth|535|534|invalid_auth|token_revoked|not_authed|401|expired/i.test(m)) return (id === 'gmail' ? 'Gmail' : id === 'slack' ? 'Slack' : 'The app') + ' refused the saved sign-in. Reconnect it.';
  if (/ECONNREFUSED|ETIMEDOUT|ENOTFOUND|timeout|fetch failed/i.test(m)) return 'Couldn’t reach ' + (id === 'gmail' ? 'Gmail' : id === 'slack' ? 'Slack' : 'the app') + ' just now. Try the check again in a minute.';
  return m.slice(0, 160) || 'It stopped working.';
}
async function probe(id, cr, x) {
  if (x.via === 'composio') return { ok: null };
  if (id === 'gmail' && x.via === 'smtp') { const { smtpVerify } = await import('./mailer.js'); await smtpVerify(cr.user, cr.pass); return { ok: true }; }
  if (id === 'smtp') { const { smtpVerify } = await import('./mailer.js'); await smtpVerify(cr.user, cr.pass, { host: cr.host, port: cr.port }); return { ok: true }; }
  const tok = (cr.authed_user && cr.authed_user.access_token) || cr.access_token;
  if (id === 'gmail') {
    const r = await fetch((env('GMAIL_API_BASE') || 'https://gmail.googleapis.com') + '/gmail/v1/users/me/profile', { headers: { Authorization: 'Bearer ' + tok }, signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw new Error(r.status === 401 ? '401 expired' : 'Gmail answered ' + r.status);
    return { ok: true };
  }
  if (id === 'slack') {
    const r = await fetch((env('SLACK_API_BASE') || 'https://slack.com/api') + '/auth.test', { method: 'POST', headers: { Authorization: 'Bearer ' + tok }, signal: AbortSignal.timeout(10000) });
    const j = await r.json().catch(() => ({}));
    if (!j.ok) throw new Error(j.error || 'Slack answered ' + r.status);
    return { ok: true };
  }
  return { ok: null };
}
