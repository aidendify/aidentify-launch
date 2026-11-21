// The Website agent: build, edit, and ask before anything is published or a domain is attached.
import crypto from 'node:crypto';
import { addApproval } from '../appr-store.js';
import { fillContent, applyInstruction, draftFromPrompt } from './generate.js';
import { attachDomain, dnsRecords, verifyDns } from './domains.js';
import { bindHost, readSite, writeSite } from './store.js';
import { publicHost } from './hosts.js';

const clip = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

function uid() { return crypto.randomBytes(5).toString('hex'); }

export async function queuePublish(st, email) {
  const site = await readSite(st, email);
  if (!site) { const e = new Error('Build a website first.'); e.status = 400; e.code = 'no_site'; throw e; }
  const id = 'a' + uid();
  const host = publicHost(site.slug);
  await addApproval(st, email, { id, aid: 'website', app: 'website', kind: 'site_publish', summary: `Publish ${site.content.businessName} at ${host}`, status: 'pending', at: Date.now(), slug: site.slug });
  site.status = site.status === 'live' ? 'live' : 'pending';
  site.pendingPublish = id;
  await writeSite(st, email, site);
  return { approvalId: id, host, message: `Waiting for your approval to publish at ${host}.` };
}

export async function queueDomain(st, email, domain) {
  const site = await readSite(st, email);
  if (!site || site.status !== 'live') { const e = new Error('Publish the website before connecting a domain.'); e.status = 400; e.code = 'not_live'; throw e; }
  let guide;
  try { guide = dnsRecords(domain); }
  catch (e) { e.status = e.status || 400; throw e; }
  const id = 'a' + uid();
  await addApproval(st, email, { id, aid: 'website', app: 'website', kind: 'domain_connect', summary: `Connect ${guide.domain} to ${site.content.businessName}`, status: 'pending', at: Date.now(), domain: guide.domain });
  site.domain = { name: guide.domain, status: 'pending_approval', records: guide.records, approvalId: id };
  await writeSite(st, email, site);
  return { approvalId: id, records: guide.records, domain: guide.domain, message: `Waiting for your approval to connect ${guide.domain}.` };
}

export async function applyLaunchApproval({ st, email, approval }) {
  const site = await readSite(st, email);
  if (!site) throw new Error('The website is no longer here.');
  if (approval.kind === 'site_publish') {
    const host = publicHost(site.slug);
    await bindHost(st, host, email);
    site.status = 'live';
    site.publishedAt = Date.now();
    site.host = host;
    site.pendingPublish = '';
    await writeSite(st, email, site);
    return 'Published at ' + host;
  }
  if (approval.kind === 'domain_connect') {
    const domain = approval.domain || (site.domain && site.domain.name);
    if (!domain) throw new Error('No domain was on that approval.');
    const attached = await attachDomain(domain);
    const guide = dnsRecords(domain);
    site.domain = { name: domain, status: 'pending_dns', records: guide.records, provider: attached, approvalId: approval.id, ssl: attached.ssl || 'pending' };
    await writeSite(st, email, site);
    return attached.message || ('Domain ' + domain + ' is waiting for DNS.');
  }
  throw new Error('Unknown website approval.');
}

export async function markDomainVerified(st, email) {
  const site = await readSite(st, email);
  if (!site || !site.domain || !site.domain.name) { const e = new Error('No domain is waiting.'); e.status = 400; e.code = 'no_domain'; throw e; }
  if (site.domain.status === 'pending_approval') { const e = new Error('Approve the domain change first.'); e.status = 409; e.code = 'needs_approval'; throw e; }
  const result = await verifyDns(site.domain.name);
  if (result.verified) {
    await bindHost(st, site.domain.name, email);
    const labels = site.domain.name.split('.');
    if (!site.domain.name.startsWith('www.') && labels.length <= 2) await bindHost(st, 'www.' + site.domain.name, email);
    site.domain.status = 'verified';
    site.domain.verifiedAt = Date.now();
    site.domain.checks = result.checks;
    if (site.domain.provider && site.domain.provider.provider === 'vercel' && site.domain.provider.status === 'attached') site.domain.ssl = 'active';
    await writeSite(st, email, site);
  } else {
    site.domain.checks = result.checks;
    await writeSite(st, email, site);
  }
  return { ...result, status: site.domain.status };
}
export function websiteTools({ st, email }) {
  return [
    { name: 'build_website', description: 'Create or rebuild the customer website from a plain description. Picks a template and writes the words. Does not publish.', schema: { type: 'object', properties: { description: { type: 'string' }, template: { type: 'string' } }, required: ['description'] },
      run: async (input) => { const { buildSite } = await import('./site.js'); const out = await buildSite(st, email, input.description, input.template); return `Draft ready: ${out.site.content.businessName} (${out.site.content.template}). Not published.`; } },
    { name: 'edit_website', description: 'Change the current website from a plain instruction such as "change the headline to ...". Does not publish.', schema: { type: 'object', properties: { instruction: { type: 'string' } }, required: ['instruction'] },
      run: async (input) => { const { editSite } = await import('./site.js'); const out = await editSite(st, email, input.instruction); return out.note || 'Updated the draft. Not published.'; } },
    { name: 'publish_website', description: 'Ask the owner to publish the website on its link. Nothing goes live until they approve.', schema: { type: 'object', properties: {} },
      run: async () => (await queuePublish(st, email)).message },
    { name: 'connect_domain', description: 'Ask the owner to connect a domain they already own. Show them the DNS records. Nothing is attached until they approve.', schema: { type: 'object', properties: { domain: { type: 'string' } }, required: ['domain'] },
      run: async (input) => { const out = await queueDomain(st, email, input.domain); return out.message + ' Records: ' + out.records.map((r) => r.type + ' ' + r.host + ' -> ' + r.value).join('; '); } },
  ];
}

export { fillContent, applyInstruction, draftFromPrompt, clip };
