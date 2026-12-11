// INBOX-5: a buying question on WhatsApp gets a reply drafted from approved facts. It waits for the owner, goes out
// only after approval, and every step (draft, approve, decline, send, auto-send, skip) is written to the audit trail.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.mjs';
import { fakeXApi } from './mocks.mjs';

const PW = 'Tr1ckyHorse#Blue92';
const req = async (s, method, p, body, token) => { const r = await fetch(s.base + p, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) }); let d = null; try { d = await r.json(); } catch { /* not json */ } return { status: r.status, d }; };

async function setup(s, email, { catalogue = true } = {}) {
  const A = (await req(s, 'POST', '/api/auth/signup', { email, name: 'Owner', password: PW })).d.token;
  await req(s, 'POST', '/api/clinic/profile', { biz: 'Pixel Growth', locations: ['Hyderabad'], services: ['SEO'], audience: ['Local business owners'], final: true }, A);
  assert.equal((await req(s, 'POST', '/api/clinic/role', { role: 'marketing' }, A)).status, 200);
  await req(s, 'POST', '/api/ai/key', { provider: 'openrouter', key: 'sk-or-mock-key-000000000000', model: '' }, A);
  if (catalogue) assert.equal((await req(s, 'POST', '/api/clinic/catalogue/import', { csv: 'SEO audit, Search, 8000\nLogo design, Branding, 3000' }, A)).status, 200);
  await req(s, 'POST', '/api/channels/whatsapp-qr/mock', { action: 'link', owner: '919800011199' }, A);
  const inbound = (from, body, id, name = 'Asha Rao') => req(s, 'POST', '/api/channels/whatsapp-qr/mock', { action: 'inbound', from, name, body, id }, A);
  const state = async () => (await req(s, 'GET', '/api/clinic', undefined, A)).d;
  const thread = async (k) => (await state()).inbox.threads.find((t) => t.key === k);
  const audit = async () => (await state()).inbox.audit;
  return { A, inbound, state, thread, audit };
}

test('WhatsApp: a known contact asks the price: a reply from the catalogue is queued, nothing is sent until approved, every step is audited', { timeout: 120000 }, async () => {
  const s = await startServer({ RATE_LIMIT: 'off', CHANNELS_MOCK: 'on', WHATSAPP_QR: 'on', SAMPLE_DATA: 'off', AI_PROVIDER: 'mock', AI_MOCK: 'on' });
  try {
    const { A, inbound, state, thread, audit } = await setup(s, 'inbox-send1@example.com');
    assert.equal((await req(s, 'POST', '/api/clinic/enquiries', { name: 'Asha Rao', phone: '+91 98765 11111', channel: 'Instagram', message: 'hello' }, A)).status, 200);
    assert.equal((await inbound('919876511111', 'How much is the SEO audit?', 'q1')).d.filed, 'known');
    let t = await thread('wa:9876511111');
    assert.ok(t.waDraft, 'a reply is waiting for the owner'); assert.match(t.waDraft.text, /SEO audit \(Search\): ₹8,000/); assert.doesNotMatch(t.waDraft.text, /3,000/);
    assert.equal(t.answer.grounded, true); assert.equal(t.state, 'waiting_on_us');
    let st = await state();
    assert.equal(st.drafts.filter((d) => d.source === 'inbox' && d.status === 'pending').length, 1);
    assert.equal(st.inbox.threads.find((x) => x.key === t.key).messages.filter((m) => m.dir === 'out').length, 0, 'nothing has been sent');
    assert.ok((await audit()).some((a) => a.action === 'draft' && a.who === 'agent' && a.thread === t.key && a.channel === 'whatsapp'));
    // asking again does not stack a second draft; the reason is written down
    await inbound('919876511111', 'and the price for a logo?', 'q2');
    st = await state(); assert.equal(st.drafts.filter((d) => d.source === 'inbox' && d.status === 'pending').length, 1, 'one waiting reply per person');
    assert.ok((await audit()).some((a) => a.action === 'no_draft' && /already waiting/.test(a.note)));
    // the owner approves: it is sent from their own number, and the audit says who and what
    const dr = st.drafts.find((d) => d.source === 'inbox');
    const ok = await req(s, 'POST', '/api/clinic/decide', { id: dr.approvalId, decision: 'approve' }, A);
    assert.equal(ok.status, 200, JSON.stringify(ok.d));
    t = await thread('wa:9876511111'); assert.equal(t.state, 'waiting_on_customer'); assert.equal(t.waDraft, null);
    assert.equal(t.messages.filter((m) => m.dir === 'out').length, 1);
    const log = await audit();
    assert.ok(log.some((a) => a.action === 'approve' && a.who === 'owner' && a.ref === 'draft:' + dr.id));
    assert.ok(log.some((a) => a.action === 'send' && a.channel === 'whatsapp' && a.ref === 'draft:' + dr.id));
  } finally { await s.stop(); }
});

