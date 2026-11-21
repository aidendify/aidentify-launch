// Create, edit, and version one website per account.
import crypto from 'node:crypto';
import { fillContent, applyInstruction, draftFromPrompt } from './generate.js';
import { claimSlug, readSite, writeSite } from './store.js';

const clip = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

export function snapshot(site, note) {
  const versions = site.versions || [];
  versions.push({ id: 'v' + crypto.randomBytes(3).toString('hex'), at: Date.now(), note: note || 'Saved', template: site.content.template, content: site.content, prompt: site.prompt });
  site.versions = versions.slice(-30);
}

export async function ensureWebsiteAgent(st, email) {
  const key = 'as_data:' + email;
  let data = {};
  try { data = JSON.parse((await st.get(key))?.v || '{}') || {}; } catch { data = {}; }
  if (!Array.isArray(data.agents)) data.agents = [];
  if (data.agents.some((a) => a && a.kind === 'website')) return;
  const id = data.agents.reduce((m, a) => Math.max(m, Number(a && a.id) || 0), 0) + 1;
  data.agents.push({ id, name: 'Website', kind: 'website', label: 'Your website', d: 'Builds and updates the business website. Publishing and domain changes wait for the owner to approve.', on: true });
  await st.put(key, JSON.stringify(data), Date.now());
}

export function freshSite(email, prompt, content) {
  return {
    id: 'site' + crypto.randomBytes(3).toString('hex'),
    email,
    slug: '',
    status: 'draft',
    prompt: clip(prompt, 2000),
    content,
    messages: [],
    versions: [],
    host: '',
    domain: null,
    pendingPublish: '',
    updatedAt: Date.now(),
  };
}

export async function buildSite(st, email, prompt, template) {
  const text = clip(prompt, 2000);
  if (text.length < 8) { const e = new Error('Describe the business in a sentence or two.'); e.status = 400; e.code = 'short_prompt'; throw e; }
  const filled = await fillContent(st, email, text, template);
  let site = await readSite(st, email);
  if (site) snapshot(site, 'Before a new draft');
  else site = freshSite(email, text, filled.content);
  site.prompt = text;
  site.content = filled.content;
  site.updatedAt = Date.now();
  if (!site.slug) site.slug = await claimSlug(st, email, filled.content.businessName);
  site.messages = (site.messages || []).concat([{ role: 'user', text, at: Date.now() }, { role: 'assistant', text: filled.ai.cached ? 'Brought back the saved draft for that description.' : 'Here is a first version. Tell me what to change.', at: Date.now() }]).slice(-40);
  await writeSite(st, email, site);
  await ensureWebsiteAgent(st, email);
  return { site, ai: filled.ai };
}

export async function editSite(st, email, instruction) {
  const site = await readSite(st, email);
  if (!site) { const e = new Error('Build a website first.'); e.status = 400; e.code = 'no_site'; throw e; }
  const say = clip(instruction, 500);
  if (!say) { const e = new Error('Say what you want changed.'); e.status = 400; e.code = 'empty'; throw e; }
  snapshot(site, 'Before edit');
  let applied = applyInstruction(site.content, say);
  let note = applied.note;
  if (!applied.handled) {
    const filled = await fillContent(st, email, site.prompt + '\nChange: ' + say, site.content.template);
    if (filled.ai.used || filled.ai.cached) {
      applied = { content: { ...filled.content, template: site.content.template, gallery: site.content.gallery }, note: 'Updated the page from your note.' };
      note = applied.note;
    } else {
      note = 'I kept the page as it is. Try "change the headline to ..." or "add a gallery".';
      applied = { content: site.content };
    }
  }
  site.content = applied.content;
  site.updatedAt = Date.now();
  site.messages = (site.messages || []).concat([{ role: 'user', text: say, at: Date.now() }, { role: 'assistant', text: note, at: Date.now() }]).slice(-40);
  await writeSite(st, email, site);
  return { site, note };
}

export async function restoreVersion(st, email, id) {
  const site = await readSite(st, email);
  if (!site) { const e = new Error('Build a website first.'); e.status = 400; e.code = 'no_site'; throw e; }
  const v = (site.versions || []).find((x) => x.id === id);
  if (!v) { const e = new Error('That version is not here.'); e.status = 404; e.code = 'not_found'; throw e; }
  snapshot(site, 'Before restore');
  site.content = v.content;
  site.prompt = v.prompt || site.prompt;
  site.updatedAt = Date.now();
  await writeSite(st, email, site);
  return site;
}

export { draftFromPrompt };
