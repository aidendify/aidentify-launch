import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sendSystemEmail, systemMailReady, systemMailVia } from '../lib/mailer.js';
import { mailMode } from '../lib/pwreset.js';

test('system mail (password reset, sign-in codes) can go through the Brevo API with BREVO_API_KEY + MAIL_FROM', async () => {
  const saved = { ...process.env }, realFetch = globalThis.fetch;
  for (const k of ['GMAIL_USER', 'GMAIL_APP_PASSWORD', 'BREVO_SMTP_LOGIN', 'BREVO_SMTP_KEY', 'BREVO_API_KEY', 'MAIL_FROM']) delete process.env[k];
  try {
    assert.equal(systemMailReady(), false);
    process.env.BREVO_API_KEY = 'xkeysib-test'; process.env.MAIL_FROM = 'no-reply@aidentify.site';
    assert.equal(systemMailReady(), true); assert.equal(systemMailVia(), 'brevo-api'); assert.equal(mailMode(), 'mail');
    let sent = null;
    globalThis.fetch = async (url, init) => { sent = { url: String(url), headers: init.headers, body: JSON.parse(init.body) }; return new Response(JSON.stringify({ messageId: '<m1@brevo>' }), { status: 201 }); };
    const id = await sendSystemEmail({ to: 'owner@example.com', subject: 'Reset your password', body: 'Open this link', fromName: 'AIdentify' });
    assert.equal(id, '<m1@brevo>'); assert.match(sent.url, /api\.brevo\.com\/v3\/smtp\/email/); assert.equal(sent.headers['api-key'], 'xkeysib-test');
    assert.deepEqual(sent.body.sender, { email: 'no-reply@aidentify.site', name: 'AIdentify' }); assert.deepEqual(sent.body.to, [{ email: 'owner@example.com' }]); assert.equal(sent.body.textContent, 'Open this link');
    globalThis.fetch = async () => new Response(JSON.stringify({ message: 'Key not found' }), { status: 401 });
    await assert.rejects(sendSystemEmail({ to: 'owner@example.com', subject: 's', body: 'b' }), /Brevo answered 401: Key not found/);
  } finally { globalThis.fetch = realFetch; process.env = saved; }
});
