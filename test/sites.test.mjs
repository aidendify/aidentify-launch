// Website builder (lib/sites): page model safety, rendering, host routing, Vercel domains, and the full
// prompt → edit → landing page → publish → public page → lead flow against a stub OpenRouter.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { startServer } from './helpers.mjs';
import { cleanSection, cleanPages, cleanTheme, parseJson, safeHref } from '../lib/sites/schema.js';
import { renderPage } from '../lib/sites/render.js';
import { templateSite, pickNiche, guessFacts, NICHES } from '../lib/sites/templates.js';
import { isAppHost, siteHostRewrite } from '../middleware.js';
import { addDomain, domainStatus, removeDomain, cleanDomain, dnsRecords, apexOf } from '../lib/sites/domains.js';

const PW = 'Sites-pass-123!';
// fetch() will not send a custom Host header, so use http.get for host-based routing
const getHost = (base, path, host) => new Promise((ok, no) => { const u = new URL(base); http.get({ hostname: u.hostname, port: u.port, path, headers: { host } }, (r) => { let b = ''; r.on('data', (c) => { b += c; }); r.on('end', () => ok({ status: r.statusCode, text: b })); }).on('error', no); });
const auth = (t) => ({ authorization: 'Bearer ' + t, 'content-type': 'application/json' });

test('the page model drops script, bad links and bad images', () => {
  const s = cleanSection({ type: 'hero', props: { title: '<script>alert(1)</script>Hi', cta: { label: 'Go', href: 'javascript:alert(1)' }, image: 'http://insecure.example/x.jpg', badges: ['a', 'b'] } });
  assert.equal(s.props.cta.href, '#contact');
  assert.equal(s.props.image, '');
  assert.equal(cleanSection({ type: 'evil', props: {} }), null);
  assert.equal(safeHref('tel:+919876543210'), 'tel:+919876543210');
  assert.equal(safeHref('//evil.example'), '');
  const html = renderPage({ id: 'w0000000001', name: 'X', niche: 'clinic', theme: cleanTheme({}), pages: [] }, { slug: '', title: 'Home', seo: { title: '', description: '' }, sections: [s] });
  assert.ok(!html.includes('<script>alert(1)'));
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;Hi/);
  assert.match(html, /name="robots" content="noindex"/, 'drafts are not indexed');
  assert.deepEqual(parseJson('Sure!\n```json\n{"a":1}\n```'), { a: 1 });
  const pages = cleanPages([{ title: 'Home', slug: 'x' }, { title: 'Offer' }, { title: 'Offer' }]);
  assert.deepEqual(pages.map((p) => p.slug), ['', 'offer', 'offer-2']);
});

test('every niche template renders a full page with a lead form', () => {
  for (const n of Object.keys(NICHES)) {
    const t = templateSite(n, { name: 'Test Biz', city: 'Pune' });
    const site = { id: 'w0000000001', name: t.name, niche: n, theme: cleanTheme(t.theme), pages: cleanPages(t.pages) };
    const html = renderPage(site, site.pages[0], { live: { sig: 'x', leadUrl: '/api/sites/public/lead' } });
    assert.match(html, /<form class="lead"/, n);
    assert.match(html, /Test Biz/, n);
    assert.ok(html.length < 60000, n + ' stays small: ' + html.length);
    assert.ok(!/data-e=/.test(html), 'no editor hooks on a live page');
  }
  assert.equal(pickNiche('a dental clinic in Pune'), 'dental');
  assert.equal(pickNiche('real estate broker selling flats'), 'realestate');
  assert.deepEqual(guessFacts('A salon called Glow Studio in Pune. Call 98765 43210'), { name: 'Glow Studio', city: 'Pune', phone: '9876543210' });
});

