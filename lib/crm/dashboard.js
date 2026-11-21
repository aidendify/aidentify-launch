// Dashboard and daily brief: every number is one SQL count over the same tables (tests compare them).
import { q, one } from './db.js';
import { istDay, istDayStart, int } from './util.js';
import { capUsage } from './outreach.js';

export async function dashboard(ws, query, now = new Date()) {
  const days = query.get('days') ? int(query.get('days'), 'days', { min: 1, max: 90 }) : 14;
  const today = istDayStart(istDay(now)), from = new Date(today.getTime() - (days - 1) * 864e5), to = new Date(today.getTime() + 864e5);
  const [funnel, touches, byChannel, byCategory, seq, tasks, unread, drafts, totals] = await Promise.all([
    q(`select s.id, s.name, s.kind, s.position, count(o.id)::int n from stage s join pipeline p on p.id = s.pipeline_id and p.is_default
       left join opportunity o on o.stage_id = s.id where s.workspace_id = $1 group by s.id order by s.position`, [ws]),
    q(`select to_char((at + interval '330 minutes')::date, 'YYYY-MM-DD') as d, channel, count(*)::int n from activity
       where workspace_id = $1 and direction = 'out' and at >= $2 and at < $3 group by 1, 2`, [ws, from, to]),
    q(`select c.channel, count(distinct c.business_id)::int contacted,
         count(distinct r.business_id)::int replied from activity c
       left join activity r on r.business_id = c.business_id and r.channel = c.channel and r.type in ('dm_reply','email_reply','whatsapp_reply')
       where c.workspace_id = $1 and c.type in ('dm_first','email_sent','whatsapp_sent') group by 1 order by 2 desc`, [ws]),
    q(`select coalesce(nullif(split_part(b.category, ' / ', 1), ''), 'Uncategorised') category, count(distinct b.id)::int businesses,
         count(distinct c.business_id)::int contacted, count(distinct r.business_id)::int replied
       from business b left join activity c on c.business_id = b.id and c.direction = 'out' and c.type in ('dm_first','email_sent','whatsapp_sent')
       left join activity r on r.business_id = b.id and r.type in ('dm_reply','email_reply','whatsapp_reply')
       where b.workspace_id = $1 group by 1 order by 2 desc`, [ws]),
    q(`select s.name, e.status, count(*)::int n from enrollment e join sequence s on s.id = e.sequence_id where e.workspace_id = $1 group by 1, 2 order by 1, 2`, [ws]),
    one(`select count(*) filter (where done_at is null and due_at < $2)::int due_today, count(*) filter (where done_at is null and due_at < $3)::int overdue, count(*) filter (where done_at is null)::int open from task where workspace_id = $1`, [ws, to, now]),
    one(`select count(*)::int n from thread where workspace_id = $1 and unread`, [ws]),
    one(`select count(*) filter (where status = 'pending')::int pending, count(*) filter (where status = 'approved')::int approved from draft where workspace_id = $1`, [ws]),
    one(`select (select count(*)::int from business where workspace_id = $1) businesses,
         (select count(distinct business_id)::int from activity where workspace_id = $1 and direction = 'out' and type in ('dm_first','dm_followup','email_sent','email_followup','whatsapp_sent','call')) contacted,
         (select count(distinct business_id)::int from activity where workspace_id = $1 and type in ('dm_reply','email_reply','whatsapp_reply')) replied,
         (select count(*)::int from booking where workspace_id = $1 and status = 'booked') bookings`, [ws]),
  ]);
  const series = []; for (let i = 0; i < days; i++) series.push(istDay(new Date(from.getTime() + i * 864e5 + 3600e3)));
  const channels = [...new Set(touches.map((r) => r.channel || 'other'))].sort();
  const perDay = channels.map((ch) => ({ channel: ch, values: series.map((d) => touches.filter((r) => (r.channel || 'other') === ch && r.d === d).reduce((a, r) => a + r.n, 0)) }));
  const rate = (r) => ({ ...r, reply_rate: r.contacted ? Math.round((r.replied / r.contacted) * 1000) / 10 : 0 });
  return { generated_at: now.toISOString(), days: series, totals, funnel, touches: perDay, reply_by_channel: byChannel.map(rate), reply_by_category: byCategory.map(rate), sequences: seq, tasks, inbox_unread: unread.n, drafts, caps: await capUsage(ws, now) };
}
export async function brief(ws, now = new Date()) {
  const since = new Date(now.getTime() - 864e5);
  const [replies, triggers, tasks, d] = await Promise.all([
    q("select a.business_id, b.name, a.channel, a.type, left(a.body, 200) body, a.at from activity a join business b on b.id = a.business_id where a.workspace_id = $1 and a.type in ('dm_reply','email_reply','whatsapp_reply') and a.at >= $2 order by a.at desc", [ws, since]),
    q("select e.platform, e.trigger_word, e.handle, e.business_id, e.at from trigger_event e where e.workspace_id = $1 and e.at >= $2 order by e.at desc", [ws, since]),
    q("select id, title, due_at, business_id from task where workspace_id = $1 and done_at is null and due_at < $2 order by due_at limit 50", [ws, new Date(istDayStart(istDay(now)).getTime() + 864e5)]),
    dashboard(ws, new URLSearchParams('days=1'), now),
  ]);
  return { date: istDay(now), replies_24h: replies, triggers_24h: triggers, tasks_due: tasks, drafts: d.drafts, inbox_unread: d.inbox_unread, caps: d.caps.caps, totals: d.totals, touched_today: d.touches.reduce((a, s) => a + s.values[0], 0) };
}
