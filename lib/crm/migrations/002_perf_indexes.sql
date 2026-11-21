-- Hot paths found by scripts/crm-load.mjs (10k businesses): work queues, reply checks, caps, board.
create index if not exists activity_business_type on activity(business_id, type, channel);
create index if not exists activity_ws_type_at on activity(workspace_id, type, at desc);
create index if not exists handle_ws_kind on handle(workspace_id, kind);
create index if not exists opportunity_business on opportunity(business_id);
create index if not exists business_tag_business on business_tag(business_id);
create index if not exists enrollment_due on enrollment(workspace_id, status, next_due_at);
create index if not exists task_ws_open on task(workspace_id, due_at) where done_at is null;