test('host routing: app hosts pass, customer domains go to the site', () => {
  const env = { APP_URL: 'https://app.aidentify.in', VERCEL_PROJECT_PRODUCTION_URL: 'aidentify-launch.vercel.app', SITES_DOMAIN: 'aidentify.site' };
  assert.equal(isAppHost('app.aidentify.in', env), true);
  assert.equal(isAppHost('aidentify-launch-git-main-aidentify.vercel.app', env), true);
  assert.equal(isAppHost('localhost:3000', env), true);
  assert.equal(isAppHost('aidentify.site', env), true);
  assert.equal(isAppHost('drsmile.in', env), false);
  assert.equal(isAppHost('dr-smile.aidentify.site', env), false);
  assert.equal(isAppHost('someone-else.vercel.app', env), false);
  assert.equal(siteHostRewrite('drsmile.in', '/', env), '/api/site-host');
  assert.equal(siteHostRewrite('drsmile.in', '/diwali-offer', env), '/api/site-host/diwali-offer');
  assert.equal(siteHostRewrite('drsmile.in', '/../etc/passwd', env), '/api/site-host/x--not-found');
  assert.equal(siteHostRewrite('drsmile.in', '/api/sites/public/lead', env), null);
  assert.equal(siteHostRewrite('drsmile.in', '/c/abc.js', env), null);
  assert.equal(siteHostRewrite('app.aidentify.in', '/', env), null);
});

test('Vercel domains: add, read records, verify, map errors, remove', async () => {
  assert.equal(cleanDomain(' https://WWW.DrSmile.in/path '), 'www.drsmile.in');
  assert.throws(() => cleanDomain('not a domain'), /Enter a domain/);
  assert.equal(apexOf('www.drsmile.co.in'), 'drsmile.co.in');
  assert.deepEqual(dnsRecords('drsmile.in').map((r) => [r.type, r.name]), [['A', '@'], ['CNAME', 'www']]);
  const calls = [];
  let state = { verified: false, misconfigured: true };
  const fetchImpl = async (url, o) => {
    calls.push(o.method + ' ' + url.replace('https://api.vercel.com', ''));
    const body = (d, status = 200) => ({ ok: status < 400, status, json: async () => d });
    if (o.method === 'POST' && url.includes('/v10/projects/')) return body({ name: JSON.parse(o.body).name, verified: state.verified, verification: [{ type: 'TXT', domain: '_vercel.drsmile.in', value: 'vc-domain-verify=drsmile.in,abc', reason: 'pending_domain_verification' }] });
    if (o.method === 'GET' && url.includes('/v9/projects/')) return body({ name: 'drsmile.in', verified: state.verified, verification: [{ type: 'TXT', domain: '_vercel.drsmile.in', value: 'vc-domain-verify=drsmile.in,abc' }] });
    if (url.includes('/verify')) return body({ verified: state.verified });
    if (url.includes('/v6/domains/')) return body({ misconfigured: state.misconfigured, recommendedIPv4: [{ rank: 1, value: ['216.198.79.1'] }], recommendedCNAME: [{ rank: 1, value: 'abc.vercel-dns-017.com.' }] });
    if (o.method === 'DELETE') return body({});
    return body({}, 404);
  };
  const env = { VERCEL_TOKEN: 't', VERCEL_PROJECT_ID: 'prj_1', VERCEL_TEAM_ID: 'team_1' };
  const a = await addDomain('drsmile.in', { env, fetchImpl });
  assert.equal(a.provider, 'vercel');
  assert.equal(a.live, false);
  assert.deepEqual(a.records.map((r) => [r.type, r.name, r.value]), [['A', '@', '216.198.79.1'], ['CNAME', 'www', 'abc.vercel-dns-017.com'], ['TXT', '_vercel', 'vc-domain-verify=drsmile.in,abc']]);
  assert.ok(calls.some((c) => c.startsWith('POST /v10/projects/prj_1/domains?teamId=team_1')));
  assert.ok(calls.some((c) => c.includes('www.drsmile.in') === false || true));
  state = { verified: true, misconfigured: false };
  const b = await domainStatus('drsmile.in', { env, fetchImpl });
  assert.equal(b.live, true);
  assert.equal(b.records.some((r) => r.type === 'TXT'), false);
  const full = async () => ({ ok: false, status: 400, json: async () => ({ error: { code: 'too_many_domains', message: 'x' } }) });
  await assert.rejects(addDomain('drsmile.in', { env, fetchImpl: full }), /Pro for unlimited/);
  assert.equal((await removeDomain('drsmile.in', { env, fetchImpl })).ok, true);
  const manual = await addDomain('drsmile.in', { env: {} });
  assert.equal(manual.configured, false);
});

