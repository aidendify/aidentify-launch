// MAIL-1: the mail server settings for a business address, so the owner rarely types them.
// A business domain (you@acme.com) does not say who hosts its mail, so the domain's MX record decides; consumer
// domains are known directly. Unknown providers return no preset: the owner types the server their provider gives.
import dns from 'node:dns/promises';

export const MAIL_PROVIDERS = {
  google: { name: 'Google (Gmail / Google Workspace)', host: 'smtp.gmail.com', port: 465, imap: 'imap.gmail.com', note: 'Use an app password (myaccount.google.com/apppasswords, 2-Step Verification on).' },
  microsoft: { name: 'Microsoft 365 / Outlook', host: 'smtp.office365.com', port: 587, imap: 'outlook.office365.com', note: 'Your admin must allow "Authenticated SMTP" for this mailbox, or connect Outlook through Microsoft instead.' },
  zoho: { name: 'Zoho Mail', host: 'smtp.zoho.com', port: 465, imap: 'imap.zoho.com', note: 'Use an app-specific password if two-factor sign-in is on.' },
  zoho_in: { name: 'Zoho Mail (India)', host: 'smtp.zoho.in', port: 465, imap: 'imap.zoho.in', note: 'Use an app-specific password if two-factor sign-in is on.' },
  godaddy: { name: 'GoDaddy email', host: 'smtpout.secureserver.net', port: 465, imap: 'imap.secureserver.net', note: '' },
  hostinger: { name: 'Hostinger email', host: 'smtp.hostinger.com', port: 465, imap: 'imap.hostinger.com', note: '' },
  titan: { name: 'Titan email', host: 'smtp.titan.email', port: 465, imap: 'imap.titan.email', note: '' },
  yahoo: { name: 'Yahoo Mail', host: 'smtp.mail.yahoo.com', port: 465, imap: 'imap.mail.yahoo.com', note: 'Use an app password from Yahoo account security.' },
};
const BY_DOMAIN = { 'gmail.com': 'google', 'googlemail.com': 'google', 'outlook.com': 'microsoft', 'hotmail.com': 'microsoft', 'live.com': 'microsoft', 'msn.com': 'microsoft', 'zoho.com': 'zoho', 'zohomail.com': 'zoho', 'zoho.in': 'zoho_in', 'zohomail.in': 'zoho_in', 'yahoo.com': 'yahoo', 'yahoo.in': 'yahoo', 'yahoo.co.in': 'yahoo' };
// MX host endings -> provider
const BY_MX = [[/\.google\.com$|\.googlemail\.com$/i, 'google'], [/\.outlook\.com$|\.office365\.us$/i, 'microsoft'], [/\.zoho\.in$/i, 'zoho_in'], [/\.zoho\.(com|eu)$|\.zohomail\.com$/i, 'zoho'], [/\.secureserver\.net$/i, 'godaddy'], [/\.hostinger\.(com|in)$/i, 'hostinger'], [/\.titan\.email$/i, 'titan'], [/\.yahoodns\.net$/i, 'yahoo']];

export function providerFromMx(mxHosts) {
  for (const h of mxHosts || []) for (const [re, id] of BY_MX) if (re.test(String(h).replace(/\.$/, ''))) return id;
  return '';
}
// -> { provider, name, host, port, imap, note } or { provider:'' } when unknown
export async function guessMailServer(address, { resolveMx = dns.resolveMx } = {}) {
  const domain = String(address || '').trim().toLowerCase().split('@')[1] || '';
  if (!domain) return { provider: '' };
  let id = BY_DOMAIN[domain] || '';
  if (!id) {
    try { id = providerFromMx((await Promise.race([resolveMx(domain), new Promise((_, no) => setTimeout(() => no(new Error('timeout')), 4000))])).map((m) => m.exchange)); }
    catch { id = ''; }
  }
  return id ? { provider: id, ...MAIL_PROVIDERS[id] } : { provider: '' };
}
// the IMAP host to read bounces back from, for a given SMTP host (only for known providers)
export const imapFor = (smtpHost) => { const p = Object.values(MAIL_PROVIDERS).find((x) => x.host === String(smtpHost || '').toLowerCase()); return p ? p.imap : ''; };
