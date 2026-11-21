import { q } from './db.js';
const SECRETISH = /secret|password|token|key/i;
export async function audit(ctx, action, entity, detail = {}) {
  const clean = {}; for (const [k, v] of Object.entries(detail || {}).slice(0, 30)) clean[k] = SECRETISH.test(k) ? '[hidden]' : (typeof v === 'string' ? v.slice(0, 300) : v);
  await q('insert into audit_log (workspace_id, actor, action, entity, entity_id, detail) values ($1,$2,$3,$4,$5,$6)', [ctx.ws, ctx.actor, action.slice(0, 120), String(entity).slice(0, 200), '', JSON.stringify(clean).slice(0, 4000)]);
}
