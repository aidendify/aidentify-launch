// Local stand-ins for outside services, so tests spend nothing and send nothing:
//   mockLLM()    OpenAI-compatible /chat/completions (the app's "ollama" provider) with scripted, deterministic replies
//   fakeSMTP()   a tiny SMTP server that accepts AUTH and records each message
import http from 'node:http';
import net from 'node:net';

const listen = (srv) => new Promise((ok) => srv.listen(0, '127.0.0.1', () => ok(srv.address().port)));
const body = (req) => new Promise((ok) => { let b = ''; req.on('data', (d) => { b += d; }); req.on('end', () => ok(b)); });

// script(req) → { text } | { tool: { name, args } } | null (default reply). req = { system, user, messages, tools, lastIsTool }
export async function mockLLM(script) {
  const calls = [];
  const srv = http.createServer(async (req, res) => {
    const raw = await body(req);
    if (String(req.headers.authorization || '').includes('rejected')) { res.statusCode = 401; return res.end('{"error":"invalid key"}'); } // a key the provider refuses
    const j = JSON.parse(raw || '{}');
    const msgs = j.messages || [];
    const text = (m) => (typeof m.content === 'string' ? m.content : Array.isArray(m.content) ? m.content.map((c) => c.text || '').join('') : '');
    const info = { model: j.model || '', system: msgs.filter((m) => m.role === 'system').map(text).join('\n'), user: text([...msgs].reverse().find((m) => m.role === 'user') || {}),
      auth: String(req.headers.authorization || ''), path: req.url, messages: msgs, tools: (j.tools || []).map((t) => t.function?.name || t.name), lastIsTool: msgs.length > 0 && msgs[msgs.length - 1].role === 'tool' };
    calls.push(info);
    const out = script(info) || { text: 'OK.' };
    const message = out.tool
      ? { role: 'assistant', content: '', tool_calls: [{ id: 'call_' + calls.length, type: 'function', function: { name: out.tool.name, arguments: JSON.stringify(out.tool.args || {}) } }] }
      : { role: 'assistant', content: out.text };
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ id: 'mock', object: 'chat.completion', model: j.model, choices: [{ index: 0, message, finish_reason: out.tool ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }));
  });
  const port = await listen(srv);
  return { url: `http://127.0.0.1:${port}/v1`, calls, close: () => new Promise((r) => { srv.closeAllConnections?.(); srv.close(r); }) };
}

// state (change it while the server runs): rejectRcpt(address) -> true makes that recipient fail with 550 (user unknown),
// failAuth makes sign-in fail with 535, delay holds each message for that many ms before it is accepted.
export async function fakeSMTP() {
  const mails = [], state = { rejectRcpt: null, failAuth: false, delay: 0 };
  const srv = net.createServer((sock) => {
    let buf = '', inData = false, cur = null;
    const say = (l) => sock.write(l + '\r\n');
    say('220 fake ESMTP');
    sock.on('data', (d) => {
      buf += d.toString('utf8');
      let i;
      while ((i = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 2);
        if (inData) { if (line === '.') { inData = false; const m = cur; if (state.delay) setTimeout(() => { mails.push(m); say('250 OK queued'); }, state.delay); else { mails.push(m); say('250 OK queued'); } } else cur.data += line.replace(/^\./, '') + '\n'; continue; }
        const cmd = line.slice(0, 4).toUpperCase();
        if (cmd === 'EHLO') { sock.write('250-fake\r\n250-AUTH PLAIN LOGIN\r\n250 OK\r\n'); }
        else if (cmd === 'HELO') say('250 OK');
        else if (cmd === 'AUTH' && state.failAuth) say('535 5.7.8 Authentication failed');
        else if (cmd === 'AUTH') { if (/PLAIN \S+/i.test(line)) say('235 OK'); else if (/LOGIN/i.test(line)) { cur = cur || {}; say('334 VXNlcm5hbWU6'); cur.step = 1; } else say('334 '); }
        else if (cur && cur.step === 1) { cur.step = 2; say('334 UGFzc3dvcmQ6'); }
        else if (cur && cur.step === 2) { cur.step = 0; say('235 OK'); }
        else if (cmd === 'MAIL') { cur = { from: line, to: [], data: '' }; say('250 OK'); }
        else if (cmd === 'RCPT') { const addr = line.replace(/^RCPT TO:\s*/i, '').replace(/[<>]/g, ''); if (state.rejectRcpt && state.rejectRcpt(addr)) say('550 5.1.1 <' + addr + '> User unknown'); else { cur.to.push(addr); say('250 OK'); } }
        else if (cmd === 'DATA') { inData = true; say('354 go'); }
        else if (cmd === 'QUIT') { say('221 bye'); sock.end(); }
        else if (cmd === 'RSET' || cmd === 'NOOP') say('250 OK');
        else if (/^\S+$/.test(line) && cur === null) say('235 OK'); // AUTH PLAIN continuation
        else say('250 OK');
      }
    });
    sock.on('error', () => {});
  });
  const port = await listen(srv);
  return { port, mails, state, close: () => new Promise((r) => srv.close(r)) };
}

// A stand-in for the X API (OAuth token, /users/me, mentions served once, posting). `mentions` = [[handle, text], ...].
// Returns { base, tweets, close }: point X_API_BASE at `base`; `tweets` records every post (replies carry reply.in_reply_to_tweet_id).
export async function fakeXApi(mentions) {
  let served = false;
  const tweets = [];
  const srv = http.createServer(async (rq, res) => {
    const raw = await body(rq);
    const u = new URL(rq.url, 'http://localhost'), send = (code, j) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(j)); };
    if (u.pathname === '/2/oauth2/token') return send(200, { access_token: 'xat', refresh_token: 'xrt', expires_in: 7200, token_type: 'bearer' });
    if (u.pathname === '/2/users/me') return send(200, { data: { id: '42', username: 'brightsmile', name: 'Bright Smile' } });
    if (u.pathname === '/2/users/42/mentions') {
      if (served) return send(200, { meta: { result_count: 0 } });
      served = true;
      return send(200, { data: mentions.map((m, i) => ({ id: String(900 + i), text: m[1], author_id: String(7 + i) })), includes: { users: mentions.map((m, i) => ({ id: String(7 + i), username: m[0], name: m[0] })) } });
    }
    if (u.pathname === '/2/tweets') { let j = {}; try { j = JSON.parse(raw || '{}'); } catch { /* not json */ } tweets.push(j); return send(201, { data: { id: String(5000 + tweets.length), text: j.text || '' } }); }
    send(404, { error: { message: 'no route ' + u.pathname } });
  });
  const port = await listen(srv);
  return { base: 'http://127.0.0.1:' + port, tweets, close: () => new Promise((r) => srv.close(r)) };
}
