// AIdentify server: serves the site, the shared data API (Neon Postgres or a local file) and the AI proxy.
// Needs Node 20+. `npm install` only matters when DATABASE_URL is set (it adds the Neon driver).
import './lib/logbuf.js'; // keep recent log lines for Settings → Logs
import { obsScope, obs, obsDone } from './lib/obs.js';
import { mockOn } from './lib/llm.js';
import { applyPriceTokens } from './lib/pricing.js';
import { packForPath } from './lib/clinic-packs.js';
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));

// Load .env without any package
try {
  const txt = await fs.readFile(process.env.AIDENTIFY_ENV_FILE || path.join(dir, '.env'), 'utf8'); // AIDENTIFY_ENV_FILE: tests use their own
  for (const line of txt.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const equals = line.indexOf('=');
    if (equals < 0) continue;
    const key = line.slice(0, equals).trim();
    if (!/^[A-Z_][A-Z0-9_]*$/.test(key) || process.env[key]) continue;
    let value = line.slice(equals + 1).trim();
    for (let i = 0; i < value.length; i++) {
      if (value[i] === '#' && (i === 0 || /\s/.test(value[i - 1]))) { value = value.slice(0, i); break; }
    }
    if (value[0] === '"' || value[0] === "'") value = value.slice(1);
    if (value[value.length - 1] === '"' || value[value.length - 1] === "'") value = value.slice(0, -1);
    process.env[key] = value; // drop inline # comments
  }
} catch { /* no .env file: fine */ }

