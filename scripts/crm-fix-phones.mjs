// One-off repair: phone / WhatsApp handles imported from spreadsheet number cells ("917799888879.0").
import { q, closePool } from '../lib/crm/db.js';
import { cleanPhoneText, normPhone } from '../lib/crm/util.js';
const rows = await q("select id, value, norm from handle where kind in ('phone','whatsapp')");
let fixed = 0, clash = 0;
for (const r of rows) {
  const value = cleanPhoneText(r.value), norm = normPhone(value);
  if (!norm || (value === r.value && norm === r.norm)) continue;
  try { await q('update handle set value = $2, norm = $3 where id = $1', [r.id, value, norm]); fixed++; } catch (e) { if (e.code === '23505') clash++; else throw e; }
}
console.log(JSON.stringify({ checked: rows.length, fixed, clash }));
await closePool();
