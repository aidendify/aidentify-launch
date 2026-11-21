// A published site's contact form lands in the account inbox and, when the CRM is on, in the CRM.
import crypto from 'node:crypto';
import { crmEnabled } from '../crm/db.js';
import { pushLead } from './store.js';

const clip = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

export function cleanLead(body) {
  const b = body || {};
  if (b.website_url) { const e = new Error('Something went wrong.'); e.status = 400; e.code = 'spam'; throw e; }
  const name = clip(b.name, 120);
  const email = clip(b.email, 160).toLowerCase();
  const phone = clip(b.phone, 40);
  const message = clip(b.message, 2000);
  if (!name) { const e = new Error('Add your name.'); e.status = 400; e.code = 'bad_lead'; throw e; }
  if (!email && !phone) { const e = new Error('Add an email or a phone number.'); e.status = 400; e.code = 'bad_lead'; throw e; }
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { const e = new Error('That email does not look right.'); e.status = 400; e.code = 'bad_lead'; throw e; }
  return { name, email, phone, message, business: clip(b.business, 120) };
}

export async function saveSiteLead(st, email, site, lead) {
  const row = { id: 'ld' + crypto.randomBytes(4).toString('hex'), at: Date.now(), slug: site.slug, ...lead, crm: null };
  let crm = { ok: false, reason: 'crm_off' };
  if (crmEnabled()) {
    try {
      const { workspaceForOwner } = await import('../crm/index.js');
      const { createBusiness } = await import('../crm/records.js');
      const ws = await workspaceForOwner(email, site.content && site.content.businessName);
      const handles = [lead.email && { kind: 'email', value: lead.email }, lead.phone && { kind: 'phone', value: lead.phone }].filter(Boolean);
      const biz = await createBusiness(ws, 'site:' + site.slug, {
        name: lead.business || lead.name,
        source: 'Website form: ' + site.slug,
        notes: lead.message || '',
        handles,
        tags: ['website-lead'],
      }, { upsert: true });
      crm = { ok: true, business_id: biz.id, created: biz.created };
    } catch (e) {
      crm = { ok: false, reason: e.code || 'crm_error', message: String(e.message || e).slice(0, 180) };
    }
  }
  row.crm = crm.ok ? { business_id: crm.business_id, created: crm.created } : { error: crm.reason || 'crm_error' };
  await pushLead(st, email, row);
  return { lead: row, crm };
}