// APP_URL is the public address (Composio sign-in returns there; social networks download post images from it).
// A typo such as "http:https://example.com" or "https://example.com/" made Composio refuse the sign-in. Fix the
// obvious mistakes here, once, before anything reads it, and say so in the log.
{ const raw = String(process.env.APP_URL || '').trim();
  if (raw) {
    const lower = raw.toLowerCase();
    const httpsAt = lower.indexOf('https://'), httpAt = lower.indexOf('http://');
    const start = httpsAt < 0 ? httpAt : httpAt < 0 ? httpsAt : Math.min(httpsAt, httpAt);
    let fixed = raw;
    if (start >= 0) {
      const scheme = lower.slice(start, start + 8) === 'https://' ? 'https://' : 'http://';
      const rest = raw.slice(start + scheme.length);
      let end = rest.length;
      for (const delimiter of ['/', '?', '#', ' ', '\t', '\r', '\n']) {
        const at = rest.indexOf(delimiter);
        if (at >= 0 && at < end) end = at;
      }
      const host = rest.slice(0, end), suffix = rest.slice(end);
      if (host && !/[?#\s]/.test(suffix) && (!suffix || suffix[0] === '/')) {
        let cleanSuffix = suffix;
        while (cleanSuffix.endsWith('/')) cleanSuffix = cleanSuffix.slice(0, -1);
        fixed = scheme + host.toLowerCase() + cleanSuffix;
      }
    } else if (/^[a-z0-9.-]+\.[a-z]{2,}(:\d+)?$/i.test(raw)) fixed = 'https://' + raw.toLowerCase();
    if (fixed !== raw) { console.warn(`NOTE: APP_URL in .env was "${raw}". Using "${fixed}". Correct the line in .env to: APP_URL=${fixed}`); process.env.APP_URL = fixed; }
    process.env.APP_URL_RAW = raw;
  } }

// Local defaults. Do not force the rate limit off: a public server should keep it on.
// Set RATE_LIMIT=off in .env only for a private demo on this computer.
const { handle, HttpError, store, secret, runDueRoutines, runBoardWorker, resetBoards, DATA_DIR, storageProblem, hostedMode } = await import('./lib/backend.js');
if (storageProblem()) { console.error('\n*** ' + storageProblem() + '\n'); process.exit(1); }
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '127.0.0.1';

function send(res, code, body, type = 'application/json') {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(Buffer.isBuffer(body) || typeof body === 'string' ? body : JSON.stringify(body));
}
async function readBody(req, max = 4 * 1024 * 1024) {
  let size = 0; const chunks = [];
  for await (const c of req) { size += c.length; if (size > max) throw new HttpError(413, 'too_large'); chunks.push(c); }
  return Buffer.concat(chunks).toString('utf8');
}

const server = http.createServer((req, res) => obsScope(() => { // one JSON log line per API request (lib/obs.js)
  const t0 = Date.now(), store = obs(), pth = new URL(req.url, 'http://localhost').pathname;
  if (pth.startsWith('/api/') || pth.startsWith('/p/') || pth.startsWith('/t/') || pth.startsWith('/c/')) res.on('finish', () => { try { obsDone({ method: req.method, pathname: pth, status: res.statusCode, ms: Date.now() - t0, store }); } catch { /* never break a response */ } });
  return serve(req, res);
}));
async function serve(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const ip = req.socket.remoteAddress || 'local';
  try {
    const hostHeader = req.headers['x-forwarded-host'] || req.headers.host || '';
    { // Website builder: a custom domain or <slug>.<SITES_DOMAIN> serves its published pages (same rule as middleware.js on Vercel)
      const { siteHostRewrite } = await import('./middleware.js');
      const to = siteHostRewrite(hostHeader, url.pathname, process.env);
      if (to && req.method === 'GET') {
        const out = await handle({ method: 'GET', pathname: to, body: '', headers: req.headers, ip, query: url.searchParams });
        if (out.__status !== 404) return send(res, out.__status || 200, out.__html, 'text/html; charset=utf-8'); // else: maybe a first-builder (Launch) site below
      }
    }
    const { htmlForHost, isPlatformSubdomain } = await import('./lib/launch/hosts.js');
    const hosted = await htmlForHost(await store(), hostHeader, await secret());
    if (hosted) {
      if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) return send(res, 200, hosted, 'text/html; charset=utf-8');
      if (!url.pathname.startsWith('/api/launch/public/')) return send(res, 404, { error: 'not_found' });
    } else if (isPlatformSubdomain(hostHeader) && !url.pathname.startsWith('/api/')) {
      return send(res, 404, { error: 'not_found', message: 'This site is not published.' });
    }
    let homeSectionPath = url.pathname;
    while (homeSectionPath.endsWith('/')) homeSectionPath = homeSectionPath.slice(0, -1);
    if (req.method === 'GET' && ['/why-aidentify', '/benefits', '/how-it-works', '/who-its-for', '/features', '/faq'].includes(homeSectionPath)) {
      return send(res, 200, await fs.readFile(path.join(dir, 'home.html'), 'utf8'), 'text/html; charset=utf-8');
    }
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html' || url.pathname === '/app' || url.pathname === '/app.html')) {
      // "/" is the public home page (home.html); Sign in opens /Aesthetic (each account then goes to its own industry page). The workplace app lives at /app; Bot Mode frames it with ?bot=1.
      const workplace = url.pathname.startsWith('/app') || url.searchParams.get('bot') === '1';
      const html = await fs.readFile(path.join(dir, workplace ? 'index.html' : 'home.html'), 'utf8');
      return send(res, 200, html, 'text/html; charset=utf-8');
    }
    // One neutral sign-in screen (/start); the workspace is picked from the business after sign-up. The old AIdentify pages
    // (waitlist, white label, landing v2) are retired and send visitors to sign-up, pricing or home.
    { const to = { '/login': '/start', '/signin': '/start', '/signup': '/start#signup', '/register': '/start#signup', '/forgot-password': '/start#forgot', '/reset-password': '/start#forgot', '/waitlist': '/start#signup', '/waitlist.html': '/start#signup', '/early-access': '/start#signup', '/v1': '/start#signup', '/white-label': '/pricing#agency', '/white-label.html': '/pricing#agency', '/v2': '/', '/landing-v2.html': '/' }[url.pathname];
      if (req.method === 'GET' && to) { res.writeHead(302, { Location: to }); return res.end(); } }
    if (req.method === 'GET' && (url.pathname === '/setup' || url.pathname === '/setup.html')) { // first-run admin setup
      return send(res, 200, await fs.readFile(path.join(dir, 'setup.html')), 'text/html; charset=utf-8');
    }
    if (req.method === 'GET' && (url.pathname === '/settings' || url.pathname === '/settings.html')) { // admin settings (Hermes-style)
      return send(res, 200, await fs.readFile(path.join(dir, 'settings.html')), 'text/html; charset=utf-8');
    }
    if (req.method === 'GET' && url.pathname === '/chief-guard.js') { // reply / lead / draft checks shared by the pages and the server
      return send(res, 200, await fs.readFile(path.join(dir, 'lib', 'chief-guard.js')), 'text/javascript; charset=utf-8');
    }
    if (req.method === 'GET' && url.pathname === '/onboarding-rules.js') { // field rules shared by the page and the server
      return send(res, 200, await fs.readFile(path.join(dir, 'lib', 'onboarding-rules.js')), 'text/javascript; charset=utf-8');
    }
    if (req.method === 'GET' && (url.pathname === '/favicon.ico' || url.pathname === '/apple-touch-icon.png' || /^\/brand\/(favicon-(16|32|48|192|512)|og-image|apple-touch-icon)\.png$/.test(url.pathname))) { // favicon + link-preview image
      const f = path.join(dir, 'brand', path.basename(url.pathname));
      return send(res, 200, await fs.readFile(f), f.endsWith('.ico') ? 'image/x-icon' : 'image/png');
    }
    if (req.method === 'GET' && url.pathname === '/brand/aidentify-logo.svg') {
      return send(res, 200, await fs.readFile(path.join(dir, 'brand', 'aidentify-logo.svg')), 'image/svg+xml; charset=utf-8');
    }
    if (req.method === 'GET' && url.pathname === '/logos/aidentify.png') {
      return send(res, 200, await fs.readFile(path.join(dir, 'logos', 'aidentify.png')), 'image/png');
    }
    if (req.method === 'GET' && (url.pathname === '/pricing' || url.pathname === '/pricing.html')) { // public pricing page; prices come from lib/pricing.js
      return send(res, 200, applyPriceTokens(await fs.readFile(path.join(dir, 'pricing.html'), 'utf8')), 'text/html; charset=utf-8');
    }
    if (req.method === 'GET' && url.pathname === '/theme.css') { // the one global theme: tokens, fonts, light + dark (docs/DESIGN.md)
      return send(res, 200, await fs.readFile(path.join(dir, 'theme.css')), 'text/css; charset=utf-8');
    }
    if (req.method === 'GET' && url.pathname === '/pricing.js') {
      return send(res, 200, applyPriceTokens(await fs.readFile(path.join(dir, 'pricing.js'), 'utf8')), 'text/javascript; charset=utf-8');
    }
    if (req.method === 'GET' && url.pathname === '/dashboard-theme.css') {
      return send(res, 200, await fs.readFile(path.join(dir, 'dashboard-theme.css')), 'text/css; charset=utf-8');
    }
    if (req.method === 'GET' && url.pathname === '/clinic-theme.css') {
      return send(res, 200, await fs.readFile(path.join(dir, 'clinic-theme.css')), 'text/css; charset=utf-8');
    }
    if (req.method === 'GET' && (url.pathname === '/home.css' || url.pathname === '/home.js' || url.pathname === '/launch.css' || url.pathname === '/launch.js')) {
      const file = url.pathname.slice(1);
      return send(res, 200, await fs.readFile(path.join(dir, file)), file.endsWith('.css') ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8');
    }
    if (req.method === 'GET' && /^\/assets\/landing\/[a-z0-9-]+\.(?:png|webp)$/.test(url.pathname)) {
      try { return send(res, 200, await fs.readFile(path.join(dir, url.pathname)), url.pathname.endsWith('.webp') ? 'image/webp' : 'image/png'); } catch { /* falls through to 404 */ }
    }
    if (req.method === 'GET' && url.pathname === '/board.html') { // groups + task boards (shown inside the Groups tab)
      return send(res, 200, await fs.readFile(path.join(dir, 'board.html')), 'text/html; charset=utf-8');
    }
    if (req.method === 'GET') {
      const back = { '/studio': '/dashboard?screen=website', '/studio.html': '/dashboard?screen=website', '/projects': '/dashboard', '/dash.html': '/dashboard', '/account': '/dashboard?screen=settings', '/team': '/dashboard', '/shell.html': '/dashboard' }[url.pathname];
      if (back) {
        const q = url.search ? (back.includes('?') ? '&' + url.search.slice(1) : url.search) : '';
        res.writeHead(302, { Location: back + q, 'Cache-Control': 'no-store' });
        return res.end();
      }
    }
    if (req.method === 'GET' && (url.pathname === '/website' || url.pathname.startsWith('/website/') || url.pathname === '/website.html')) {
      return send(res, 200, await fs.readFile(path.join(dir, 'website.html')), 'text/html; charset=utf-8');
    }
    { // Plan & billing (UPI checkout) and the legal pages
      const PAGE = { '/checkout': 'checkout.html', '/privacy': 'privacy.html', '/terms': 'terms.html', '/data-deletion': 'data-deletion.html' }[url.pathname.replace(/\.html$/, '').replace(/\/$/, '')];
      if (req.method === 'GET' && PAGE) return send(res, 200, await fs.readFile(path.join(dir, PAGE)), 'text/html; charset=utf-8');
    }
    if (req.method === 'GET' && ['/website.css', '/website.js', '/theme.css', '/legal.css', '/checkout.js'].includes(url.pathname)) {
      return send(res, 200, await fs.readFile(path.join(dir, url.pathname.slice(1))), url.pathname.endsWith('.js') ? 'text/javascript; charset=utf-8' : 'text/css; charset=utf-8');
    }
    if (req.method === 'GET' && (url.pathname === '/crm' || url.pathname === '/crm/' || url.pathname === '/crm.html')) {
      return send(res, 200, await fs.readFile(path.join(dir, 'crm.html')), 'text/html; charset=utf-8');
    }
    if (req.method === 'GET' && /^\/crm\/(book|f)\/[a-z0-9-]{3,60}$/.test(url.pathname)) {
      const { crmEnabled } = await import('./lib/crm/db.js');
      const html = crmEnabled() ? await (await import('./lib/crm/booking.js')).publicPage(url.pathname) : null;
      if (!html) return send(res, 404, { error: 'not_found' });
      return send(res, 200, html, 'text/html; charset=utf-8');
    }
    if (req.method === 'GET' && (url.pathname === '/clinic' || url.pathname === '/clinic.html' || url.pathname === '/start' || packForPath(url.pathname))) { // one page per industry: /clinic, /Realestate, …
      return send(res, 200, await fs.readFile(path.join(dir, 'clinic.html')), 'text/html; charset=utf-8');
    }
    if (req.method === 'GET' && /^\/zips\/[a-z-]+\.zip\.txt$/.test(url.pathname)) {
      return send(res, 200, await fs.readFile(path.join(dir, url.pathname)), 'text/plain; charset=utf-8');
    }
    if (url.pathname.startsWith('/c/') || url.pathname.startsWith('/book/') || url.pathname.startsWith('/api/clinic/form/') || url.pathname.startsWith('/api/crm/v1/public/') || url.pathname.startsWith('/api/launch/public/')) {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Headers', 'content-type');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
    }
    if (url.pathname.startsWith('/p/') || url.pathname.startsWith('/t/') || url.pathname.startsWith('/c/') || url.pathname.startsWith('/book/') || url.pathname.startsWith('/s/') || url.pathname.startsWith('/api/')) {
      const body = req.method === 'GET' || req.method === 'HEAD' ? '' : await readBody(req, url.pathname === '/api/ai' ? 65536 : url.pathname === '/api/media/upload' ? 18 * 1024 * 1024 : 4 * 1024 * 1024);
      if (url.pathname === '/api/health') {
        const out = await handle({ method: 'GET', pathname: '/api/health', headers: req.headers, ip });
        return send(res, 200, { ...out, ai: Boolean(process.env.ANTHROPIC_API_KEY || process.env.OPENROUTER_API_KEY || process.env.XAI_API_KEY) || mockOn(), aiMock: mockOn() || undefined });
      }
      const out = await handle({ method: req.method, pathname: url.pathname, body, headers: req.headers, ip, query: url.searchParams });
      if (out && out.__cookie) { res.setHeader('Set-Cookie', out.__cookie); delete out.__cookie; }
      if (out && out.__redirect) { res.writeHead(302, { Location: out.__redirect, 'Cache-Control': 'no-store' }); return res.end(); }
      if (out && out.__bytes && out.__name) res.setHeader('Content-Disposition', 'attachment; filename="' + out.__name + '"');
      if (out && out.__bytes) return send(res, 200, out.__bytes, out.__type || 'application/octet-stream');
      if (out && out.__html) return send(res, out.__status || 200, out.__html, 'text/html; charset=utf-8');
      if (out && typeof out.__text === 'string') return send(res, 200, out.__text, 'text/plain; charset=utf-8');
      return send(res, 200, out);
    }
    if (req.method === 'GET' && String(req.headers.accept || '').includes('text/html')) {
      return send(res, 404, '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Page not found · AIdentify</title><link rel="stylesheet" href="/theme.css"><style>body{margin:0;font:15px/1.6 system-ui,-apple-system,sans-serif;display:grid;place-items:center;min-height:100vh;padding:24px;text-align:center}.box{max-width:440px}h1{font-size:28px;margin:0 0 8px}p{color:#666;margin:0 0 20px}.acts{display:flex;gap:10px;justify-content:center;flex-wrap:wrap}</style></head><body><main class="box"><h1>Page not found</h1><p>That link does not exist on AIdentify.</p><div class="acts"><a class="btn primary" href="/">Go to home</a><a class="btn ghost" href="/start">Sign in</a></div></main></body></html>', 'text/html; charset=utf-8');
    }
    send(res, 404, { error: 'not_found' });
  } catch (e) {
    if (e instanceof HttpError) return send(res, e.status, { error: e.code, message: e.message, ...(e.extra || {}) });
    console.error(e);
    // local server: say what broke (e.g. data folder not writable) instead of a blank "Something went wrong"
    const disk = e && ['EACCES', 'EPERM', 'EROFS', 'ENOENT', 'EINVAL', 'EBUSY', 'ENOSPC', 'EEXIST', 'ENOTDIR'].includes(e.code);
    send(res, 500, { error: 'server_error', message: disk ? `Server can't save data (${e.code}). Move the AIdentify folder to Desktop/Documents (not OneDrive or inside the zip), then run npm start again.` : 'Server error: ' + String(e && e.message || e).slice(0, 160) + ' (see the npm start window)' });
  }
}