test('WhatsApp: declining sends nothing; no catalogue means a hand-off with no price; an opted-out person is never drafted for', { timeout: 120000 }, async () => {
  const s = await startServer({ RATE_LIMIT: 'off', CHANNELS_MOCK: 'on', WHATSAPP_QR: 'on', SAMPLE_DATA: 'off', AI_PROVIDER: 'mock', AI_MOCK: 'on' });
  try {
    const { A, inbound, state, thread, audit } = await setup(s, 'inbox-send2@example.com');
    await req(s, 'POST', '/api/clinic/enquiries', { name: 'Asha Rao', phone: '+91 98765 11111', channel: 'Instagram', message: 'hello' }, A);
    await inbound('919876511111', 'price for SEO audit?', 'd1');
    const dr = (await state()).drafts.find((d) => d.source === 'inbox');
    assert.equal((await req(s, 'POST', '/api/clinic/decide', { id: dr.approvalId, decision: 'reject' }, A)).status, 200);
    let t = await thread('wa:9876511111'); assert.equal(t.messages.filter((m) => m.dir === 'out').length, 0, 'declined: nothing sent'); assert.equal(t.waDraft, null);
    assert.ok((await audit()).some((a) => a.action === 'decline' && a.who === 'owner'));
    // STOP: the contact opts out; a later price question gets no draft at all
    await inbound('919876511111', 'STOP', 'd2');
    await inbound('919876511111', 'sorry, what is the price of a logo?', 'd3');
    assert.equal((await state()).drafts.filter((d) => d.source === 'inbox' && d.status === 'pending').length, 0, 'no reply is queued for someone who opted out');
    assert.ok((await audit()).some((a) => a.action === 'no_draft' && /opted out|not to be contacted/.test(a.note)));
  } finally { await s.stop(); }
  const s2 = await startServer({ RATE_LIMIT: 'off', CHANNELS_MOCK: 'on', WHATSAPP_QR: 'on', SAMPLE_DATA: 'off', AI_PROVIDER: 'mock', AI_MOCK: 'on' });
  try {
    const { A, inbound, state, thread, audit } = await setup(s2, 'inbox-send3@example.com', { catalogue: false });
    await req(s2, 'POST', '/api/clinic/enquiries', { name: 'Kiran', phone: '+91 98765 22222', channel: 'Instagram', message: 'hello' }, A);
    await inbound('919876522222', 'How much does SEO cost?', 'h1', 'Kiran');
    const t = await thread('wa:9876522222');
    assert.equal(t.answer.handoff, true); assert.doesNotMatch(t.answer.text, /₹|\d{3}/); assert.equal(t.waDraft, null, 'nothing is queued when there is nothing approved to say');
    assert.equal((await state()).drafts.filter((d) => d.source === 'inbox').length, 0);
    assert.ok((await audit()).some((a) => a.action === 'handoff'));
  } finally { await s2.stop(); }
});

test('owner endpoint: the answer (or the owner\'s own words) becomes one queued WhatsApp reply; bad requests are refused', { timeout: 120000 }, async () => {
  const s = await startServer({ RATE_LIMIT: 'off', CHANNELS_MOCK: 'on', WHATSAPP_QR: 'on', SAMPLE_DATA: 'off', AI_PROVIDER: 'mock', AI_MOCK: 'on' });
  try {
    const { A, inbound, state, thread, audit } = await setup(s, 'inbox-send4@example.com');
    await req(s, 'POST', '/api/clinic/enquiries', { name: 'Asha Rao', phone: '+91 98765 11111', channel: 'Instagram', message: 'hello' }, A);
    await inbound('919876511111', 'hello there', 'e1'); // not a buying ask: no automatic draft
    assert.equal((await state()).drafts.filter((d) => d.source === 'inbox').length, 0);
    assert.equal((await req(s, 'POST', '/api/clinic/inbox/draft', { key: 'wa:0000000000', text: 'hi' }, A)).status, 404, 'unknown conversation');
    assert.equal((await req(s, 'POST', '/api/clinic/inbox/draft', { key: 'wa:9876511111', text: ' ' }, A)).status, 400, 'empty reply');
    const r = await req(s, 'POST', '/api/clinic/inbox/draft', { key: 'wa:9876511111', text: 'Hi Asha, we can call you at 5pm today.' }, A);
    assert.equal(r.status, 200, JSON.stringify(r.d));
    const t = await thread('wa:9876511111'); assert.equal(t.waDraft.text, 'Hi Asha, we can call you at 5pm today.');
    assert.equal((await req(s, 'POST', '/api/clinic/inbox/draft', { key: 'wa:9876511111', text: 'second' }, A)).status, 400, 'one waiting reply per person');
    assert.ok((await audit()).some((a) => a.action === 'draft' && a.who === 'owner' && /owner/.test(a.note)));
    assert.equal((await state()).inbox.threads.find((x) => x.key === t.key).messages.filter((m) => m.dir === 'out').length, 0, 'queued, not sent');
  } finally { await s.stop(); }
});

