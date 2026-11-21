// Calendar sync interface for bookings. Provider "none" leaves bookings as sync_status=pending (default);
// "fixture" appends events to CRM_CALENDAR_FIXTURE_OUT. Google Calendar is a later provider behind the same call.
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
const env = (k, d = '') => (process.env[k] ?? d).toString().trim();
export async function createEvent(ev) {
  const p = env('CRM_CALENDAR_SYNC', 'none');
  if (p === 'fixture') { const id = 'evt_' + crypto.randomBytes(6).toString('hex'); await fs.appendFile(env('CRM_CALENDAR_FIXTURE_OUT', '/tmp/crm-calendar-events.jsonl'), JSON.stringify({ id, ...ev }) + '\n'); return { status: 'synced', id }; }
  return { status: 'pending', id: '' };
}
