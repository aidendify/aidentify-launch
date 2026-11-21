// New workspace defaults: the outreach pipeline, the Day 0 / 3 / 7 sequences, starter smart lists, daily caps.
export const DEFAULT_STAGES = [
  ['New', 'open'], ['Researched', 'open'], ['Warmed', 'open'], ['Contacted', 'open'], ['Replied', 'open'],
  ['Demo booked', 'open'], ['Trial', 'open'], ['Won', 'won'], ['Lost', 'lost'], ['Closed no reply', 'lost'],
];
export const DEFAULT_CAPS = { instagram: 10, linkedin_connect: 10, linkedin: 5, facebook: 5, x: 5, email: 15 };
const EMAIL_STEPS = [
  { day: 0, kind: 'first', subject: '{{subject}}', body: '{{opener}}' },
  { day: 3, kind: 'followup', subject: 'Re: {{subject}}', body: 'Hi {{name}} team,\n\nOne quick tip while you look at this: replying to a new enquiry within the first hour is when most patients decide where to book. A short auto-drafted reply that you approve keeps that window covered after closing time.\n\nHappy to show you how it works in 15 minutes.\n\nTeam AIdentify' },
  { day: 7, kind: 'followup', subject: 'Re: {{subject}}', body: 'Hi {{name}} team,\n\nLast note from me. If after-hours enquiries are not a problem for you right now, no worries at all. If they are, just reply here and we will set up a short call.\n\nTeam AIdentify' },
];
const DM_STEPS = [
  { day: 0, kind: 'first', body: '{{dm_opener}}' },
  { day: 3, kind: 'followup', body: 'One small tip for {{name}}: a pinned reply on enquiries that come in after closing tells people when they will hear back. Do you use anything like that today?' },
  { day: 7, kind: 'followup', body: 'Last note from me. If after-hours enquiries ever become a headache, happy to share how other clinics handle them.' },
];
export async function seedWorkspace(t, ws) {
  const p = await t.one('insert into pipeline (workspace_id, name, is_default) values ($1, $2, true) returning id', [ws, 'Outreach']);
  let i = 0; for (const [name, kind] of DEFAULT_STAGES) await t.q('insert into stage (workspace_id, pipeline_id, name, position, kind) values ($1,$2,$3,$4,$5)', [ws, p.id, name, i++, kind]);
  await t.q('insert into sequence (workspace_id, name, channel, steps) values ($1,$2,$3,$4), ($1,$5,$6,$7)', [ws, 'Email: Day 0, 3, 7', 'email', JSON.stringify(EMAIL_STEPS), 'Instagram DM: Day 0, 3, 7', 'instagram', JSON.stringify(DM_STEPS)]);
  await t.q('insert into smart_list (workspace_id, name, filters) values ($1,$2,$3), ($1,$4,$5), ($1,$6,$7)', [ws,
    'Clinics in Hyderabad', JSON.stringify({ category: 'clinic', city: 'hyderabad' }),
    'Clinics in Bengaluru', JSON.stringify({ category: 'clinic', city: 'bengaluru' }),
    'Warmed, no first DM yet', JSON.stringify({ warmed_days: 1, no_first_dm: true })]);
  await t.q("update workspace set settings = jsonb_set(settings, '{caps}', $2::jsonb) where id = $1", [ws, JSON.stringify(DEFAULT_CAPS)]);
}