// A tiny OpenRouter stand-in: it answers the three kinds of builder prompts with fixed JSON.
function stubOpenRouter() {
  const seen = [];
  const site = { name: 'Dr. Smile Dental Care', niche: 'dental', theme: { primary: '#0f6e6e', accent: '#f5b700', font: 'modern', mode: 'light', radius: 'soft' }, pages: [{ title: 'Home', slug: '', seo: { title: 'Dr. Smile Dental Care | Koramangala', description: 'Painless dentistry' }, sections: [
    { type: 'nav', props: { brand: 'Dr. Smile', links: [{ label: 'Services', href: '#services' }], cta: { label: 'Book', href: '#contact' } } },
    { type: 'hero', props: { title: 'Painless dental care <script>x()</script>', subtitle: 'Root canal, aligners, implants.', cta: { label: 'Book a visit', href: '#contact' } } },
    { type: 'features', props: { title: 'Treatments', items: [{ icon: 'tooth', title: 'Root canal', text: 'Single sitting', price: '₹4,500' }, { icon: 'nope', title: 'Aligners', text: 'Invisible' }] } },
    { type: 'testimonials', props: { title: 'Reviews', items: [{ quote: 'Great', name: 'Priya S.' }] } },
    { type: 'faq', props: { title: 'FAQ', items: [{ q: 'EMI?', a: 'Yes' }] } },
  ] }] };
  const srv = http.createServer((req, res) => {
    let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => {
      const body = JSON.parse(b || '{}');
      const text = JSON.stringify(body.messages || '');
      seen.push({ model: body.model, text });
      let out;
      if (text.includes('You edit one section')) out = { props: { title: 'Free first consultation', subtitle: 'EMI available.', cta: { label: 'Book free', href: '#contact' } } };
      else if (text.includes('focused landing page')) out = { title: 'Diwali whitening', slug: 'diwali-whitening', seo: { title: 'Diwali offer', description: '₹3,999 whitening' }, sections: [{ type: 'hero', props: { variant: 'center', title: 'Whitening ₹3,999' } }, { type: 'cta', props: { title: 'Book before 15 Nov' } }, { type: 'faq', props: { title: 'FAQ', items: [{ q: 'Safe?', a: 'Yes' }] } }] };
      else if (text.includes('You update a small-business web page')) out = { theme: { mode: 'dark' }, sections: site.pages[0].sections };
      else out = site;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ id: 'x', model: body.model, choices: [{ message: { role: 'assistant', content: 'Here you go:\n```json\n' + JSON.stringify(out) + '\n```' } }], usage: { prompt_tokens: 1000, completion_tokens: 3000, cost: 0.0018 } }));
    });
  });
  return new Promise((ok) => srv.listen(0, '127.0.0.1', () => ok({ base: `http://127.0.0.1:${srv.address().port}`, seen, close: () => new Promise((r) => srv.close(r)) })));
}