// ---- shutdown: SIGTERM / SIGINT stop cleanly within a few seconds ----
// (Playwright installs its own SIGTERM handler that can hang on open browsers, so ours runs first and always exits.)
const timers = [];
let slackMod = null, stopping = false;
async function shutdown(sig) {
  if (stopping) return; stopping = true;
  console.log(`${sig}: shutting down`);
  const force = setTimeout(() => { console.error('Shutdown took too long, exiting.'); process.exit(1); }, 8000);
  force.unref();
  timers.forEach(clearInterval);
  server.close();
  await Promise.allSettled([
    slackMod && slackMod.stopSlack ? slackMod.stopSlack() : null,
    import('./lib/waqr.js').then((m) => m.stopAllWaqr()).catch(() => {}),
    import('./lib/browser.js').then((m) => m.closeBrowsers()).catch(() => {}),
    import('./lib/remote-browser.js').then((m) => m.closeRemoteBrowser('server shutdown')).catch(() => {}),
  ]);
  try { const st = await store(); if (st.flush) await st.flush(); } catch { /* nothing to flush */ }
  process.exit(0);
}
for (const sig of ['SIGTERM', 'SIGINT']) process.prependListener(sig, () => { void shutdown(sig); });

server.listen(PORT, HOST, async () => {
  console.log(`AIdentify running at http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`);
  { const u = String(process.env.APP_URL || '').trim();
    if (/^http:\/\//i.test(u) && !/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?\/?$/i.test(u)) console.warn(`WARNING: APP_URL is ${u} (plain http). Composio sign-in, image posting and secure cookies need https. Run: sudo bash deploy/https/setup-https.sh  (see deploy/https/README.md)`); }
  try { const st = await store();
    if (st.kind === 'file') console.log('Database: local file ' + path.join(DATA_DIR, 'kv.json') + (hostedMode() ? '' : ' (fine for one self-hosted server; for a hosted deploy set DATABASE_URL to Postgres/Neon and HOSTED=1)'));
    else { await st.init(); console.log(`Database: ${st.kind === 'neon' ? 'Neon Postgres' : 'Postgres'} (DATABASE_URL, schema ${st.schema}, driver ${st.driver})`); }
    if (st.kind === 'file') { try { await fs.mkdir(DATA_DIR, { recursive: true }); await fs.writeFile(path.join(DATA_DIR, '.write-test'), 'ok'); await fs.rm(path.join(DATA_DIR, '.write-test'), { force: true }); }
      catch (e) { console.error('\n*** Cannot write to ' + DATA_DIR + ' (' + e.code + '). Sign-in will fail.\n*** Move the folder somewhere you own (e.g. Desktop or Documents, not inside the zip / OneDrive / Program Files) and run npm start again.\n'); } } }
  catch (e) { console.error('Database error:', e.message); }
  { const on = [['ANTHROPIC_API_KEY', 'Anthropic'], ['OPENROUTER_API_KEY', 'OpenRouter'], ['OPENAI_API_KEY', 'OpenAI'], ['XAI_API_KEY', 'xAI'], ['GOOGLE_AI_API_KEY', 'Google'], ['OLLAMA_BASE_URL', 'Ollama/local']].filter(([k]) => process.env[k]).map(([, n]) => n);
    console.log(on.length ? 'AI agents: ON (' + on.join(' + ') + ')' : 'AI agents: OFF (add OPENROUTER_API_KEY or ANTHROPIC_API_KEY to .env)'); }
  // Settings saved in the app (lib/settings.js) override .env; apply them before anything else starts.
  try {
    const st = await store(); const { secret } = (await import('./lib/backend.js')).helpers;
    const S = await import('./lib/settings.js'); await S.initSettings(st, secret);
    const U = await import('./lib/usage.js'); await U.initUsage(st, { onAlert: (t) => import('./lib/slack.js').then((m) => m.notifyOwner(t)).catch(() => {}) });
    S.onSettingsChanged(async (keys) => {
      if (keys.some((k) => k.startsWith('SLACK_')) && process.env.AIDENTIFY_WORKERS !== 'off') {
        console.log('Settings: Slack settings changed, reconnecting the bot');
        const m = slackMod || await import('./lib/slack.js'); slackMod = m; await m.stopSlack(); m.startSlack().catch((e) => console.error('Slack bot failed to start:', e.message));
      }
    });
  } catch (e) { console.error('Settings failed to load (using .env only):', e.message); }
  const workers = process.env.AIDENTIFY_WORKERS !== 'off'; // off = no routines, board worker or Slack (a test copy)
  if (!workers) console.log('Workers: OFF (AIDENTIFY_WORKERS=off): routines, board worker and Slack are not started');
  if (workers) {
  // agents' scheduled routines run here every minute (on Vercel, call /api/cron/tick instead — see README)
  timers.push(setInterval(() => runDueRoutines().then((r) => { if (r.ran) console.log('Routines run:', r.ran); }).catch((e) => console.error('Routines:', e.message)), 60000));
  // task boards: interrupted tasks go back to todo, then the worker picks up todo tasks every 20 seconds
  resetBoards().catch((e) => console.error('Boards:', e.message));
  let working = false;
  timers.push(setInterval(() => { if (working) return; working = true; runBoardWorker().then((r) => { if (r.started) console.log('Board tasks started:', r.started); }).catch((e) => console.error('Board worker:', e.message)).finally(() => { working = false; }); }, 20000));
  // Slack bot in Socket Mode (lib/slack.js); stays off without its tokens
  import('./lib/slack.js').then((m) => { slackMod = m; return m.startSlack(); }).catch((e) => console.error('Slack bot failed to start:', e.message));
  import('./lib/freech.js').then((m) => m.bootFreeChannels()).catch((e) => console.error('Free channels:', String(e && e.message || e).slice(0, 200)));
  }
  // Demo account only when DEMO_MODE=1 (previews and local try-outs). The password is never printed.
  if (process.env.DEMO_MODE === '1') {
    const demoEmail = process.env.DEMO_USER_EMAIL || 'demo@aidentify.local';
    const demoPass = process.env.DEMO_USER_PASSWORD || '';
    if (!demoPass) console.warn('DEMO_MODE=1 but DEMO_USER_PASSWORD is not set: no demo account was created.');
    else try { await handle({ method: 'POST', pathname: '/api/auth/signup', body: JSON.stringify({ email: demoEmail, name: 'Demo User', password: demoPass }), headers: {}, ip: 'seed' }); }
    catch (e) { if (!(e instanceof HttpError && e.status === 409)) console.error('Demo login:', e.message); }
    console.log('Demo sign-in is on (DEMO_MODE=1) for ' + demoEmail + '. The password is the one in .env and is not printed here.');
  }
  try {
    const be = await import('./lib/backend.js');
    if (await be.setupNeeded()) console.warn(`FIRST RUN: no admin account yet. Open ${process.env.APP_URL || `http://localhost:${PORT}`}/setup and create one with this one-time setup code: ${await be.setupCode()}  (or set a strong ADMIN_PASSWORD in .env and restart). Nobody can sign in as admin until then.`);
  } catch (e) { console.error('Setup check:', e.message); }
  // Accounts live in the data folder (or the database). A redeploy that replaces this folder removes every account:
  // that is what makes "already registered" one day and "incorrect email" the next. Say where it is, every start.
  try {
    const { DATA_DIR } = await import('./lib/backend.js');
    if (process.env.DATABASE_URL) console.log('Accounts: stored in the database (DATABASE_URL). Safe across redeploys.');
    else { let n = 0; try { n = Object.keys(JSON.parse(JSON.parse(await fs.readFile(path.join(DATA_DIR, 'kv.json'), 'utf8')).as_users?.v || '{}')).length; } catch { /* first start */ }
      console.log(`Accounts: ${n} stored in ${DATA_DIR}. KEEP this folder when you redeploy (do not overwrite or delete it), or set DATABASE_URL.`); }
  } catch { /* a notice only */ }
  try { const { jpegReady } = await import('./lib/media.js'); if (await jpegReady()) console.log('Images: JPEG converter ready (Instagram photo posts)'); } catch { /* reported by jpegReady */ }
  console.log(process.env.COMPOSIO_API_KEY ? 'Connectors: Composio managed sign-in ON' : 'Connectors: own OAuth apps only (add COMPOSIO_API_KEY for managed sign-in)');
});
