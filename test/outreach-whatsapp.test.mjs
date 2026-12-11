// OUT-2.1: WhatsApp campaigns in Outreach: phone numbers, the phone column, the message and the approval binding.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './../lib/onboarding-rules.js';
import { parseOutreachCsv, classifyPhoneRows, templateProblem, renderWhatsapp, hashOf, renderEmail } from '../lib/outreach.js';

test('intlPhone: Indian mobiles get 91, international numbers keep their country code, anything else is refused', () => {
  const p = globalThis.OBRules.intlPhone;
  assert.equal(p('98765 43210'), '919876543210');
  assert.equal(p('+91 98765-43210'), '919876543210');
  assert.equal(p('09876543210'), '919876543210');
  assert.equal(p('+1 (415) 555-0100'), '14155550100');
  assert.equal(p('00447700900123'), '447700900123');
  assert.equal(p('12345'), '', 'too short');
  assert.equal(p('5876543210'), '', 'an Indian mobile starts with 6 to 9');
  assert.equal(p('98765'), '');
});

test('a WhatsApp campaign needs a phone column; an email campaign does not read one', () => {
  const csv = 'Business,Email\nAcme,a@acme.example\n';
  assert.throws(() => parseOutreachCsv(csv, 'whatsapp'), /needs a phone column/);
  const ok = parseOutreachCsv('Business,Phone\nAcme,98765 43210\n', 'whatsapp');
  assert.equal(ok.columns.phone, 'Phone');
  assert.equal(ok.raw[0].phone, '98765 43210');
  assert.throws(() => parseOutreachCsv('Business,Phone\nAcme,9876543210\n'), /needs an email column/, 'default is still email');
});

test('phone rows: invalid numbers, duplicates and opted-out numbers are skipped with a reason; good numbers are pending', () => {
  const rows = classifyPhoneRows([
    { n: 2, name: 'A', phone: '9876543210' },
    { n: 3, name: 'B', phone: '+91 98765 43210' },
    { n: 4, name: 'C', phone: 'nope' },
    { n: 5, name: 'D', phone: '' },
    { n: 6, name: 'E', phone: '+14155550100' },
    { n: 7, name: 'F', phone: '+447700900123' },
  ], { optout: new Set(), waOut: new Set(['447700900123']) });
  assert.equal(rows[0].status, 'pending'); assert.equal(rows[0].phone, '919876543210');
  assert.match(rows[1].reason, /Duplicate of row 2/);
  assert.match(rows[2].reason, /Not a phone number/);
  assert.match(rows[3].reason, /empty/);
  assert.equal(rows[4].status, 'pending');
  assert.match(rows[5].reason, /Opted out/, 'a WhatsApp STOP from the clinic record is respected');
});

test('WhatsApp template: no subject needed, at most 1000 characters; the message gets the business name and a STOP line', () => {
  assert.equal(templateProblem({ subject: '', body: 'Hello {{business_name}}, we have a seasonal offer this month for you.', channel: 'whatsapp' }), '');
  assert.match(templateProblem({ subject: '', body: 'x'.repeat(1001), channel: 'whatsapp' }), /1000 characters/);
  assert.match(templateProblem({ subject: 'Hi', body: 'Hello there, short.', channel: 'email' }), /subject|too short/);
  const row = { n: 2, name: 'Acme Dental', phone: '919876543210' };
  const m = renderWhatsapp({ body: 'Hello {{business_name}} team, we would love to talk.' }, row, 'Dr Rao');
  assert.equal(m.to, '919876543210');
  assert.match(m.text, /Hello Acme Dental team/);
  assert.match(m.text, /Reply STOP to opt out\./);
});

test('the approval is bound to the channel, and email campaigns keep the hash they had before', () => {
  const email = { subject: 'Hello', body: 'Body text of the email campaign here.', goal: 'demo' };
  assert.equal(hashOf(email), hashOf({ ...email, channel: 'email' }), 'email hash unchanged');
  assert.notEqual(hashOf(email), hashOf({ ...email, channel: 'whatsapp' }), 'a WhatsApp campaign hashes differently');
  assert.equal(renderEmail({ subject: 'Hi {{business_name}}', body: 'Hello {{business_name}}, long enough body text.' }, { email: 'a@x.example', name: 'Acme' }, 'Sam').to, 'a@x.example');
});