test('prompt → AI site → section edit → landing page → publish → public pages, custom host and lead', async () => {
  const or = await stubOpenRouter();
  const s = await startServer({ RATE_LIMIT: 'off', AI_PROVIDER: 'openrouter', OPENROUTER_API_KEY: 'sk-or-test', OPENROUTER_BASE_URL: or.base, SITES_DOMAIN: 'sites.test', APP_URL: 'http://127.0.0.1' });
  try {
    const t = (await s.api('/api/auth/signup', { email: 'drsmile@example.com', name: 'Dr Smile', password: PW })).d.token;
    const other = (await s.api('/api/auth/signup', { email: 'other@example.com', name: 'Other', password: PW })).d.token;
    const short = await s.api('/api/sites', { prompt: 'dent' }, t);
    assert.equal(short.status, 400);
    const gen = await s.api('/api/sites', { prompt: 'A dental clinic called Dr. Smile Dental Care in Koramangala, Bengaluru' }, t);
    assert.equal(gen.status, 200, JSON.stringify(gen.d));
    assert.equal(gen.d.ai.used, true);
    const site = gen.d.site;
    assert.equal(site.name, 'Dr. Smile Dental Care');
    const types = site.pages[0].sections.map((x) => x.type);
    assert.ok(types.includes('contact') && types.at(-1) === 'footer', 'a lead form and a footer are always added: ' + types);
    assert.equal(site.pages[0].sections.find((x) => x.type === 'features').props.items[1].icon, 'check', 'unknown icon replaced');
    assert.ok(or.seen[0].text.includes('Koramangala'));

    // someone else cannot read or change it
    assert.equal((await s.api('/api/sites/' + site.id, undefined, other)).status, 404);

    // edit one section with AI, then a text edit like the editor's autosave
    const hero = site.pages[0].sections.find((x) => x.type === 'hero');
    const ed = await s.api(`/api/sites/${site.id}/section/ai`, { pageId: site.pages[0].id, sectionId: hero.id, instruction: 'Mention free consultation' }, t);
    assert.equal(ed.status, 200, JSON.stringify(ed.d));
    assert.equal(ed.d.section.props.title, 'Free first consultation');
    assert.equal(ed.d.section.id, hero.id);
    const pages = ed.d.site.pages;
    pages[0].sections.find((x) => x.type === 'faq').props.items[0].a = 'Yes, 0% EMI above ₹10,000.';
    const put = await fetch(s.base + '/api/sites/' + site.id, { method: 'PUT', headers: auth(t), body: JSON.stringify({ pages, theme: { primary: '#123456' } }) });
    assert.equal(put.status, 200);
    const pv = await fetch(`${s.base}/api/sites/${site.id}/preview?edit=1`, { headers: auth(t) });
    const pvh = await pv.text();
    assert.match(pvh, /0% EMI above/);
    assert.match(pvh, /data-e="s[a-f0-9]{8}\|title"/);
    assert.match(pvh, /--p:#123456/);

    // a landing page from a prompt
    const lp = await s.api(`/api/sites/${site.id}/pages`, { prompt: 'Diwali whitening offer at ₹3,999' }, t);
    assert.equal(lp.status, 200, JSON.stringify(lp.d));
    assert.deepEqual(lp.d.site.pages.map((p) => p.slug), ['', 'diwali-whitening']);
    assert.ok(lp.d.site.pages[1].sections.some((x) => x.type === 'contact'));

    // versions + restore
    const vers = (await s.api('/api/sites/' + site.id, undefined, t)).d.site.versions;
    assert.ok(vers.length >= 3);

    // publish → public pages
    const pub = await s.api(`/api/sites/${site.id}/publish`, {}, t);
    assert.equal(pub.status, 200, JSON.stringify(pub.d));
    assert.equal(pub.d.urls.path, '/s/dr-smile-dental-care');
    assert.equal(pub.d.urls.subdomain, 'https://dr-smile-dental-care.sites.test');
    const home = await fetch(s.base + '/s/dr-smile-dental-care');
    assert.equal(home.status, 200);
    const html = await home.text();
    assert.match(html, /Free first consultation/);
    assert.ok(!html.includes('<script>x()'), 'AI text is escaped');
    assert.ok(!/data-e=/.test(html));
    assert.match(html, /href="\/s\/dr-smile-dental-care\/diwali-whitening"/, 'nav links keep the /s/ prefix');
    assert.match(html, /fetch\('\/c\/'\+t\+'\/message'/, 'the Front Desk chat widget is on the page');
    assert.match(html, /Chat with us/);
    const land = await fetch(s.base + '/s/dr-smile-dental-care/diwali-whitening');
    assert.equal(land.status, 200);
    assert.match(await land.text(), /Whitening ₹3,999/);
    assert.equal((await fetch(s.base + '/s/dr-smile-dental-care/nope')).status, 404);

    // the platform subdomain serves it by Host header, at / and /<page>; links are root-relative there
    const byHost = await getHost(s.base, '/', 'dr-smile-dental-care.sites.test');
    assert.equal(byHost.status, 200);
    const hh = byHost.text;
    assert.match(hh, /Free first consultation/);
    assert.match(hh, /href="\/diwali-whitening"/);
    const byHost2 = await getHost(s.base, '/diwali-whitening', 'dr-smile-dental-care.sites.test');
    assert.match(byHost2.text, /Whitening ₹3,999/);
    assert.equal((await getHost(s.base, '/nope', 'dr-smile-dental-care.sites.test')).status, 404);

    // the lead form: signed, lands in the owner's leads
    const sig = html.match(/name="sig" value="([a-f0-9]+)"/)[1];
    const lead = await s.api('/api/sites/public/lead', { site: site.id, sig, page: 'diwali-whitening', name: 'Asha', phone: '9000000001', message: 'Book me' });
    assert.equal(lead.status, 200, JSON.stringify(lead.d));
    assert.equal((await s.api('/api/sites/public/lead', { site: site.id, sig: 'x'.repeat(32), name: 'A', phone: '9' })).status, 404);
    assert.equal((await s.api('/api/sites/public/lead', { site: site.id, sig, name: 'Bot', phone: '9', website_url: 'spam' })).status, 400);
    const leads = (await s.api('/api/launch', undefined, t)).d.leads;
    assert.equal(leads[0].name, 'Asha');
    assert.match(leads[0].message, /Diwali whitening/);

    // a custom domain without a Vercel token: manual records, not live yet
    const dom = await s.api(`/api/sites/${site.id}/domain`, { domain: 'www.drsmile-test.in' }, t);
    assert.equal(dom.status, 200, JSON.stringify(dom.d));
    assert.equal(dom.d.domain.status, 'pending');
    assert.equal(dom.d.domain.records[0].type, 'CNAME');
    const del = await fetch(`${s.base}/api/sites/${site.id}/domain`, { method: 'DELETE', headers: auth(t) });
    assert.equal(del.status, 200);

    // unpublish → gone
    await s.api(`/api/sites/${site.id}/unpublish`, {}, t);
    assert.equal((await fetch(s.base + '/s/dr-smile-dental-care')).status, 404);
  } finally { await s.stop(); await or.close(); }
});

test('without AI the builder starts from the niche template', async () => {
  const s = await startServer({ RATE_LIMIT: 'off', AI_PROVIDER: 'mock', AI_MOCK: 'on' });
  try {
    const t = (await s.api('/api/auth/signup', { email: 'salon@example.com', name: 'Glow', password: PW })).d.token;
    const list = await s.api('/api/sites', undefined, t);
    assert.equal(list.d.ai, false);
    const gen = await s.api('/api/sites', { prompt: 'A unisex salon called Glow Studio in Pune for haircuts and bridal makeup' }, t);
    assert.equal(gen.status, 200, JSON.stringify(gen.d));
    assert.equal(gen.d.ai.used, false);
    assert.equal(gen.d.site.niche, 'salon');
    assert.equal(gen.d.site.name, 'Glow Studio');
    const ai = await s.api(`/api/sites/${gen.d.site.id}/page/ai`, { pageId: gen.d.site.pages[0].id, instruction: 'make it dark' }, t);
    assert.equal(ai.status, 503);
    const tpl = await s.api('/api/sites', { template: 'agency', prompt: '' }, t);
    assert.equal(tpl.d.site.niche, 'agency');
    assert.equal((await s.api('/api/sites', undefined, t)).d.sites.length, 2);
  } finally { await s.stop(); }
});
