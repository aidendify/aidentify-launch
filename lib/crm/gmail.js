// Gmail reply and bounce matching. Input is connector-shaped messages:
//   { id, threadId, from, to, subject, date, inReplyTo?, references?, body, headers?: { 'auto-submitted'? } }
// A routine (or a later Gmail connector) passes them to POST /email/sync. A fixture provider reads CRM_GMAIL_FIXTURE.
import fs from 'node:fs/promises';
const env = (k, d = '') => (process.env[k] ?? d).toString().trim();

export const addrOf = (s) => { const m = String(s || '').match(/<([^>]+)>/) || String(s || '').match(/([^\s<>"]+@[^\s<>"]+)/); return m ? m[1].trim().toLowerCase() : ''; };
const BOUNCE_FROM = /(mailer-daemon|postmaster)@/i;
const BOUNCE_SUBJ = /(delivery status notification|undeliver|delivery has failed|failure notice|returned mail|mail delivery failed|address not found)/i;
const AUTO_SUBJ = /(auto(matic)?[- ]?(reply|response)|out of (the )?office|thank you for (contacting|your (email|message|enquiry|inquiry))|we have received your)/i;
export function classify(m) {
  const from = addrOf(m.from), subj = String(m.subject || '');
  if (BOUNCE_FROM.test(from) || BOUNCE_SUBJ.test(subj)) {
    const emails = [...String(m.body || '').matchAll(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g)].map((x) => x[0].toLowerCase()).filter((e) => !BOUNCE_FROM.test(e));
    return { kind: 'bounce', from, failed: [...new Set(emails)] };
  }
  const auto = String((m.headers || {})['auto-submitted'] || '').toLowerCase();
  if ((auto && auto !== 'no') || AUTO_SUBJ.test(subj)) return { kind: 'auto', from };
  return { kind: 'reply', from };
}
export async function fixtureMessages() {
  const f = env('CRM_GMAIL_FIXTURE'); if (!f) return [];
  const d = JSON.parse(await fs.readFile(f, 'utf8'));
  return Array.isArray(d) ? d : d.messages || [];
}
