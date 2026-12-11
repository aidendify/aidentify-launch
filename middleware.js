// Vercel Routing Middleware: send custom domains and <slug>.<SITES_DOMAIN> to the website builder's public pages.
// The app's own hosts (APP_URL, APP_HOSTS, this project's *.vercel.app URLs, localhost) pass straight through.
// server.js uses siteHostRewrite() too, so self-hosted servers follow the same rule.
export const config = { matcher: '/((?!api/|c/|book/|_vercel/).*)' };

const clean = (h) => String(h || '').split(',')[0].trim().toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '');
const hostOfUrl = (u) => { try { return u ? new URL(/^https?:/.test(u) ? u : 'https://' + u).hostname.toLowerCase() : ''; } catch { return ''; } };

export function isAppHost(hostHeader, env = {}) {
  const h = clean(hostHeader);
  if (!h || h === 'localhost' || h.endsWith('.localhost') || /^[\d.]+$/.test(h) || h.includes(':') || h.startsWith('[')) return true;
  const app = new Set([env.APP_URL, env.VERCEL_URL, env.VERCEL_BRANCH_URL, env.VERCEL_PROJECT_PRODUCTION_URL, env.PLATFORM_DOMAIN, env.SITES_DOMAIN].map(hostOfUrl).filter(Boolean));
  for (const x of String(env.APP_HOSTS || '').split(',')) if (x.trim()) app.add(clean(x));
  if (app.has(h)) return true;
  if (h.endsWith('.vercel.app')) {
    // this project's deployment and branch URLs start with the project name (e.g. aidentify-launch-git-main-…)
    const prod = hostOfUrl(env.VERCEL_PROJECT_PRODUCTION_URL || env.VERCEL_URL);
    const project = String(env.VERCEL_PROJECT_NAME || (prod.endsWith('.vercel.app') ? prod.split('.')[0].replace(/-[a-z0-9]{9}-[a-z0-9-]+$/, '') : '')).toLowerCase();
    return !project || h.startsWith(project);
  }
  return false;
}

// Returns the internal path to serve for a site host, or null to let the app handle the request.
export function siteHostRewrite(hostHeader, pathname, env = {}) {
  if (isAppHost(hostHeader, env)) return null;
  const p = String(pathname || '/');
  if (/^\/(api|c|book)\//.test(p)) return null;
  const seg = p.replace(/^\/+|\/+$/g, '').replace(/\.html?$/, '').replace(/^index$/, '');
  return '/api/site-host' + (seg ? '/' + (/^[a-z0-9-]{1,40}$/.test(seg) ? seg : 'x--not-found') : '');
}

export default function middleware(request) {
  const url = new URL(request.url);
  const to = siteHostRewrite(request.headers.get('host'), url.pathname, process.env);
  if (!to) return new Response(null, { headers: { 'x-middleware-next': '1' } });
  // Vercel hands the function the ORIGINAL url, so the target page also travels in a request header (api/index.js reads it)
  return new Response(null, { headers: { 'x-middleware-rewrite': new URL(to, url).toString(), 'x-middleware-override-headers': 'x-aidentify-site-path', 'x-middleware-request-x-aidentify-site-path': to } });
}
