// Outbound email for the CRM. Default transport is a local sink (JSON lines, nothing leaves the box).
// Real sending needs CRM_EMAIL_TRANSPORT=smtp AND CRM_EMAIL_LIVE=yes, from CRM_EMAIL_FROM (contact.aidentify@gmail.com).
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

const env = (k, d = '') => (process.env[k] ?? d).toString().trim();
export const fromAddress = () => env('CRM_EMAIL_FROM', 'contact.aidentify@gmail.com');
export const transportName = () => (env('CRM_EMAIL_TRANSPORT', 'sink') === 'smtp' && env('CRM_EMAIL_LIVE') === 'yes') ? 'smtp' : 'sink';
export const sinkFile = () => env('CRM_EMAIL_SINK') || path.join(env('AIDENTIFY_DATA_DIR') || path.join(process.cwd(), 'data'), 'crm-email-sink.jsonl');

export async function sendEmail({ to, subject, text, inReplyTo = '' }) {
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to || '')) throw new Error('No valid email address to send to.');
  const messageId = `<crm-${Date.now().toString(36)}-${crypto.randomBytes(5).toString('hex')}@aidentify.local>`;
  const mail = { from: fromAddress(), to, subject, text, messageId, ...(inReplyTo ? { inReplyTo, references: inReplyTo } : {}) };
  if (transportName() === 'smtp') {
    const { default: nodemailer } = await import('nodemailer');
    const tr = nodemailer.createTransport(env('SMTP_HOST') ? { host: env('SMTP_HOST'), port: Number(env('SMTP_PORT', '465')), secure: env('SMTP_SECURE', 'true') !== 'false', auth: { user: env('GMAIL_USER'), pass: env('GMAIL_APP_PASSWORD') } } : { service: 'gmail', auth: { user: env('GMAIL_USER'), pass: env('GMAIL_APP_PASSWORD') } });
    const info = await tr.sendMail(mail);
    return { transport: 'smtp', messageId: info.messageId || messageId };
  }
  const f = sinkFile(); await fs.mkdir(path.dirname(f), { recursive: true });
  await fs.appendFile(f, JSON.stringify({ at: new Date().toISOString(), ...mail }) + '\n');
  return { transport: 'sink', messageId };
}
