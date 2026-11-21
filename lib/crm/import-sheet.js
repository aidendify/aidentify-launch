// One-shot import of the Leads Sheet snapshot (4 tabs) into a CRM workspace, in ONE transaction.
// dryRun rolls the transaction back, so the dry-run report is exactly what the real run would do.
// snapshot: { "Leads": [[header...], [row...]], "Todays Focus": [...], "DM targets": [...], "Social leads": [...] }
import { tx, one } from './db.js';
import { createBusiness, setTags, addHandles, cleanHandles } from './records.js';
import { normHandle, domainOf } from './util.js';
import { seedWorkspace } from './seed.js';

class Rollback extends Error {}
const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const CH = { IG: 'instagram', FB: 'facebook', LI: 'linkedin', X: 'x' };
const pad = (n) => String(n).padStart(2, '0');
// "2026-11-20", "21 Nov 2026", "20 Nov 1:44 PM", "18 Nov" → ISO (IST) or null
export function parseWhen(s, year = 2026) {
  s = String(s || '');
  let m = s.match(/(\d{4})-(\d{2})-(\d{2})(?:\s+(\d{1,2}):(\d{2}))?/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}T${pad(m[4] || 12)}:${m[5] || '00'}:00+05:30`;
  m = s.match(/(\d{1,2})\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?(?:\s+(\d{4}))?(?:,?\s+(\d{1,2}):(\d{2})\s*(am|pm)?)?/i);
  if (m) { let h = Number(m[4] || 12); if (m[6] && /pm/i.test(m[6]) && h < 12) h += 12; if (m[6] && /am/i.test(m[6]) && h === 12) h = 0; return `${m[3] || year}-${pad(MON[m[2].toLowerCase()])}-${pad(m[1])}T${pad(h)}:${m[5] || '00'}:00+05:30`; }
  return null;
}
export function splitCity(v) {
  const s = String(v || '').trim(); const m = s.match(/^([^(,]+?)\s*(?:\((.*)\))?$/);
  return m ? { city: m[1].trim(), area: (m[2] || '').trim() } : { city: s, area: '' };
}
// "Sent IG 21 Nov 2026; Sent FB 18 Nov 2026" / "IG sent 15 Nov; FB sent 18 Nov (personal)" → [{channel, at, account}]
export function parseDmStatus(s) {
  const out = [];
  for (const part of String(s || '').split(/;/)) {
    const m = part.match(/\b(?:sent\s+(IG|FB|LI|X)\b|(IG|FB|LI|X)\s+sent\b)(.*)/i);
    if (!m) continue;
    const ch = CH[(m[1] || m[2]).toUpperCase()], at = parseWhen(m[3]);
    out.push({ channel: ch, at, raw: part.trim() });
  }
  return out;
}
// Sent date column → [{type, at}] e.g. "2026-11-10 Email; day-3 follow-up 2026-11-13 10:28 IST; Last note 2026-11-17"
export function parseSentLog(s) {
  const out = []; let emailN = 0;
  for (const part of String(s || '').split(/;/)) {
    const at = parseWhen(part); if (!at) continue;
    if (/whats\s?app/i.test(part)) out.push({ type: 'whatsapp_sent', at, raw: part.trim() });
    else out.push({ type: emailN++ === 0 && !/follow|note|bump/i.test(part) ? 'email_sent' : 'email_followup', at, raw: part.trim() });
  }
  return out;
}
const STAGE_OF = { 'New': 'Researched', 'Preview built': 'Researched', 'Contacted': 'Contacted', 'Closed, no reply': 'Closed no reply', 'Bad email': null, 'Bounced': null };
const FIELDS = [['dm_text', 'DM text'], ['whatsapp_msg', 'WhatsApp message'], ['email_subject', 'Email subject'], ['email_body', 'Email body'], ['sheet_status', 'Sheet status'], ['dm_status', 'Sheet DM status'], ['sent_log', 'Sheet sent log'], ['reply_note', 'Sheet reply note'], ['sheet_row', 'Sheet row']];
const col = (h, r, name) => { const i = h.indexOf(name); return i < 0 ? '' : String(r[i] ?? '').trim(); };

export async function importSheet({ snapshot, ownerEmail, dryRun = true, actor = 'import:sheet' }) {
  const rep = { dry_run: dryRun, owner: ownerEmail, tabs: {}, merges: [], handle_conflicts: [], unparsed: [], unknown_status: [], unexplained: [] };
  const tab = (name) => snapshot[name] || snapshot[name.replace("'", '')] || [];
  try {
    await tx(async (t) => {
      let w = await t.one('select w.id from workspace w join member m on m.workspace_id = w.id where m.email = $1 limit 1', [ownerEmail]);
      if (!w) { w = await t.one('insert into workspace (name, owner_email) values ($1,$2) returning id', ['AIdentify CRM', ownerEmail]); await t.q("insert into member (workspace_id, email, role) values ($1,$2,'owner')", [w.id, ownerEmail]); await seedWorkspace(t, w.id); }
      const ws = Number(w.id); rep.workspace_id = ws;
      for (const [key, label] of FIELDS) await t.q("insert into field_def (workspace_id, key, label, type) values ($1,$2,$3,'text') on conflict (workspace_id, key) do nothing", [ws, key, label]);
      const stageId = async (name) => (await t.one('select s.id from stage s join pipeline p on p.id = s.pipeline_id and p.is_default where s.workspace_id = $1 and s.name = $2', [ws, name])).id;
      const setStage = async (bid, name) => { const sid = await stageId(name); await t.q('update opportunity set stage_id = $2 where business_id = $1', [bid, sid]); };
      const act = async (bid, type, a) => {
        const idem = `sheet:${bid}:${type}:${a.channel || ''}:${a.at || ''}`;
        const r = await t.one("insert into activity (workspace_id, business_id, type, channel, account, direction, body, meta, idem_key, created_by, at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,coalesce($11::timestamptz, now())) on conflict (workspace_id, idem_key) do nothing returning id",
          [ws, bid, type, a.channel || '', a.account || '', a.direction || 'out', a.body || '', JSON.stringify({ source: 'sheet', raw: a.raw || '' }), idem, actor, a.at]);
        return !!r;
      };
      const safeHandles = (list, where) => { const out = []; for (const h of list) { if (!h.value) continue; try { out.push(...cleanHandles([h])); } catch { rep.unparsed.push({ where, field: h.kind, value: String(h.value).slice(0, 80) }); } } return out; };

      /* ---- Leads ---- */
      const L = tab('Leads'), h = L[0] || [], rows = L.slice(1);
      const T = rep.tabs.Leads = { rows: rows.length, created: 0, matched_existing: 0, activities: 0, handles_conflict: 0 };
      const byName = new Map();
      for (const [i, r] of rows.entries()) {
        const rowNo = i + 2, name = col(h, r, 'Business Name'); if (!name) { rep.unexplained.push({ tab: 'Leads', row: rowNo, why: 'no business name' }); continue; }
        const status = col(h, r, 'Status'), signals = col(h, r, 'Contact signals'), { city, area } = splitCity(col(h, r, 'City / Area'));
        if (!(status in STAGE_OF)) rep.unknown_status.push({ tab: 'Leads', row: rowNo, status });
        const site = (signals.match(/Website:\s*([^\s;,]+)/i) || [])[1] || '';
        const emailBad = status === 'Bad email' ? 'bad' : status === 'Bounced' ? 'bounced' : /guess/i.test(col(h, r, 'Notes')) ? 'guessed' : 'unknown';
        const handles = safeHandles([
          { kind: 'whatsapp', value: col(h, r, 'Phone (WhatsApp)') }, { kind: 'email', value: col(h, r, 'Email'), validity: emailBad },
          { kind: 'instagram', value: col(h, r, 'Instagram URL') }, { kind: 'facebook', value: col(h, r, 'Facebook URL') }, { kind: 'linkedin', value: col(h, r, 'LinkedIn URL') },
          ...(site && domainOf(site) ? [{ kind: 'website', value: site }] : []),
        ], `Leads row ${rowNo}`);
        const dmStatus = col(h, r, 'DM status');
        if (/can.?t message/i.test(dmStatus)) for (const x of handles) if (['instagram', 'facebook'].includes(x.kind)) x.validity = 'cant_message';
        const cat = col(h, r, 'Category');
        const tags = ['sheet-import', /^clinic/i.test(cat) ? 'clinic' : null, /pending/i.test(dmStatus) ? 'warmup-exempt' : null].filter(Boolean);
        const res = await createBusiness(ws, actor, {
          name, category: cat, city, area, website: site, priority: ['High', 'Medium', 'Low'].includes(col(h, r, 'Priority')) ? col(h, r, 'Priority') : '',
          pain_signal: col(h, r, 'Pain signal'), opener: col(h, r, 'Personalised opener (draft)'), contact_signals: signals, notes: col(h, r, 'Notes'), next_action: col(h, r, 'Next action'), status_raw: status, source: 'Sheet: Leads',
          added_on: parseWhen(col(h, r, 'Date added')) ? col(h, r, 'Date added').slice(0, 10) : undefined, tags,
          fields: { dm_text: col(h, r, 'DM text'), whatsapp_msg: col(h, r, 'WhatsApp message'), email_subject: col(h, r, 'Email subject'), email_body: col(h, r, 'Email body'), sheet_status: status, dm_status: dmStatus, sent_log: col(h, r, 'Sent date'), reply_note: col(h, r, 'Reply'), sheet_row: 'Leads!' + rowNo },
          handles: [],
        }, { upsert: true, t });
        const bid = res.id;
        if (res.created) T.created++; else { T.matched_existing++; rep.merges.push({ tab: 'Leads', row: rowNo, into: bid, matched_by: res.matched_by }); }
        const skipped = await addHandles(t, ws, bid, handles);
        for (const s of skipped) { T.handles_conflict++; rep.handle_conflicts.push({ tab: 'Leads', row: rowNo, kind: s.kind, owner_business: s.owner }); }
        byName.set(name.toLowerCase(), bid);
        let n = 0;
        n += await act(bid, 'import', { direction: 'none', body: `Imported from the Leads Sheet (row ${rowNo}, status "${status}").` }) ? 1 : 0;
        const sent = parseSentLog(col(h, r, 'Sent date'));
        if (col(h, r, 'Sent date') && !sent.length) rep.unparsed.push({ where: `Leads row ${rowNo}`, field: 'Sent date', value: col(h, r, 'Sent date').slice(0, 80) });
        for (const s of sent) n += await act(bid, s.type, { channel: s.type.startsWith('whatsapp') ? 'whatsapp' : 'email', account: s.type.startsWith('email') ? 'contact.aidentify@gmail.com' : '', at: s.at, raw: s.raw, body: s.type === 'email_sent' ? col(h, r, 'Email subject') : '' }) ? 1 : 0;
        const dms = parseDmStatus(dmStatus);
        if (/sent/i.test(dmStatus) && !dms.length) rep.unparsed.push({ where: `Leads row ${rowNo}`, field: 'DM status', value: dmStatus.slice(0, 80) });
        for (const d of dms) n += await act(bid, 'dm_first', { channel: d.channel, at: d.at, raw: d.raw, account: d.channel === 'instagram' ? 'ai.aidentify' : '', body: col(h, r, 'DM text') }) ? 1 : 0;
        const reply = col(h, r, 'Reply');
        if (/bounced/i.test(reply)) n += await act(bid, 'email_bounce', { channel: 'email', direction: 'in', at: parseWhen(reply), raw: reply, body: reply }) ? 1 : 0;
        if (/auto-?acknowledg/i.test(reply)) n += await act(bid, 'email_auto', { channel: 'email', direction: 'in', at: parseWhen(reply), raw: reply, body: reply }) ? 1 : 0;
        T.activities += n;
        let stage = STAGE_OF[status] || 'Researched';
        if ((dms.length || sent.length) && stage === 'Researched') stage = 'Contacted';
        await setStage(bid, stage);
      }

      /* ---- Today's Focus: tag + smart list, no new records ---- */
      const F = tab("Today's Focus"), fh = F[0] || [], frows = F.slice(1);
      const TF = rep.tabs["Today's Focus"] = { rows: frows.length, matched: 0, created: 0 };
      for (const [i, r] of frows.entries()) {
        const bid = byName.get(col(fh, r, 'Business Name').toLowerCase());
        if (!bid) { rep.unexplained.push({ tab: "Today's Focus", row: i + 2, why: 'no matching Leads row' }); continue; }
        await setTags(t, ws, bid, ['todays-focus']); TF.matched++;
      }
      if (frows.length) await t.q("insert into smart_list (workspace_id, name, filters) values ($1, $2, $3) on conflict (workspace_id, name) do update set filters = excluded.filters", [ws, "Today's Focus (from Sheet)", JSON.stringify({ tag: 'todays-focus' })]);

      /* ---- DM targets ---- */
      const D = tab('DM targets'), dh = D[0] || [], drows = D.slice(1).filter((r) => r.some((x) => String(x || '').trim()));
      const TD = rep.tabs['DM targets'] = { rows: drows.length, matched: 0, created: 0, activities: 0, handles_added: 0, handles_conflict: 0 };
      for (const [i, r] of drows.entries()) {
        const rowNo = i + 2, name = col(dh, r, 'Clinic'); if (!name) { rep.unexplained.push({ tab: 'DM targets', row: rowNo, why: 'no name' }); continue; }
        const { city, area } = splitCity(col(dh, r, 'Area'));
        const xh = col(dh, r, 'X handle').replace(/^@/, '');
        const dmStatus = col(dh, r, 'DM status');
        const handles = safeHandles([{ kind: 'instagram', value: col(dh, r, 'Instagram URL') }, { kind: 'facebook', value: col(dh, r, 'Facebook URL') }, ...(xh && /^[A-Za-z0-9_]{1,30}$/.test(xh) ? [{ kind: 'x', value: xh }] : []), ...(domainOf(col(dh, r, 'Website')) ? [{ kind: 'website', value: col(dh, r, 'Website') }] : [])], `DM targets row ${rowNo}`);
        if (/ig page gone|can.?t message/i.test(dmStatus)) for (const x of handles) if (x.kind === 'instagram') x.validity = 'cant_message';
        let bid = byName.get(name.toLowerCase()), how = 'name';
        if (!bid) {
          const res = await createBusiness(ws, actor, { name, category: 'Clinics / ' + col(dh, r, 'Niche'), city, area, website: col(dh, r, 'Website'), source: 'Sheet: DM targets', notes: col(dh, r, 'Notes'), tags: ['sheet-import', 'clinic', /ready/i.test(dmStatus) ? 'warmup-exempt' : null].filter(Boolean), fields: { dm_text: col(dh, r, 'Instagram DM'), dm_status: dmStatus, sheet_row: 'DM targets!' + rowNo }, handles }, { upsert: true, t });
          bid = res.id; how = res.matched_by;
          if (res.created) { TD.created++; await act(bid, 'import', { direction: 'none', body: `Imported from DM targets (row ${rowNo}).` }); }
          else { TD.matched++; rep.merges.push({ tab: 'DM targets', row: rowNo, into: bid, matched_by: how }); }
        } else {
          TD.matched++;
          const cur = await t.one('select fields, notes from business where id = $1', [bid]);
          const extra = {}; if (!cur.fields.dm_text && col(dh, r, 'Instagram DM')) extra.dm_text = col(dh, r, 'Instagram DM');
          extra.dm_target_status = dmStatus; extra.dm_target_row = 'DM targets!' + rowNo;
          await t.q("update business set fields = fields || $2::jsonb, notes = case when $3 = '' then notes else notes || E'\\n[DM targets] ' || $3 end where id = $1", [bid, JSON.stringify(extra), col(dh, r, 'Notes')]);
          if (/ready/i.test(dmStatus)) await setTags(t, ws, bid, ['warmup-exempt']);
        }
        const skipped = await addHandles(t, ws, bid, handles);
        TD.handles_added += skipped.added;
        for (const s of skipped) { TD.handles_conflict++; rep.handle_conflicts.push({ tab: 'DM targets', row: rowNo, kind: s.kind, owner_business: s.owner }); }
        for (const d of parseDmStatus(dmStatus)) {
          const dup = await t.one("select 1 from activity where business_id = $1 and type = 'dm_first' and channel = $2", [bid, d.channel]);
          if (dup) continue;
          if (await act(bid, 'dm_first', { channel: d.channel, at: d.at, raw: d.raw, body: d.channel === 'facebook' ? col(dh, r, 'Facebook DM') : col(dh, r, 'Instagram DM') })) TD.activities++;
        }
        const o = await t.one('select s.name from opportunity o join stage s on s.id = o.stage_id where o.business_id = $1', [bid]);
        if (parseDmStatus(dmStatus).length && ['New', 'Researched', 'Warmed'].includes(o.name)) await setStage(bid, 'Contacted');
      }

      /* ---- Social leads ---- */
      const S = tab('Social leads'), sh = S[0] || [], srows = S.slice(1).filter((r) => r.some((x) => String(x || '').trim()));
      const TS = rep.tabs['Social leads'] = { rows: srows.length, imported: 0 };
      for (const [i, r] of srows.entries()) {
        const platform = { instagram: 'instagram', ig: 'instagram', facebook: 'facebook', fb: 'facebook', linkedin: 'linkedin', li: 'linkedin', x: 'x' }[col(sh, r, 'Platform').toLowerCase()];
        const word = (col(sh, r, 'Post/Trigger word').toUpperCase().match(/CLINIC|DEMO|RECALL/) || [])[0];
        const prof = col(sh, r, 'Handle/Profile URL');
        if (!platform || !word || !normHandle(platform, prof)) { rep.unexplained.push({ tab: 'Social leads', row: i + 2, why: 'needs platform, trigger word and profile' }); continue; }
        const res = await createBusiness(ws, actor, { name: '@' + normHandle(platform, prof), source: 'Social: ' + platform, tags: ['social-lead', 'sheet-import'], handles: [{ kind: platform, value: prof }] }, { upsert: true, t });
        await t.q('insert into trigger_event (workspace_id, business_id, platform, profile_url, trigger_word, comment_text, external_id, status, at) values ($1,$2,$3,$4,$5,$6,$7,$8,coalesce($9::timestamptz, now())) on conflict do nothing', [ws, res.id, platform, prof, word, col(sh, r, 'Comment text'), 'sheet:' + (i + 2), col(sh, r, 'Status') || 'new', parseWhen(col(sh, r, 'Date'))]);
        TS.imported++;
      }
      const tot = await t.one(`select (select count(*)::int from business where workspace_id = $1) businesses, (select count(*)::int from handle where workspace_id = $1) handles, (select count(*)::int from activity where workspace_id = $1) activities, (select count(*)::int from trigger_event where workspace_id = $1) triggers`, [ws]);
      rep.totals_after = tot;
      rep.stages = await t.q('select s.name, count(o.id)::int n from stage s join pipeline p on p.id = s.pipeline_id and p.is_default left join opportunity o on o.stage_id = s.id where s.workspace_id = $1 group by s.id order by s.position', [ws]);
      if (dryRun) throw new Rollback();
    });
  } catch (e) { if (!(e instanceof Rollback)) throw e; }
  return rep;
}
export async function workspaceIdFor(email) { const r = await one('select workspace_id from member where email = $1 limit 1', [email]); return r && r.workspace_id; }
