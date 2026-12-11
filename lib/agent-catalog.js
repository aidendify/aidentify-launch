// Agent catalog (CAT-1): the ONE place the rules for saved agent templates live.
// The browser loads this file as a plain script (GET /agent-catalog.js); the server imports it for its side effect and trims
// every catalog it receives, so both sides run exactly the same code. No dependencies, no build step. Everything hangs off
// globalThis.AgentCatalog.
//
// A catalog entry is the agent's JSON TEMPLATE and nothing else:
//   { id, name, label, kind, d, bp, source, at, usedAt, uses }
// bp is the designed records app (app name, entities, fields, statuses, rules) or null for an agent that has no records app.
// It never holds knowledge documents,
// the requirements text, records, chat, files, tokens or connections. A new agent made from a template starts with an
// empty knowledge base and builds its own, like an agent created by hand.
(function (g) {
  const LIMITS = { entries: 40, entryBytes: 16 * 1024, totalBytes: 200 * 1024 };
  const KEYS = ['id', 'name', 'label', 'kind', 'd', 'bp', 'source', 'at', 'usedAt', 'uses'];

  const clip = (s, n) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n);
  const SECRET = /(?:sk-(?:or-v1-|ant-|proj-)?[A-Za-z0-9_-]{8,}|ghp_[A-Za-z0-9]{8,}|github_pat_[A-Za-z0-9_]{8,}|xox[baprs]-[A-Za-z0-9-]{8,}|AKIA[0-9A-Z]{16}|-----BEGIN [A-Z ]*PRIVATE KEY-----|bearer\s+[A-Za-z0-9._-]{8,})/gi;
  const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
  const PHONE = /(?:\+?\d[\d ()-]{8,}\d)/g;
  // text in a template never carries a contact detail or a secret
  const scrub = (s, n) => clip(s, n).replace(SECRET, '[removed]').replace(EMAIL, '[contact removed]').replace(PHONE, '[contact removed]');

  // normalised name: "Marketing  Agent" -> "marketing"
  const norm = (s) => String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s*\bagent\b$/, '').trim();

  // the designed app, copied field by field (nothing else survives)
  function cleanBp(bp) {
    if (!bp || typeof bp !== 'object' || !Array.isArray(bp.entities) || !bp.entities.length) return null;
    const strs = (a, n, m) => (Array.isArray(a) ? a : []).map((x) => scrub(x, m)).filter(Boolean).slice(0, n);
    const entities = bp.entities.slice(0, 8).map((e) => ({
      key: clip(e && e.key, 24), name: scrub(e && e.name, 30), plural: scrub(e && e.plural, 34),
      title: strs(e && e.title, 4, 30),
      ...(Array.isArray(e && e.dupe) && e.dupe.length ? { dupe: strs(e.dupe, 4, 30) } : {}),
      statuses: strs(e && e.statuses, 12, 40),
      fields: (Array.isArray(e && e.fields) ? e.fields : []).slice(0, 20).map((f) => ({
        k: clip(f && f.k, 30), label: scrub(f && f.label, 50), type: clip(f && f.type, 12),
        ...(f && Array.isArray(f.opts) && f.opts.length ? { opts: strs(f.opts, 15, 40) } : {}),
        ...(f && f.req ? { req: true } : {}),
      })).filter((f) => f.k),
    })).filter((e) => e.key && e.fields.length);
    if (!entities.length) return null;
    const rules = (Array.isArray(bp.rules) ? bp.rules : []).slice(0, 12).map((r) => ({ title: scrub(r && r.title, 60), text: scrub(r && r.text, 800) })).filter((r) => r.text);
    const convert = (Array.isArray(bp.convert) ? bp.convert : []).slice(0, 1).filter((c) => c && c.from && c.to && c.map && typeof c.map === 'object')
      .map((c) => ({ from: clip(c.from, 24), to: clip(c.to, 24), done: scrub(c.done || 'Converted', 40), map: Object.fromEntries(Object.entries(c.map).slice(0, 20).map(([k, v]) => [clip(k, 30), clip(v, 30)])) }));
    return { app: scrub(bp.app || 'App', 40), entities, rules, ...(convert.length ? { convert } : {}) };
  }

  const newId = () => 'cat_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const bytes = (x) => JSON.stringify(x).length;

  // a live agent (or anything shaped like one) -> its template, or null when it has no name
  function templateFrom(agent, source) {
    if (!agent || typeof agent !== 'object') return null;
    const bp = cleanBp(agent.bp);
    const name = scrub(agent.name, 60); if (!name) return null;
    return { id: newId(), name, label: scrub(agent.label, 30), kind: clip(agent.kind || 'app', 20), d: scrub(agent.d, 600), bp, source: source === 'chief' ? 'chief' : 'you', at: Date.now(), usedAt: 0, uses: 0 };
  }

  // keeps only the template keys of a stored entry, so a hand-edited or old row cannot carry extra data
  function cleanEntry(e) {
    if (!e || typeof e !== 'object') return null;
    const bp = cleanBp(e.bp), name = scrub(e.name, 60); if (!name) return null;
    return { id: /^cat_[a-z0-9]{4,40}$/.test(String(e.id)) ? e.id : newId(), name, label: scrub(e.label, 30), kind: clip(e.kind || 'app', 20), d: scrub(e.d, 600), bp, source: e.source === 'chief' ? 'chief' : 'you', at: Number(e.at) || Date.now(), usedAt: Number(e.usedAt) || 0, uses: Math.max(0, Math.floor(Number(e.uses) || 0)) };
  }

  // one template per normalised name; a newer snapshot replaces the old one but keeps its id, use count and first-saved time
  function upsert(catalog, tpl) {
    const list = Array.isArray(catalog) ? catalog.slice() : [], key = norm(tpl.name), i = list.findIndex((x) => norm(x.name) === key);
    if (i < 0) return [tpl, ...list];
    const old = list[i]; list[i] = { ...tpl, id: old.id, at: old.at, usedAt: old.usedAt, uses: old.uses, source: old.source };
    return list;
  }
  const remove = (catalog, id) => (Array.isArray(catalog) ? catalog : []).filter((x) => x && x.id !== id);

  // same matching rules the Chief page uses for its agents: exact, then without the word "agent", then contains
  function find(catalog, query) {
    const q = norm(query); if (!q) return null;
    const list = Array.isArray(catalog) ? catalog : [];
    return list.find((x) => norm(x.name) === q) || (q.length >= 3 && (list.find((x) => norm(x.name).includes(q)) || list.find((x) => q.includes(norm(x.name)) && norm(x.name).length >= 3))) || null;
  }

  // a fresh agent from a template: a deep copy of the design, no knowledge, no records, no AI call
  function instantiate(tpl, { id, name } = {}) {
    const bp = tpl.bp ? JSON.parse(JSON.stringify(tpl.bp)) : null;
    return { id, name: clip(name, 60) || tpl.name, label: tpl.label || '', kind: tpl.kind || 'research', status: 'active', d: tpl.d || 'Ready for new tasks.', n: 0, r: null, group: 'work', custom: true, ...(bp ? { bp, db: {} } : {}), kb: [], kbSeeded: false, catId: tpl.id };
  }

  // Keeps the catalog in step with the live agents. Run on every save and on load: it covers every way an agent can be made
  // (Agents tab, Workplace, Chief, duplicate, agents that pre-date the catalog) and refreshes a template when its agent is edited.
  // Only custom agents are saved (not the built-in ones), and never an unfinished draft. A deleted agent needs no step: its
  // template was saved with it and stays. Sets agent.catId. Returns { catalog, changed }.
  const sig = (t) => JSON.stringify([t.name, t.label, t.kind, t.d, t.bp]);
  function sync(agents, catalog, source) {
    let list = Array.isArray(catalog) ? catalog.slice() : [], changed = false;
    const claimed = new Set();
    for (const a of agents || []) {
      if (!a || a._new || !a.custom) continue;
      const t = templateFrom(a, a.by === 'chief' ? 'chief' : source); if (!t) continue; // a.by: set when Chief built the agent
      let i = a.catId && !claimed.has(a.catId) ? list.findIndex((x) => x.id === a.catId) : -1;
      if (i < 0) i = list.findIndex((x) => norm(x.name) === norm(t.name) && !claimed.has(x.id));
      if (i < 0) { list = [t, ...list]; a.catId = t.id; claimed.add(t.id); changed = true; continue; }
      const old = list[i], next = { ...t, id: old.id, at: old.at, usedAt: old.usedAt, uses: old.uses, source: old.source };
      a.catId = old.id; claimed.add(old.id);
      if (sig(old) !== sig(next)) { list[i] = next; changed = true; }
    }
    return { catalog: list, changed };
  }
  // a template was used to make an agent
  const markUsed = (catalog, id) => (Array.isArray(catalog) ? catalog : []).map((x) => (x && x.id === id ? { ...x, uses: (x.uses || 0) + 1, usedAt: Date.now() } : x));

  // the size rules, run by the page before it saves and by the server on every write.
  // Drops what does not fit (never rejects): the oldest never-reused template that is not on the team goes first.
  // opts.onTeam = Set of template ids that live agents use (kept longest). Returns { catalog, dropped: [names] }.
  function trim(catalog, opts) {
    const onTeam = (opts && opts.onTeam) || new Set(), dropped = [];
    let list = (Array.isArray(catalog) ? catalog : []).map(cleanEntry).filter(Boolean), seen = new Set();
    list = list.filter((e) => { const k = norm(e.name); if (seen.has(k)) { dropped.push(e.name); return false; } seen.add(k); return true; }); // two templates with one name: the first stays, and the user is told
    list = list.filter((e) => { if (bytes(e) <= LIMITS.entryBytes) return true; dropped.push(e.name); return false; });
    const rank = (e) => (onTeam.has(e.id) ? 2 : e.uses > 0 ? 1 : 0); // evict low rank first, then oldest
    const order = () => list.slice().sort((a, b) => rank(a) - rank(b) || (a.usedAt || a.at) - (b.usedAt || b.at));
    while (list.length > LIMITS.entries || bytes(list) > LIMITS.totalBytes) { const v = order()[0]; if (!v) break; dropped.push(v.name); list = list.filter((e) => e !== v); }
    return { catalog: list, dropped };
  }

  const summary = (e) => {
    if (!e || !e.bp) return 'No records app';
    const bp = e.bp, ents = (bp.entities || []).map((x) => x.plural || x.name).filter(Boolean);
    return clip(bp.app, 40) + (ents.length ? ': ' + ents.slice(0, 4).join(', ') + (ents.length > 4 ? '…' : '') : '');
  };

  g.AgentCatalog = { LIMITS, KEYS, norm, cleanBp, templateFrom, cleanEntry, upsert, remove, find, instantiate, sync, markUsed, trim, summary };
})(typeof globalThis !== 'undefined' ? globalThis : window);
