// Outbound webhooks: HMAC-SHA256 signed POSTs, one delivery row per attempt. Private addresses are refused
// (SSRF guard) unless CRM_WEBHOOK_ALLOW_PRIVATE=1 (local tests only).
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import { q } from './db.js';
import { bad } from './util.js';

export const EVENTS = ['business.created', 'stage.changed', 'reply.received', 'trigger.received', 'booking.created', 'form.submitted', 'draft.sent', 'test'];
const env = (k, d = '') => (process.env[k] ?? d).toString().trim();
const PRIVATE = [/^10\./, /^127\./, /^169\.254\./, /^192\.168\./, /^172\.(1[6-9]|2\d|3[01])\./, /^0\./, /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./, /^::1$/, /^f[cd]/i, /^fe80/i, /^::ffff:(10|127|192\.168|169\.254)\./i];
export async function assertPublicUrl(u) {
  let url; try { url = new URL(u); } catch { throw bad('url must be a full web address.'); }
  if (!/^https?:$/.test(url.protocol)) throw bad('url must start with https:// or http://.');
  if (env('CRM_WEBHOOK_ALLOW_PRIVATE') === '1') return url;
  if (url.protocol !== 'https:') throw bad('url must use https://.');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const addrs = net.isIP(host) ? [host] : (await dns.lookup(host, { all: true }).catch(() => [])).map((a) => a.address);
  if (!addrs.length) throw bad('That host name does not resolve.');
  if (addrs.some((a) => PRIVATE.some((rx) => rx.test(a))) || host === 'localhost') throw bad('Webhooks cannot point at private or local addresses.');
  return url;
}
export const sign = (secret, body) => 'sha256=' + crypto.createHmac('sha256', secret).update(body).digest('hex');

export async function deliver(hook, event, data) {
  const payload = { event, at: new Date().toISOString(), data };
  const body = JSON.stringify(payload);
  let status = null, ok = false, error = '';
  try {
    await assertPublicUrl(hook.url);
    const r = await fetch(hook.url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-aidentify-event': event, 'x-aidentify-signature': sign(hook.secret, body) }, body, signal: AbortSignal.timeout(Number(env('CRM_WEBHOOK_TIMEOUT_MS', '4000'))), redirect: 'manual' });
    status = r.status; ok = r.status >= 200 && r.status < 300;
    if (!ok) error = 'HTTP ' + r.status;
  } catch (e) { error = String(e.message || e).slice(0, 300); }
  await q('insert into webhook_delivery (workspace_id, webhook_id, event, status_code, ok, error, payload) values ($1,$2,$3,$4,$5,$6,$7)', [hook.workspace_id, hook.id, event, status, ok, error, body]);
  return { ok, status, error };
}
// Fire and record. Callers do not wait on it; tests wait with ?wait or by polling deliveries.
const pending = new Set();
export function dispatch(ws, event, data) {
  const p = (async () => {
    const hooks = await q("select * from webhook where workspace_id = $1 and active and ($2 = any(events) or '*' = any(events))", [ws, event]);
    for (const h of hooks) await deliver(h, event, data);
  })().catch((e) => console.error('CRM webhook:', e.message)).finally(() => pending.delete(p));
  pending.add(p); return p;
}
export const settleWebhooks = () => Promise.all([...pending]);
