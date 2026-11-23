// Launch HTTP API: generate, edit, preview, publish, domains, plans, and public form posts.
import { publicPacks } from '../clinic-packs.js';
import { buildSite, editSite, restoreVersion } from './site.js';
import { queuePublish, queueDomain, markDomainVerified } from './agent.js';
import { renderPreview, htmlForSlug, ownerForPublicLead } from './hosts.js';
import { readSite, readPlan, writePlan, readLeads, aiUsed } from './store.js';
import { publicPlans, aiCap, razorpayStub, PLAN_TEAM, teamOpen, teamUnlocked } from './plans.js';
import { cleanLead, saveSiteLead } from './leads.js';
import { dnsRecords } from './domains.js';

const viewSite = (site) => site && ({
  id: site.id, slug: site.slug, status: site.status, host: site.host || '', prompt: site.prompt,
  content: site.content, messages: site.messages || [],
  versions: (site.versions || []).map((v) => ({ id: v.id, at: v.at, note: v.note })),
  domain: site.domain || null, updatedAt: site.updatedAt, publishedAt: site.publishedAt || null,
  pendingPublish: site.pendingPublish || '',
});

async function accountView(st, email, name) {
  try { const { ensureWebsiteAgent } = await import('./site.js'); await ensureWebsiteAgent(st, email); } catch { /* the workplace list still works without it */ }
  const site = await readSite(st, email);
  const plan = await readPlan(st, email);
  const open = teamOpen(plan);
  const leads = await readLeads(st, email);
  return {
    plan, plans: publicPlans(), unlocked: teamUnlocked(),
    usage: { calls: await aiUsed(st, email), cap: aiCap(open ? PLAN_TEAM : plan) },
    site: viewSite(site),
    leads: leads.slice(0, 20).map((l) => ({ id: l.id, at: l.at, name: l.name, email: l.email, phone: l.phone, message: l.message, crm: l.crm || null })),
    team: publicPacks().map((p) => ({ id: p.id, title: p.title, blurb: p.blurb, path: p.path, agents: p.agents, locked: !open })),
    owner: name || '',
    email,
  };
}

export async function launchPublic({ method, pathname, body, headers, st, secret, HttpError }) {
  if (method === 'GET' && /^\/s\/[a-z0-9-]{2,40}$/.test(pathname)) {
    const html = await htmlForSlug(st, pathname.split('/')[2], await secret());
    if (!html) throw new HttpError(404, 'not_found', 'That site is not published.');
    return { __html: html };
  }
  if (pathname === '/api/launch/public/lead' && method === 'POST') {
    let parsed = {};
    try { parsed = typeof body === 'string' ? JSON.parse(body || '{}') : (body || {}); } catch { throw new HttpError(400, 'bad_json', 'Send JSON.'); }
    let lead;
    try { lead = cleanLead(parsed); } catch (e) { throw new HttpError(e.status || 400, e.code || 'bad_lead', e.message); }
    const sec = await secret();
    const owner = await ownerForPublicLead(st, { hostHeader: headers['x-forwarded-host'] || headers.host, slug: parsed.slug, sig: parsed.sig, secret: sec });
    if (!owner) throw new HttpError(404, 'not_found', 'This form is not live.');
    const saved = await saveSiteLead(st, owner.email, owner.site, lead);
    return { ok: true, crm: saved.crm.ok === true };
  }
  return undefined;
}

export async function launchRoutes({ method, pathname, json, st, email, name, secret, HttpError }) {
  if (!pathname.startsWith('/api/launch')) return undefined;
  const fail = (e) => { throw new HttpError(e.status || 400, e.code || 'bad_request', e.message || 'Could not do that.'); };
  if (pathname === '/api/launch' && method === 'GET') return accountView(st, email, name);
  if (pathname === '/api/launch/preview' && method === 'GET') {
    const site = await readSite(st, email);
    if (!site) throw new HttpError(404, 'no_site', 'Build a website first.');
    return { __html: renderPreview(site) };
  }
  if (pathname === '/api/launch/generate' && method === 'POST') {
    try { const out = await buildSite(st, email, json().prompt || json().description, json().template); return { site: viewSite(out.site), ai: out.ai }; }
    catch (e) { fail(e); }
  }
  if (pathname === '/api/launch/edit' && method === 'POST') {
    try { const out = await editSite(st, email, json().text || json().instruction); return { site: viewSite(out.site), note: out.note }; }
    catch (e) { fail(e); }
  }
  if (pathname === '/api/launch/restore' && method === 'POST') {
    try { return { site: viewSite(await restoreVersion(st, email, String(json().id || ''))) }; }
    catch (e) { fail(e); }
  }
  if (pathname === '/api/launch/publish' && method === 'POST') {
    try { return await queuePublish(st, email); } catch (e) { fail(e); }
  }
  if (pathname === '/api/launch/domain' && method === 'GET') {
    const site = await readSite(st, email);
    return { domain: (site && site.domain) || null };
  }
  if (pathname === '/api/launch/domain' && method === 'POST') {
    try {
      const queued = await queueDomain(st, email, json().domain);
      return queued;
    } catch (e) { fail(e); }
  }
  if (pathname === '/api/launch/domain/preview' && method === 'POST') {
    try { return dnsRecords(json().domain); } catch (e) { fail(e); }
  }
  if (pathname === '/api/launch/domain/verify' && method === 'POST') {
    try { return await markDomainVerified(st, email); } catch (e) { fail(e); }
  }
  if (pathname === '/api/launch/upgrade' && method === 'POST') {
    let payment;
    try { payment = razorpayStub({ email, plan: PLAN_TEAM }); }
    catch (e) { throw new HttpError(e.status || 400, e.code || 'bad_payment', e.message); }
    await writePlan(st, email, PLAN_TEAM);
    return { plan: PLAN_TEAM, payment, team: (await accountView(st, email, name)).team };
  }
  return undefined;
}