test('X comments: sending, skipping and the auto rule each leave an audit entry saying who did it', { timeout: 120000 }, async () => {
  const x = await fakeXApi([['ravi', '@brightsmile how much for whitening?'], ['asha', 'Thanks, great post!'], ['neel', 'Lovely smile']]);
  const s = await startServer({ RATE_LIMIT: 'off', AI_PROVIDER: 'mock', AI_MOCK: 'on', SAMPLE_DATA: 'off', X_CLIENT_ID: 'xcid', X_CLIENT_SECRET: 'xsec', X_API_BASE: x.base, X_AUTH_URL: 'https://x.example/i/oauth2/authorize' });
  try {
    const A = (await req(s, 'POST', '/api/auth/signup', { email: 'inbox-send5@example.com', name: 'Owner', password: PW })).d.token;
    await req(s, 'POST', '/api/clinic/profile', { biz: 'Bright Smile', locations: ['Hyderabad'], services: ['Teeth whitening'], audience: ['Families'], final: true, role: 'marketing' }, A);
    await req(s, 'POST', '/api/clinic/role', { role: 'marketing' }, A);
    await req(s, 'POST', '/api/ai/key', { provider: 'openrouter', key: 'sk-or-mock-key-000000000000', model: '' }, A);
    const H = { 'content-type': 'application/json', authorization: 'Bearer ' + A };
    const st = await fetch(s.base + '/api/connectors/start', { method: 'POST', headers: H, body: JSON.stringify({ c: 'cx:twitter' }) });
    const au = new URL((await st.json()).url), cookie = (st.headers.get('set-cookie') || '').split(';')[0];
    assert.match(await (await fetch(s.base + '/api/connectors/callback?code=abc&state=' + encodeURIComponent(au.searchParams.get('state')), { headers: { cookie } })).text(), /Connected/);
    assert.equal((await req(s, 'POST', '/api/clinic/engage/settings', { auto: { thanks: true, leads: false } }, A)).status, 200);
    assert.equal((await req(s, 'POST', '/api/clinic/engage/check', {}, A)).d.found, 3);
    const cl = async () => (await req(s, 'GET', '/api/clinic', undefined, A)).d;
    let c = await cl(); const by = (cid) => c.engage.items.find((i) => i.cid === cid);
    const log = () => c.inbox.audit;
    assert.ok(log().filter((a) => a.action === 'draft' && a.who === 'agent').length >= 3, 'each drafted reply is written down');
    const thanks = by('901'), price = by('900'), plain = by('902');
    assert.equal(thanks.status, 'sent', 'the thank-you rule sent its reply by itself');
    assert.ok(log().some((a) => a.action === 'send' && a.who === 'auto' && a.ref === 'item:' + thanks.id), 'and the audit says it was automatic');
    assert.equal(price.status, 'pending'); assert.equal(x.tweets.length, 1, 'only the automatic thank-you went out');
    // the owner sends one and skips one
    assert.equal((await req(s, 'POST', '/api/clinic/engage/send', { id: price.id }, A)).status, 200);
    assert.equal((await req(s, 'POST', '/api/clinic/engage/skip', { id: plain.id }, A)).status, 200);
    c = await cl();
    assert.ok(log().some((a) => a.action === 'send' && a.who === 'owner' && a.ref === 'item:' + price.id), 'owner send');
    assert.ok(log().some((a) => a.action === 'skip' && a.who === 'owner' && a.ref === 'item:' + plain.id), 'owner skip');
    assert.equal(x.tweets.length, 2);
  } finally { await s.stop(); await x.close(); }
});
