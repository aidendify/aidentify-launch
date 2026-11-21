-- AIdentify CRM v1 schema. Every row is scoped by workspace_id.
create table workspace (
  id bigserial primary key,
  name text not null,
  owner_email text not null unique,
  settings jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create table member (
  workspace_id bigint not null references workspace(id) on delete cascade,
  email text not null,
  role text not null check (role in ('owner','member')),
  created_at timestamptz not null default now(),
  primary key (workspace_id, email)
);
create index member_email on member(email);
create table api_key (
  id bigserial primary key,
  workspace_id bigint not null references workspace(id) on delete cascade,
  name text not null,
  prefix text not null,
  hash text not null unique,
  scope text not null check (scope in ('read','write','admin')),
  created_by text,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);
create table business (
  id bigserial primary key,
  workspace_id bigint not null references workspace(id) on delete cascade,
  name text not null,
  category text not null default '',
  city text not null default '',
  area text not null default '',
  website text not null default '',
  domain text not null default '',
  priority text not null default '' check (priority in ('','High','Medium','Low')),
  pain_signal text not null default '',
  opener text not null default '',
  contact_signals text not null default '',
  source text not null default '',
  owner_email text not null default '',
  notes text not null default '',
  next_action text not null default '',
  status_raw text not null default '',
  fields jsonb not null default '{}',
  added_on date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index business_ws_name on business(workspace_id, lower(name));
create index business_ws_domain on business(workspace_id, domain) where domain <> '';
create table contact (
  id bigserial primary key,
  workspace_id bigint not null references workspace(id) on delete cascade,
  business_id bigint not null references business(id) on delete cascade,
  name text not null,
  role text not null default '',
  email text not null default '',
  phone text not null default '',
  created_at timestamptz not null default now()
);
create table handle (
  id bigserial primary key,
  workspace_id bigint not null references workspace(id) on delete cascade,
  business_id bigint not null references business(id) on delete cascade,
  kind text not null check (kind in ('email','phone','whatsapp','instagram','facebook','linkedin','x','website')),
  value text not null,
  norm text not null,
  validity text not null default 'unknown' check (validity in ('unknown','verified','guessed','bounced','bad','cant_message')),
  note text not null default '',
  created_at timestamptz not null default now(),
  unique (workspace_id, kind, norm)
);
create index handle_business on handle(business_id);
create table tag (
  id bigserial primary key,
  workspace_id bigint not null references workspace(id) on delete cascade,
  name text not null,
  name_lc text not null,
  unique (workspace_id, name_lc)
);
create table business_tag (
  business_id bigint not null references business(id) on delete cascade,
  tag_id bigint not null references tag(id) on delete cascade,
  primary key (business_id, tag_id)
);
create table field_def (
  id bigserial primary key,
  workspace_id bigint not null references workspace(id) on delete cascade,
  key text not null,
  label text not null,
  type text not null check (type in ('text','number','date','select','url')),
  options jsonb not null default '[]',
  unique (workspace_id, key)
);
create table pipeline (
  id bigserial primary key,
  workspace_id bigint not null references workspace(id) on delete cascade,
  name text not null,
  is_default boolean not null default false
);
create table stage (
  id bigserial primary key,
  workspace_id bigint not null references workspace(id) on delete cascade,
  pipeline_id bigint not null references pipeline(id) on delete cascade,
  name text not null,
  position int not null,
  kind text not null default 'open' check (kind in ('open','won','lost')),
  unique (pipeline_id, name)
);
create table opportunity (
  id bigserial primary key,
  workspace_id bigint not null references workspace(id) on delete cascade,
  business_id bigint not null references business(id) on delete cascade,
  pipeline_id bigint not null references pipeline(id) on delete cascade,
  stage_id bigint not null references stage(id),
  value numeric,
  stage_changed_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (business_id, pipeline_id)
);
create index opp_stage on opportunity(workspace_id, stage_id);
create table activity (
  id bigserial primary key,
  workspace_id bigint not null references workspace(id) on delete cascade,
  business_id bigint references business(id) on delete cascade,
  type text not null,
  channel text not null default '',
  account text not null default '',
  direction text not null default 'none' check (direction in ('out','in','none')),
  body text not null default '',
  status text not null default '',
  meta jsonb not null default '{}',
  idem_key text,
  created_by text not null default '',
  at timestamptz not null default now(),
  unique (workspace_id, idem_key)
);
create index activity_business on activity(business_id, at desc);
create index activity_ws_at on activity(workspace_id, at desc);
create table thread (
  id bigserial primary key,
  workspace_id bigint not null references workspace(id) on delete cascade,
  business_id bigint references business(id) on delete cascade,
  channel text not null,
  external_id text not null,
  subject text not null default '',
  unread boolean not null default false,
  last_at timestamptz not null default now(),
  unique (workspace_id, channel, external_id)
);
create table message (
  id bigserial primary key,
  workspace_id bigint not null references workspace(id) on delete cascade,
  thread_id bigint not null references thread(id) on delete cascade,
  business_id bigint references business(id) on delete cascade,
  direction text not null check (direction in ('out','in')),
  from_addr text not null default '',
  to_addr text not null default '',
  body text not null default '',
  external_id text,
  kind text not null default 'message',
  at timestamptz not null default now(),
  unique (workspace_id, external_id)
);
create table sequence (
  id bigserial primary key,
  workspace_id bigint not null references workspace(id) on delete cascade,
  name text not null,
  channel text not null,
  active boolean not null default true,
  steps jsonb not null,
  close_after_days int not null default 3,
  created_at timestamptz not null default now()
);
create table enrollment (
  id bigserial primary key,
  workspace_id bigint not null references workspace(id) on delete cascade,
  sequence_id bigint not null references sequence(id) on delete cascade,
  business_id bigint not null references business(id) on delete cascade,
  status text not null default 'active' check (status in ('active','completed','stopped')),
  step_index int not null default 0,
  started_at timestamptz not null,
  next_due_at timestamptz,
  stopped_reason text not null default '',
  unique (sequence_id, business_id)
);
create table draft (
  id bigserial primary key,
  workspace_id bigint not null references workspace(id) on delete cascade,
  business_id bigint not null references business(id) on delete cascade,
  channel text not null,
  kind text not null default 'first' check (kind in ('first','followup','reply')),
  subject text not null default '',
  body text not null,
  to_addr text not null default '',
  status text not null default 'pending' check (status in ('pending','approved','rejected','sent','failed')),
  lint jsonb not null default '[]',
  enrollment_id bigint references enrollment(id) on delete set null,
  step_index int,
  note text not null default '',
  decided_by text not null default '',
  decided_at timestamptz,
  sent_at timestamptz,
  result jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index draft_status on draft(workspace_id, status);
create table task (
  id bigserial primary key,
  workspace_id bigint not null references workspace(id) on delete cascade,
  business_id bigint references business(id) on delete cascade,
  title text not null,
  due_at timestamptz,
  owner_email text not null default '',
  done_at timestamptz,
  created_at timestamptz not null default now()
);
create table smart_list (
  id bigserial primary key,
  workspace_id bigint not null references workspace(id) on delete cascade,
  name text not null,
  filters jsonb not null,
  unique (workspace_id, name)
);
create table trigger_event (
  id bigserial primary key,
  workspace_id bigint not null references workspace(id) on delete cascade,
  business_id bigint references business(id) on delete set null,
  platform text not null,
  profile_url text not null default '',
  handle text not null default '',
  trigger_word text not null,
  comment_text text not null default '',
  external_id text not null,
  status text not null default 'new',
  at timestamptz not null default now(),
  unique (workspace_id, platform, external_id)
);
create table calendar (
  id bigserial primary key,
  workspace_id bigint not null references workspace(id) on delete cascade,
  slug text not null unique,
  name text not null,
  duration_min int not null default 15,
  buffer_min int not null default 0,
  tz_offset_min int not null default 330,
  days int[] not null default '{1,2,3,4,5}',
  start_min int not null default 600,
  end_min int not null default 1080,
  min_notice_h int not null default 2,
  horizon_days int not null default 21,
  active boolean not null default true
);
create table booking (
  id bigserial primary key,
  workspace_id bigint not null references workspace(id) on delete cascade,
  calendar_id bigint not null references calendar(id) on delete cascade,
  business_id bigint references business(id) on delete set null,
  start_at timestamptz not null,
  end_at timestamptz not null,
  name text not null,
  email text not null default '',
  phone text not null default '',
  status text not null default 'booked' check (status in ('booked','cancelled')),
  sync_status text not null default 'pending',
  external_event_id text not null default '',
  created_at timestamptz not null default now()
);
create unique index booking_slot on booking(calendar_id, start_at) where status = 'booked';
create table form (
  id bigserial primary key,
  workspace_id bigint not null references workspace(id) on delete cascade,
  slug text not null unique,
  name text not null,
  fields jsonb not null,
  tag text not null default '',
  active boolean not null default true
);
create table form_submission (
  id bigserial primary key,
  workspace_id bigint not null references workspace(id) on delete cascade,
  form_id bigint not null references form(id) on delete cascade,
  business_id bigint references business(id) on delete set null,
  data jsonb not null,
  at timestamptz not null default now()
);
create table webhook (
  id bigserial primary key,
  workspace_id bigint not null references workspace(id) on delete cascade,
  url text not null,
  events text[] not null,
  secret text not null,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create table webhook_delivery (
  id bigserial primary key,
  workspace_id bigint not null references workspace(id) on delete cascade,
  webhook_id bigint not null references webhook(id) on delete cascade,
  event text not null,
  status_code int,
  ok boolean not null,
  error text not null default '',
  payload jsonb not null,
  at timestamptz not null default now()
);
create table audit_log (
  id bigserial primary key,
  workspace_id bigint not null references workspace(id) on delete cascade,
  actor text not null,
  action text not null,
  entity text not null,
  entity_id text not null default '',
  detail jsonb not null default '{}',
  at timestamptz not null default now()
);
create index audit_ws_at on audit_log(workspace_id, at desc);
