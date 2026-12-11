// Chief's honesty and draft checks (QA 8 Dec 2026). ONE file for the page and the server:
// the browser loads it as a plain script (GET /chief-guard.js → window.ChiefGuard) and the server imports it for its
// side effect (globalThis.ChiefGuard), so Bot Mode and the server run exactly the same checks.
//   guardReply(text, outcomes)  Chief's reply may only claim what an action confirmed (success + record id).
//   draftIssues(text, known)    [placeholders], invented phone numbers / emails, hashtags that misspell a place.
//   normPhoneIN / fmtPhoneIN    Indian mobile numbers: +91 90000 00001.
//   mapLeadSource(text)         free text ("came by referral", "WhatsApp") → one of the CRM's lead sources.
//   parseEnquiry(text)          requirement, BHK, places, budget and requested time out of what the customer asked.
// No dependencies, no build step.
(function (g) {
  const SOURCES = ['Website', 'Referral', 'Google Ads', 'Facebook', 'Instagram', 'LinkedIn', 'Event', 'Cold outreach', 'Walk-in', 'Other'];
  const str = (v) => (v == null ? '' : typeof v === 'string' ? v : typeof v === 'number' ? String(v) : Array.isArray(v) ? v.map(str).join(', ') : '');
  const low = (v) => str(v).toLowerCase();

  // ---------- phones ----------
  // 10-digit Indian mobile (6-9 first), with +91 / 91 / 0 in front and any spaces, dashes or brackets → +91XXXXXXXXXX, else ''.
  function normPhoneIN(raw) {
    const s = str(raw).replace(/[\s().\-–]/g, '');
    const m = /^(?:\+91|0091|91(?=\d{10}$)|0(?=\d{10}$))?([6-9]\d{9})$/.exec(s);
    return m ? '+91' + m[1] : '';
  }
  // what the owner sees: "+91 90000 00001"; anything that is not an Indian mobile is shown as typed
  function fmtPhoneIN(raw) {
    const n = normPhoneIN(raw);
    if (!n) return str(raw);
    const d = n.slice(3);
    return '+91 ' + d.slice(0, 5) + ' ' + d.slice(5);
  }

  // ---------- lead source ----------
  const SOURCE_WORDS = [
    ['Referral', /\b(referr?al|referred|refer|reference|recommend(ed|ation)?|word of mouth|friend|came by referral|via a friend)\b/],
    ['Google Ads', /\b(google ads?|adwords|google search ad|ppc)\b/],
    ['Facebook', /\b(facebook|fb|meta ads?)\b/],
    ['Instagram', /\b(instagram|insta|ig)\b/],
    ['LinkedIn', /\b(linked ?in)\b/],
    ['Website', /\b(website|web ?site|site|web form|online form|landing page|chat on (our|the) site)\b/],
    ['Event', /\b(event|expo|exhibition|seminar|webinar|conference|meetup|stall)\b/],
    ['Cold outreach', /\b(cold (call|email|outreach|message)|outbound|outreach)\b/],
    ['Walk-in', /\b(walk[- ]?in|walked in|came to (the )?(office|shop|clinic|store))\b/],
  ];
  // any text → one of SOURCES (case-insensitive). Unknown, empty or channels with no own source (WhatsApp, phone) → "Other".
  function mapLeadSource(raw) {
    const t = low(raw).trim();
    if (!t) return 'Other';
    const exact = SOURCES.find((s) => s.toLowerCase() === t);
    if (exact) return exact;
    for (const [s, re] of SOURCE_WORDS) if (re.test(t)) return s;
    return 'Other';
  }

  // ---------- reading what the customer asked ----------
  const DAYS = 'monday|tuesday|wednesday|thursday|friday|saturday|sunday|today|tomorrow|tonight|this weekend|next week|weekend';
  function parseEnquiry(raw) {
    const t = str(raw).replace(/\s+/g, ' ').trim();
    const out = { bhk: null, budget: 0, budgetText: '', locations: [], when: '', need: '' };
    if (!t) return out;
    const bhk = t.match(/\b(\d(?:\.5)?)\s*-?\s*bhk\b/i); if (bhk) out.bhk = Number(bhk[1]);
    // budget: "budget 1.2 Cr", "₹80 lakh", "Rs 25,000", "50k"
    const b = t.match(/(?:budget(?: of| is|:)?\s*(?:around|about|upto|up to|~)?\s*)?(?:₹|rs\.?|inr)?\s*(\d+(?:[.,]\d+)*)\s*(cr(?:ore)?s?|l(?:akh|ac|akhs|acs)?|k|thousand)\b/i)
      || t.match(/budget(?: of| is|:)?\s*(?:around|about|upto|up to|~)?\s*(?:₹|rs\.?|inr)?\s*(\d+(?:,\d+)*)/i)
      || t.match(/(?:₹|rs\.?\s?|inr\s?)(\d+(?:,\d+)*)/i);
    if (b) {
      const n = Number(String(b[1]).replace(/,/g, '')), u = String(b[2] || '').toLowerCase();
      const mult = /^cr/.test(u) ? 1e7 : /^l/.test(u) ? 1e5 : /^(k|thousand)/.test(u) ? 1e3 : 1;
      if (Number.isFinite(n) && n > 0) { out.budget = Math.round(n * mult); out.budgetText = b[0].replace(/^budget(?: of| is|:)?\s*/i, '').trim(); }
    }
    // requested time: "site visit Saturday 11 am", "free on Thursday at 3 pm", "tomorrow 5pm", "12 Dec 4 pm"
    const w = t.match(new RegExp('\\b(?:on\\s+)?(' + DAYS + ')(?:\\s+(?:at|by|around|@))?(?:\\s+(\\d{1,2}(?::\\d{2})?\\s*(?:am|pm)))?', 'i'))
      || t.match(/\b(\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*)(?:\s+(?:at\s+)?(\d{1,2}(?::\d{2})?\s*(?:am|pm)))?/i)
      || t.match(/\b(?:at\s+)?(\d{1,2}(?::\d{2})?\s*(?:am|pm))\b/i);
    if (w) out.when = [w[1], w[2]].filter(Boolean).map((x) => x.trim()).join(' ').replace(/^./, (c) => c.toUpperCase());
    // places: "in Kokapet", "at Gachibowli", "near Madhapur"
    const loc = [...t.matchAll(/\b(?:in|at|near|around)\s+([A-Z][a-zA-Z]+(?:\s+[A-Z][a-zA-Z]+)?)/g)].map((m) => m[1]).filter((x) => !new RegExp('^(' + DAYS + ')$', 'i').test(x) && !/^(The|A|An|Our|My)$/.test(x));
    out.locations = [...new Set(loc)].slice(0, 5);
    // the requirement: the first clause, minus budget / time words
    out.need = t.split(/[,;.]/)[0].replace(/budget.*$/i, '').trim().slice(0, 80);
    return out;
  }

  // ---------- Chief's reply must match what actually happened ----------
  // An outcome: { ok: true|false, what: 'Lead Ravi Kumar', id: 12 | 'a1b2', kind: 'record'|'approval'|'invoice'|'booking', err: 'reason', t: 'card text' }
  const SUCCESS = /\b(saved|booked|done|notified|sent|added|created|scheduled|posted|published|logged|recorded|emailed|messaged|confirmed|completed|delivered)\b/i;
  const hasSuccessWord = (s) => SUCCESS.test(str(s));
  const refOf = (o) => (o && o.id != null && o.id !== '' ? '#' + o.id : '');
  function okLine(o) {
    if (o.kind === 'approval') return 'Waiting for your approval: ' + (o.what || 'draft') + ' (' + refOf(o) + '). Nothing goes out until you approve it.';
    return (o.t || ((o.what || 'Record') + ' is on file')) + (refOf(o) && !str(o.t).includes(refOf(o)) ? ' (' + refOf(o) + ')' : '') + '.';
  }
  function failLine(o) {
    const why = cleanErr(o.err);
    return 'Couldn’t ' + (o.verb || 'complete') + (o.what ? ' ' + o.what : '') + (why ? ': ' + why.replace(/[.\s]+$/, '') : '') + '.';
  }
  // raw JavaScript errors never reach the owner
  function cleanErr(e) {
    const s = str(e && e.message != null ? e.message : e).replace(/\s+/g, ' ').trim();
    if (!s) return '';
    if (/cannot read propert|undefined|is not a function|is not defined|unexpected token|null \(reading|typeerror|referenceerror|syntaxerror|\bstack\b/i.test(s)) return 'something in that step went wrong on our side. Nothing was changed by it';
    return s.slice(0, 220);
  }
  // Removes every sentence that claims success (saved / booked / done / notified / sent / added …) unless it names a
  // record an action confirmed; then states, from the results, what was done and what failed. Quoted drafts (lines
  // starting with ">") and code blocks are left alone. Idempotent: running it twice changes nothing more.
  // A first-person / done-style claim of an action. With nothing failed, only these are checked, so answers ABOUT
  // records ("3 emails were sent yesterday") are left alone; when something failed, every success word is checked.
  const W = '(saved|booked|added|sent|notified|created|scheduled|posted|published|logged|recorded|emailed|messaged|confirmed|completed)';
  const CLAIM = new RegExp('^\\W*(done|all set|all done)\\b|\\b(i|i\'ve|i’ve|i have|we|we\'ve|we’ve|we have|chief)\\s+(just\\s+|also\\s+|now\\s+|already\\s+)?' + W + '\\b|\\b(has|have)\\s+(now\\s+)?been\\s+' + W + '\\b|\\b(is|are)\\s+(now\\s+)?(saved|booked|added|notified|scheduled|logged|recorded|confirmed)\\b|\\b(agent|desk|team)\\s+(also\\s+|has\\s+)?' + W + '\\b', 'i');
  // opts.trusted: a real action went through this turn and nothing failed, so success words are not stripped (lines are still added)
  function guardReply(text, outcomes, opts) {
    const outs = (Array.isArray(outcomes) ? outcomes : []).filter((o) => o && typeof o === 'object');
    const okRefs = outs.filter((o) => o.ok && refOf(o)).map(refOf);
    const failed = outs.filter((o) => !o.ok);
    let src = str(text);
    if (!outs.length && !CLAIM.test(src.replace(/\n/g, ' ')) && !src.split(/\n|(?<=[.!?])\s+/).some((p) => CLAIM.test(p))) return src;
    const trusted = !!(opts && opts.trusted) && !failed.length;
    const lines = src.split('\n'); let fence = false; const kept = [];
    for (const line of lines) {
      if (/^\s*```/.test(line)) { fence = !fence; kept.push(line); continue; }
      if (fence || (!failed.length && /^\s*>/.test(line)) || /^\s*(Waiting for your approval|Couldn’t )/.test(line)) { kept.push(line); continue; }
      const parts = line.split(/(?<=[.!?])\s+/);
      const keep = parts.filter((p) => trusted || okRefs.some((r) => p.includes(r)) || (failed.length ? !hasSuccessWord(p) : !CLAIM.test(p)));
      const joined = keep.join(' ');
      if (keep.length || !line.trim()) kept.push(joined); // a line whose every sentence was a false claim disappears
    }
    let body = kept.join('\n').replace(/\n{3,}/g, '\n\n').trim();
    const head = [];
    for (const o of outs.filter((x) => x.ok)) { const l = okLine(o); if (!body.includes(refOf(o) || l)) head.push(l); }
    for (const o of failed) { const l = failLine(o); if (!body.includes(l)) head.push(l); }
    if (failed.length && !/Nothing else was changed for the steps that failed\./.test(body)) head.push('Nothing else was changed for the steps that failed.');
    body = (head.length ? head.join('\n') + (body ? '\n\n' + body : '') : body).trim();
    return body || 'I didn’t change anything yet.';
  }
  // true when the reply claims something no confirmed action backs (used by tests and the server log)
  function claimsUnbacked(text, outcomes) {
    const okRefs = (outcomes || []).filter((o) => o && o.ok && refOf(o)).map(refOf);
    return str(text).split(/\n|(?<=[.!?])\s+/).some((p) => !/^\s*>/.test(p) && hasSuccessWord(p) && !okRefs.some((r) => p.includes(r)));
  }

  // ---------- drafts: no placeholders, no invented contacts, hashtags spelled like the places ----------
  const PLACEHOLDER = /\[(?:[^\]\n]{0,40}\b(?:your|insert|name|phone|number|link|url|date|time|address|email|price|amount|location|company|business|client|customer|contact|city|area|here|tbd|xx+)\b[^\]\n]{0,40})\](?!\()|\{\{[^}\n]{1,60}\}\}|<(?:your|client|customer|name|phone|email)[^>\n]{0,40}>/i;
  const CAPS_PH = /\[[A-Z][A-Z_ ]{2,40}\](?!\()/; // [PHONE], [CLIENT NAME] (case-sensitive)
  const hasPlaceholder = (s) => PLACEHOLDER.test(str(s)) || CAPS_PH.test(str(s));
  function lev(a, b) {
    a = a.toLowerCase(); b = b.toLowerCase();
    if (Math.abs(a.length - b.length) > 3) return 9;
    const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
    for (let j = 1; j <= b.length; j++) d[0][j] = j;
    for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    return d[a.length][b.length];
  }
  const digitsOf = (s) => str(s).replace(/\D/g, '');
  // known = { phones: [...], emails: [...], places: [...] } — the values from the account, the business profile and the
  // conversation. Returns a list of plain-English problems (empty = fine).
  function draftIssues(text, known) {
    const t = str(text), k = known || {}, issues = [];
    const ph = t.match(PLACEHOLDER) || t.match(CAPS_PH); if (ph) issues.push('It still has a placeholder: ' + ph[0] + '. Fill it in from the account, or leave that phrase out.');
    const knownPhones = (k.phones || []).map((p) => digitsOf(p).slice(-10)).filter((p) => p.length === 10);
    for (const m of t.match(/(?:\+?\d[\d\s-]{8,16}\d)/g) || []) {
      const d = digitsOf(m); if (d.length < 10 || d.length > 13) continue;
      if (!knownPhones.includes(d.slice(-10))) issues.push('The phone number ' + m.trim() + ' is not in the business profile or the customer’s record. Use the real number or leave it out.');
    }
    const knownMails = (k.emails || []).map(low);
    for (const m of t.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g) || []) if (!knownMails.includes(m.toLowerCase())) issues.push('The email ' + m + ' is not on file. Use the real address or leave it out.');
    // hashtags: a place-like word in the tag that is close to, but not the same as, a place named in the post or the profile
    const body = t.replace(/#[\p{L}\p{N}_]+/gu, ' ');
    const places = [...new Set([...(k.places || []).map(str), ...(body.match(/\b[A-Z][a-z]{4,}\b/g) || [])].filter(Boolean))];
    for (const tag of t.match(/#[\p{L}\p{N}_]+/gu) || []) {
      const words = tag.slice(1).replace(/([a-z])([A-Z])/g, '$1 $2').split(/[\s_]+/).filter((w) => w.length >= 5);
      for (const w of words) {
        if (places.some((p) => p.toLowerCase() === w.toLowerCase())) continue;
        const near = places.find((p) => p.length >= 5 && lev(w, p) > 0 && lev(w, p) <= 2);
        if (near) { issues.push('The hashtag ' + tag + ' looks misspelt: the place is “' + near + '”.'); break; }
      }
    }
    return [...new Set(issues)];
  }

  // "1 enquiry", "2 enquiries", "1 unpaid invoice" — one helper for every count shown to the owner (COS-19 b)
  const IRREG = { person: 'people', enquiry: 'enquiries', inquiry: 'inquiries', category: 'categories', reply: 'replies', child: 'children', company: 'companies', city: 'cities', property: 'properties', activity: 'activities', story: 'stories' };
  function pluralWord(word, n) {
    const w = String(word == null ? '' : word); if (Number(n) === 1) return w;
    const m = w.match(/^(.*?)(\S+)$/); if (!m) return w; const [, head, last] = m, low = last.toLowerCase();
    let out;
    if (IRREG[low]) out = IRREG[low];
    else if (/[^aeiou]y$/i.test(last)) out = last.slice(0, -1) + 'ies';
    else if (/(s|sh|ch|x|z)$/i.test(last)) out = last + 'es';
    else out = last + 's';
    if (last[0] && last[0] === last[0].toUpperCase() && last[0] !== last[0].toLowerCase()) out = out[0].toUpperCase() + out.slice(1);
    return head + out;
  }
  const countOf = (n, word, many) => { const k = Number(n) || 0; return k.toLocaleString('en-IN') + ' ' + (k === 1 ? word : (many || pluralWord(word, k))); };
  g.ChiefGuard = { pluralWord, countOf, SOURCES, normPhoneIN, fmtPhoneIN, mapLeadSource, parseEnquiry, guardReply, claimsUnbacked, hasSuccessWord, cleanErr, hasPlaceholder, draftIssues, lev, SUCCESS };
})(typeof globalThis !== 'undefined' ? globalThis : window);
