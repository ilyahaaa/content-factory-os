begin;

-- Command and runner accounts are provisioned separately by the operator.
do $$
begin
  if not exists (select from pg_catalog.pg_roles where rolname = 'cfos_content_runner') then
    create role cfos_content_runner nologin;
  end if;
end;
$$;
grant usage on schema public to cfos_content_runner;

alter table public.telegram_connections add column actor_user_id uuid references auth.users on delete restrict;
alter table public.telegram_deliveries drop constraint telegram_deliveries_kind_check;
alter table public.telegram_deliveries add column command_reply jsonb;
alter table public.projects add column editorial_timezone text not null default 'UTC';
alter table public.telegram_deliveries add constraint telegram_deliveries_kind_check
  check (kind in ('pair', 'text', 'media', 'too_long', 'command'));

create table cfos_private.telegram_command_logins (
  login name not null,
  bot_id bigint not null check (bot_id between 1 and 9007199254740991),
  primary key (login, bot_id)
);
create table cfos_private.content_runner_projects (
  login name,
  tenant_id uuid,
  project_id uuid,
  primary key (login, tenant_id, project_id),
  foreign key (tenant_id, project_id) references public.projects on delete restrict
);
alter table cfos_private.telegram_command_logins enable row level security;
alter table cfos_private.content_runner_projects enable row level security;
revoke all on cfos_private.telegram_command_logins, cfos_private.content_runner_projects
  from public, anon, authenticated, service_role, cfos_telegram_worker, cfos_content_runner;

-- A review stores an independent copy of the exact text, keyed by the review revision.
create table public.publication_review_versions (
  tenant_id uuid,
  project_id uuid,
  publication_id uuid,
  review_revision integer check (review_revision > 0),
  title text not null,
  body text not null,
  format text not null,
  created_at timestamptz not null default now(),
  primary key (tenant_id, project_id, publication_id, review_revision),
  foreign key (tenant_id, project_id, publication_id) references public.publications on delete restrict
);
alter table public.publication_review_versions enable row level security;
revoke all on public.publication_review_versions from public, anon, authenticated, service_role, cfos_telegram_worker, cfos_content_runner;
grant select on public.publication_review_versions to authenticated;
create policy publication_review_versions_read on public.publication_review_versions for select to authenticated
  using (cfos_private.is_member(tenant_id));

-- Only the current legacy review can be reconstructed. Historical decisions remain untouched.
insert into public.publication_review_versions (tenant_id, project_id, publication_id, review_revision, title, body, format)
  select tenant_id, project_id, id, review_revision, title, body, format
    from public.publications where review_revision is not null;

create function cfos_private.capture_review_version() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.publication_review_versions (tenant_id, project_id, publication_id, review_revision, title, body, format)
    values (new.tenant_id, new.project_id, new.id, new.review_revision, new.title, new.body, new.format);
  return null;
end;
$$;
revoke all on function cfos_private.capture_review_version() from public, anon, authenticated, service_role;
create trigger capture_review_version after update on public.publications
  for each row when (new.status = 'in_review' and old.review_revision is distinct from new.review_revision)
  execute function cfos_private.capture_review_version();

create function cfos_private.require_review_version() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.publication_review_versions v join public.publications p
      on (p.tenant_id, p.project_id, p.id) = (v.tenant_id, v.project_id, v.publication_id)
    where (v.tenant_id, v.project_id, v.publication_id, v.review_revision) =
      (new.tenant_id, new.project_id, new.publication_id, new.review_revision)
      and p.status = 'in_review' and p.review_revision = v.review_revision
      and (p.title, p.body, p.format) = (v.title, v.body, v.format)
  ) then
    raise exception 'Approval requires the exact current review version.' using errcode = '40001';
  end if;
  return new;
end;
$$;
revoke all on function cfos_private.require_review_version() from public, anon, authenticated, service_role;
create trigger require_review_version before insert on public.approvals
  for each row execute function cfos_private.require_review_version();

create table public.content_jobs (
  tenant_id uuid,
  project_id uuid,
  id uuid default gen_random_uuid(),
  idea_id uuid not null,
  actor_id uuid not null references auth.users on delete restrict,
  connection_id uuid not null,
  format text not null check (format in ('threads', 'carousel', 'reels')),
  config jsonb not null check (jsonb_typeof(config) = 'object'),
  pipeline_version integer not null default 1 check (pipeline_version = 1),
  status text not null default 'queued' check (status in ('queued', 'running', 'completed', 'failed')),
  attempt integer not null default 0 check (attempt between 0 and 3),
  lease uuid,
  lease_expires_at timestamptz,
  retry_at timestamptz,
  result jsonb,
  failure text check (failure in ('invalid_sample', 'lease_expired', 'access_revoked', 'idea_dismissed')),
  publication_id uuid,
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  primary key (tenant_id, project_id, id),
  unique (tenant_id, project_id, idea_id),
  foreign key (tenant_id, project_id, connection_id) references public.telegram_connections on delete restrict,
  foreign key (tenant_id, project_id, idea_id) references public.incoming_ideas on delete restrict,
  foreign key (tenant_id, project_id, publication_id) references public.publications on delete restrict,
  check ((status = 'running') = (lease is not null and lease_expires_at is not null)),
  check ((status = 'running' and attempt < 3) = (retry_at is not null)),
  check (retry_at is null or retry_at > lease_expires_at),
  check ((status = 'completed') = (publication_id is not null and result is not null)),
  check ((status = 'failed') = (failure is not null)),
  check ((status in ('completed', 'failed')) = (finished_at is not null))
);
create index content_jobs_claim on public.content_jobs (tenant_id, project_id, created_at, id)
  where status in ('queued', 'running');
alter table public.content_jobs enable row level security;
revoke all on public.content_jobs from public, anon, authenticated, service_role, cfos_telegram_worker, cfos_content_runner;
grant select (tenant_id, project_id, id, idea_id, actor_id, format, pipeline_version, status, attempt, result, failure,
  publication_id, created_at, finished_at) on public.content_jobs to authenticated;
create policy content_jobs_read on public.content_jobs for select to authenticated
  using (cfos_private.telegram_can_read(tenant_id, array['owner', 'editor']));

create table cfos_private.telegram_review_callbacks (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  project_id uuid not null,
  connection_id uuid not null,
  publication_id uuid not null,
  revision integer not null,
  action text not null check (action in ('submit', 'approve', 'reject')),
  expires_at timestamptz not null default now() + interval '15 minutes',
  consumed_at timestamptz,
  foreign key (tenant_id, project_id, connection_id) references public.telegram_connections on delete restrict,
  foreign key (tenant_id, project_id, publication_id) references public.publications on delete restrict
);
alter table cfos_private.telegram_review_callbacks enable row level security;
revoke all on cfos_private.telegram_review_callbacks
  from public, anon, authenticated, service_role, cfos_telegram_worker, cfos_content_runner;

create function public.cfos_telegram_request_actor_link(
  p_tenant uuid, p_project uuid, p_bot bigint, p_user bigint, p_chat bigint, p_actor uuid default null
) returns text language plpgsql security definer set search_path = ''
as $$
declare
  owner_id uuid := cfos_private.require_role(p_tenant, array['owner']);
  actor uuid := coalesce(p_actor, owner_id);
  code text;
begin
  perform 1 from public.memberships where tenant_id = p_tenant and user_id = actor for share;
  if not found then raise exception 'Member unavailable.' using errcode = '42501'; end if;
  code := public.cfos_telegram_request_link(p_tenant, p_project, p_bot, p_user, p_chat);
  update public.telegram_connections set actor_user_id = actor
    where tenant_id = p_tenant and project_id = p_project and pairing_hash = sha256(convert_to(code, 'UTF8'));
  return code;
end;
$$;
revoke all on function public.cfos_telegram_request_actor_link(uuid, uuid, bigint, bigint, bigint, uuid)
  from public, anon, authenticated, service_role, cfos_telegram_worker, cfos_content_runner;
grant execute on function public.cfos_telegram_request_actor_link(uuid, uuid, bigint, bigint, bigint, uuid) to authenticated;

create function cfos_private.apply_publication_as(
  actor uuid, p_tenant uuid, p_project uuid, p_action text, p_publication uuid default null,
  p_revision integer default null, p_title text default null, p_body text default null,
  p_format text default null, p_initial_status text default null, p_note text default null,
  p_date date default null
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  current_item public.publications%rowtype;
  previous_status text;
  next_status text;
  next_review integer;
  next_date date;
  note text;
begin
  perform 1 from public.memberships where tenant_id = p_tenant and user_id = actor
    and role in ('owner', case when p_action in ('approve', 'reject') then 'reviewer' else 'editor' end)
    for share;
  if not found then
    raise exception 'Operation is unavailable in this organization.' using errcode = '42501';
  end if;

  if p_action in ('create', 'edit') and (
    p_title is null or p_title !~ '[^[:space:]]' or char_length(btrim(p_title)) not between 1 and 160
    or p_format is null or p_format not in ('Threads text', 'Carousel', 'Reels storyboard')
    or (p_action = 'edit' and (p_body is null or char_length(p_body) > 20000))
  ) then
    raise exception 'Check the title, format and copy length.' using errcode = '22023';
  end if;

  if p_action = 'create' then
    if p_initial_status is null or p_initial_status not in ('idea', 'draft') then
      raise exception 'Start with an idea or draft.' using errcode = '22023';
    end if;
    perform 1 from public.projects where tenant_id = p_tenant and id = p_project;
    if not found then
      raise exception 'Project is unavailable.' using errcode = '42501';
    end if;
    insert into public.publications (tenant_id, project_id, title, format, status, created_by)
      values (p_tenant, p_project, btrim(p_title), p_format, p_initial_status, actor) returning * into current_item;
  else
    select * into current_item from public.publications
      where tenant_id = p_tenant and project_id = p_project and id = p_publication and deleted_at is null
      for update;
    if not found then
      raise exception 'Publication is unavailable.' using errcode = '42501';
    end if;
    if p_revision is distinct from current_item.revision then
      raise exception 'This publication changed. Reload and try again.' using errcode = '40001';
    end if;

    previous_status := current_item.status;
    next_review := current_item.review_revision;
    next_date := current_item.scheduled_on;
    next_status := case
      when p_action in ('edit', 'delete') and previous_status in ('idea', 'draft') then previous_status
      when p_action = 'start' and previous_status = 'idea' then 'draft'
      when p_action = 'submit' and previous_status = 'draft' and current_item.body ~ '[^[:space:]]' then 'in_review'
      when p_action = 'approve' and previous_status = 'in_review' then 'approved'
      when p_action = 'reject' and previous_status = 'in_review' then 'draft'
      when p_action = 'revise' and previous_status in ('in_review', 'approved', 'scheduled') then 'draft'
      when p_action = 'schedule' and previous_status = 'approved' and p_date between date '0001-01-01' and date '9999-12-31' then 'scheduled'
      when p_action = 'publish' and previous_status = 'scheduled' then 'published'
    end;
    if next_status is null then
      raise exception 'Action is unavailable for this status or required fields are missing.' using errcode = '22023';
    end if;

    if p_action in ('schedule', 'publish') and not exists (
      select 1 from public.approvals a join public.publication_review_versions v
        using (tenant_id, project_id, publication_id, review_revision)
        where (a.tenant_id, a.project_id, a.publication_id, a.review_revision) =
          (p_tenant, p_project, p_publication, next_review) and a.decision = 'approved'
          and (v.title, v.body, v.format) = (current_item.title, current_item.body, current_item.format)
    ) then
      raise exception 'Explicit approval for this review is required.' using errcode = '22023';
    end if;

    if p_action in ('approve', 'reject') then
      if p_action = 'reject' then
        note := btrim(p_note);
        if note is null or note !~ '[^[:space:]]' or char_length(note) > 2000 then
          raise exception 'Enter a rejection note.' using errcode = '22023';
        end if;
      end if;
      insert into public.approvals (tenant_id, project_id, publication_id, review_revision, decision, note, actor_id)
        values (p_tenant, p_project, p_publication, next_review,
          case when p_action = 'approve' then 'approved' else 'rejected' end, note, actor);
    end if;

    if p_action = 'submit' then next_review := current_item.revision + 1; end if;
    if p_action in ('revise', 'reject') then next_review := null; next_date := null; end if;
    if p_action = 'schedule' then next_date := p_date; end if;

    update public.publications set
      title = case when p_action = 'edit' then btrim(p_title) else title end,
      body = case when p_action = 'edit' then p_body else body end,
      format = case when p_action = 'edit' then p_format else format end,
      status = next_status, revision = revision + 1, review_revision = next_review,
      scheduled_on = next_date, updated_at = now(),
      deleted_at = case when p_action = 'delete' then now() else deleted_at end
      where tenant_id = p_tenant and project_id = p_project and id = p_publication
      returning * into current_item;
  end if;

  insert into public.audit_events (
    tenant_id, project_id, publication_id, publication_revision, actor_id, action, from_status, to_status, note
  ) values (
    p_tenant, p_project, current_item.id, current_item.revision, actor, p_action, previous_status,
    case when p_action = 'delete' then null else current_item.status end, note
  );
  return current_item.id;
end;
$$;
revoke all on function cfos_private.apply_publication_as(uuid, uuid, uuid, text, uuid, integer, text, text, text, text, text, date)
  from public, anon, authenticated, service_role, cfos_telegram_worker;

create or replace function public.cfos_apply_publication(
  p_tenant uuid, p_project uuid, p_action text, p_publication uuid default null,
  p_revision integer default null, p_title text default null, p_body text default null,
  p_format text default null, p_initial_status text default null, p_note text default null,
  p_date date default null
) returns uuid
language sql security definer set search_path = ''
as $$
  select cfos_private.apply_publication_as(auth.uid(), p_tenant, p_project, p_action, p_publication,
    p_revision, p_title, p_body, p_format, p_initial_status, p_note, p_date);
$$;

create function cfos_private.telegram_command(
  link public.telegram_connections, p_update bigint, p_message bigint, p_message_at timestamptz, p_text text
) returns jsonb language plpgsql set search_path = ''
as $$
declare
  member_role text;
  command text := split_part(p_text, ' ', 1);
  argument text := btrim(substr(p_text, length(command) + 1));
  requested_format text := 'threads';
  idea uuid;
  job public.content_jobs%rowtype;
  draft public.publications%rowtype;
  callback cfos_private.telegram_review_callbacks%rowtype;
  linebreak text := chr(10);
  message text;
  buttons jsonb := '[]'::jsonb;
  action text;
  token uuid;
  target uuid;
  day date;
  project_timezone text;
  item_args text[];
  requested_revision integer;
  page integer := 1;
  pages integer;
  page_size constant integer := 1400;
  preview_body text;
  replacement text;
  draft_command text;
begin
  select role into member_role from public.memberships
    where tenant_id = link.tenant_id and user_id = link.actor_user_id;
  if not found then return null; end if;

  if command = '/new' then
    if member_role not in ('owner', 'editor') then
      return jsonb_build_object('text', 'Only an Owner or Editor can create a draft.');
    end if;
    if argument ~ '^(threads|carousel|reels)([[:space:]]|$)' then
      requested_format := (regexp_match(argument, '^[^[:space:]]+'))[1];
      argument := regexp_replace(substr(argument, length(requested_format) + 1), '^[[:space:]]+', '');
    end if;
    if argument !~ '[^[:space:]]' or char_length(argument) > 2000 then
      return jsonb_build_object('text', 'Use /new [threads|carousel|reels] followed by your idea (up to 2,000 characters).');
    end if;
    insert into public.incoming_ideas (tenant_id, project_id, bot_id, update_id, message_id, message_at, body)
      values (link.tenant_id, link.project_id, link.bot_id, p_update, p_message, p_message_at, argument) returning id into idea;
    insert into public.content_jobs (tenant_id, project_id, idea_id, actor_id, connection_id, format, config)
      select p.tenant_id, p.id, idea, link.actor_user_id, link.id, requested_format,
        jsonb_build_object('name', p.name, 'audience', b.audience, 'voice', b.voice)
      from public.projects p join public.brand_configurations b
        on (p.tenant_id, p.id) = (b.tenant_id, b.project_id)
      where (p.tenant_id, p.id) = (link.tenant_id, link.project_id)
      returning * into job;
    if not found then
      delete from public.incoming_ideas where (tenant_id, project_id, id) = (link.tenant_id, link.project_id, idea);
      return jsonb_build_object('text', 'This project needs a brand configuration before it can generate a sample.');
    end if;
    insert into public.telegram_audit_events (tenant_id, project_id, connection_id, idea_id, actor_id, action)
      values (link.tenant_id, link.project_id, link.id, idea, link.actor_user_id, 'received');
    return jsonb_build_object('text', 'Idea saved. Sample draft queued.' || linebreak || '/status ' || job.id::text);
  end if;

  if argument ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    target := argument::uuid;
  end if;
  if command = '/status' then
    select * into job from public.content_jobs
      where (tenant_id, project_id, id) = (link.tenant_id, link.project_id, target);
    if not found then return jsonb_build_object('text', 'Job unavailable. Use the ID from your /new reply.'); end if;
    message := 'Job ' || case
      when job.retry_at is not null and job.lease_expires_at <= statement_timestamp() then 'awaiting retry'
      else job.status end || '. Attempts: ' || job.attempt::text || '.'
      || case job.failure
        when 'invalid_sample' then ' Sample validation failed.'
        when 'lease_expired' then ' The runner did not finish in time.'
        when 'access_revoked' then ' Draft creation access was revoked.'
        when 'idea_dismissed' then ' The idea was dismissed in the web editor.'
        else '' end;
    if job.publication_id is not null then message := message || linebreak || '/drafts ' || job.publication_id::text; end if;
    return jsonb_build_object('text', message);
  end if;

  if command in ('/plan', '/schedule') then
    select p.editorial_timezone into project_timezone from public.projects p
      where (p.tenant_id, p.id) = (link.tenant_id, link.project_id);
    if not exists (select 1 from pg_catalog.pg_timezone_names where name = project_timezone) then
      return jsonb_build_object('text', 'Ask the operator to configure a valid project timezone.');
    end if;
  end if;

  if command = '/plan' then
    day := (statement_timestamp() at time zone project_timezone)::date;
    if argument <> '' then
      if argument !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
        return jsonb_build_object('text', 'Use /plan or /plan YYYY-MM-DD.');
      end if;
      begin
        day := argument::date;
      exception when datetime_field_overflow or invalid_datetime_format then
        return jsonb_build_object('text', 'Use a valid date in YYYY-MM-DD format.');
      end;
    end if;
    select string_agg(item, linebreak order by scheduled_on, id) into message from (
      select scheduled_on, id, scheduled_on::text || ' · ' || status || ' · ' || title as item
        from public.publications where (tenant_id, project_id) = (link.tenant_id, link.project_id)
        and deleted_at is null and status in ('scheduled', 'published') and scheduled_on >= day
        order by scheduled_on, id limit 10
    ) planned;
    return jsonb_build_object('text', 'Schedule from ' || day::text || ' (' || project_timezone || ', up to 10)' || linebreak ||
      coalesce(message, 'No scheduled items.'));
  end if;

  if command = 'callback' then
    select * into callback from cfos_private.telegram_review_callbacks
      where id = target and (tenant_id, project_id, connection_id) = (link.tenant_id, link.project_id, link.id)
      for update;
    if not found or callback.consumed_at is not null or callback.expires_at <= clock_timestamp() then
      return jsonb_build_object('text', 'This button is unavailable. Open the current draft with /drafts.');
    end if;
    if (callback.action = 'submit' and member_role not in ('owner', 'editor'))
      or (callback.action in ('approve', 'reject') and member_role not in ('owner', 'reviewer')) then
      return jsonb_build_object('text', 'Your current role cannot perform this action.');
    end if;
    select * into draft from public.publications
      where (tenant_id, project_id, id) = (link.tenant_id, link.project_id, callback.publication_id)
        and deleted_at is null for update;
    if not found or draft.revision <> callback.revision then
      return jsonb_build_object('text', 'The draft changed. Open the current version with /drafts.');
    end if;
    perform cfos_private.apply_publication_as(link.actor_user_id, link.tenant_id, link.project_id, callback.action,
      draft.id, draft.revision, p_note => case when callback.action = 'reject' then 'Returned through Telegram review.' end);
    update cfos_private.telegram_review_callbacks set consumed_at = clock_timestamp() where id = callback.id;
    return jsonb_build_object('text', case callback.action
      when 'submit' then 'Submitted for human review.'
      when 'approve' then 'Exact review version approved.'
      else 'Returned to draft.' end);
  end if;

  if command not in ('/drafts', '/edit', '/revise', '/schedule') then return null; end if;
  if command = '/drafts' and argument = '' then
    select string_agg(item, linebreak || linebreak order by updated_at desc, id) into message from (
      select updated_at, id, status || ' · ' || title || linebreak || '/drafts ' || id::text as item
        from public.publications where (tenant_id, project_id) = (link.tenant_id, link.project_id)
          and deleted_at is null and status in ('draft', 'in_review', 'approved')
        order by updated_at desc, id limit 8
    ) recent;
    return jsonb_build_object('text', coalesce(message, 'No drafts in this project.'));
  end if;

  item_args := regexp_match(argument,
    '^([0-9a-fA-F-]{36})(?: ([0-9]{1,9}))?(?: ([0-9]{1,2}))?$');
  if command = '/edit' then
    item_args := regexp_match(argument, '^([0-9a-fA-F-]{36}) ([0-9]{1,9}) ([0-9]{1,2})[[:space:]]+(.+)$');
  elsif command = '/schedule' then
    item_args := regexp_match(argument, '^([0-9a-fA-F-]{36}) ([0-9]{1,9}) ([0-9]{4}-[0-9]{2}-[0-9]{2})$');
  end if;
  if item_args is null or item_args[1] !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return jsonb_build_object('text', 'Open /drafts for available drafts and commands.');
  end if;
  if command = '/revise' and item_args[3] is not null then
    return jsonb_build_object('text', 'Use /revise with the draft ID and revision.');
  end if;
  target := item_args[1]::uuid;
  requested_revision := item_args[2]::integer;
  if command in ('/drafts', '/edit') then page := coalesce(item_args[3]::integer, 1); end if;
  if command <> '/drafts' and member_role not in ('owner', 'editor') then
    return jsonb_build_object('text', 'Only an Owner or Editor can change this draft.');
  end if;
  select * into draft from public.publications
    where (tenant_id, project_id, id) = (link.tenant_id, link.project_id, target) and deleted_at is null
    for update;
  if not found then return jsonb_build_object('text', 'Draft unavailable. Open /drafts to find a draft in this project.'); end if;
  draft_command := '/drafts ' || draft.id::text;
  if (command <> '/drafts' or requested_revision is not null) and draft.revision is distinct from requested_revision then
    return jsonb_build_object('text', 'The draft changed. Open ' || draft_command || ' for its current version.');
  end if;

  preview_body := draft.body;
  if draft.status = 'in_review' then
    select v.body into preview_body from public.publication_review_versions v
      where (v.tenant_id, v.project_id, v.publication_id, v.review_revision) =
        (link.tenant_id, link.project_id, draft.id, draft.review_revision)
        and (v.title, v.body, v.format) = (draft.title, draft.body, draft.format);
    if not found then return jsonb_build_object('text', 'The review snapshot is unavailable.'); end if;
  end if;
  pages := greatest(1, (char_length(preview_body) + page_size - 1) / page_size);
  if page not between 1 and pages then return jsonb_build_object('text', 'Page unavailable. Open ' || draft_command); end if;
  if command = '/edit' and draft.status = 'draft' then
    replacement := left(draft.body, (page - 1) * page_size) || item_args[4] ||
      substr(draft.body, page * page_size + 1);
    if char_length(item_args[4]) > page_size or char_length(replacement) > 20000 then
      return jsonb_build_object('text', 'Use at most 1,400 characters per replacement and 20,000 per draft.');
    end if;
    perform cfos_private.apply_publication_as(link.actor_user_id, link.tenant_id, link.project_id,
      'edit', draft.id, draft.revision, draft.title, replacement, draft.format);
    return jsonb_build_object('text', 'Draft updated. Open ' || draft_command);
  elsif command = '/revise' and draft.status in ('in_review', 'approved', 'scheduled') then
    perform cfos_private.apply_publication_as(link.actor_user_id, link.tenant_id, link.project_id,
      'revise', draft.id, draft.revision);
    return jsonb_build_object('text', 'Returned to draft. A new approval is required. Open ' || draft_command);
  elsif command = '/schedule' and draft.status = 'approved' then
    begin
      day := item_args[3]::date;
    exception when datetime_field_overflow or invalid_datetime_format then
      return jsonb_build_object('text', 'Use a valid date in YYYY-MM-DD format.');
    end;
    if day < (statement_timestamp() at time zone project_timezone)::date then
      return jsonb_build_object('text', 'Choose today or a future date in ' || project_timezone || '.');
    end if;
    begin
      perform cfos_private.apply_publication_as(link.actor_user_id, link.tenant_id, link.project_id,
        'schedule', draft.id, draft.revision, p_date => day);
    exception when invalid_parameter_value then
      return jsonb_build_object('text', 'Explicit approval of the current review is required.');
    end;
    return jsonb_build_object('text', 'Scheduled for ' || day::text || ' (' || project_timezone || ').');
  elsif command <> '/drafts' then
    return jsonb_build_object('text', 'Action unavailable for the current status. Open ' || draft_command);
  end if;

  message := draft.title || linebreak || draft.format || ' · ' || draft.status || ' · revision ' ||
    draft.revision::text || ' · page ' || page::text || '/' || pages::text ||
    linebreak || linebreak || substr(preview_body, (page - 1) * page_size + 1, page_size);
  if draft.status = 'draft' and member_role in ('owner', 'editor') then
    message := message || linebreak || '/edit ' || draft.id::text || ' ' || draft.revision::text || ' ' ||
      page::text || ' <replacement>';
  end if;
  if page > 1 then
    message := message || linebreak || draft_command || ' ' || draft.revision::text || ' ' || (page - 1)::text;
  end if;
  if page < pages then
    return jsonb_build_object('text', message || linebreak ||
      draft_command || ' ' || draft.revision::text || ' ' || (page + 1)::text);
  end if;
  if member_role in ('owner', 'editor') then
    if draft.status in ('approved', 'in_review', 'scheduled') then
      message := message || linebreak || '/revise ' || draft.id::text || ' ' || draft.revision::text;
    end if;
    if draft.status = 'approved' then
      message := message || linebreak || '/schedule ' || draft.id::text || ' ' || draft.revision::text || ' YYYY-MM-DD';
    end if;
  end if;
  foreach action in array case
    when draft.status = 'draft' and member_role in ('owner', 'editor') and draft.body ~ '[^[:space:]]' then array['submit']
    when draft.status = 'in_review' and member_role in ('owner', 'reviewer') then array['approve', 'reject']
    else array[]::text[] end
  loop
    insert into cfos_private.telegram_review_callbacks (tenant_id, project_id, connection_id, publication_id, revision, action)
      values (link.tenant_id, link.project_id, link.id, draft.id, draft.revision, action) returning id into token;
    buttons := buttons || jsonb_build_array(jsonb_build_object(
      'text', case action when 'submit' then 'Request review' when 'approve' then 'Approve this version' else 'Return to draft' end,
      'data', 'review:' || token::text
    ));
  end loop;
  return jsonb_build_object('text', message, 'buttons', buttons);
end;
$$;
revoke all on function cfos_private.telegram_command(public.telegram_connections, bigint, bigint, timestamptz, text)
  from public, anon, authenticated, service_role, cfos_telegram_worker, cfos_content_runner;

-- Lock memberships before the connection, matching legacy revocation.
create function cfos_private.revoke_telegram_actor() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and (new.tenant_id, new.user_id) = (old.tenant_id, old.user_id) then return null; end if;
  with revoked as (
    update public.telegram_connections set revoked_at = now(), pairing_hash = null
      where tenant_id = old.tenant_id and actor_user_id = old.user_id and revoked_at is null
      returning tenant_id, project_id, id
  )
  insert into public.telegram_audit_events (tenant_id, project_id, connection_id, action)
    select tenant_id, project_id, id, 'revoked' from revoked;
  return null;
end;
$$;
revoke all on function cfos_private.revoke_telegram_actor() from public, anon, authenticated, service_role;
create trigger telegram_actor_removed after update or delete on public.memberships
  for each row execute function cfos_private.revoke_telegram_actor();
create index telegram_actor_active on public.telegram_connections (tenant_id, actor_user_id)
  where revoked_at is null and actor_user_id is not null;

create or replace function public.cfos_telegram_receive(
  p_bot bigint, p_update bigint, p_user bigint, p_chat bigint, p_message bigint, p_message_at timestamptz,
  p_kind text, p_text text
) returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  link public.telegram_connections%rowtype;
  delivery public.telegram_deliveries%rowtype;
  claimed uuid;
  idea uuid;
  reply jsonb;
  received_at timestamptz := clock_timestamp();
begin
  if p_bot is null or p_bot not between 1 and 9007199254740991
    or p_update is null or p_update not between 0 and 9007199254740991
    or p_user is null or p_user not between 1 and 9007199254740991
    or p_chat is null or p_chat not between 1 and 9007199254740991
    or p_message is null or p_message not between 1 and 9007199254740991
    or p_message_at is null or p_message_at not between received_at - interval '24 hours' and received_at + interval '5 minutes'
    or p_kind is null or p_kind not in ('pair', 'text', 'media', 'too_long', 'command')
    or (p_kind = 'text' and (p_text is null or char_length(p_text) > 4000 or p_text !~ '[^[:space:]]'))
    or (p_kind = 'command' and (p_text is null or char_length(p_text) > 2100
      or not exists (select 1 from cfos_private.telegram_command_logins
        where login = session_user and bot_id = p_bot)))
    or (p_kind = 'pair' and (p_text is null or char_length(p_text) <> 32 or p_text !~ '^[a-f0-9]{32}$'))
    or (p_kind in ('media', 'too_long') and p_text is not null) then
    return null;
  end if;

  select * into link from public.telegram_connections
    where bot_id = p_bot and telegram_user_id = p_user and telegram_chat_id = p_chat and revoked_at is null
      and (activated_at is not null or (
        p_kind = 'pair' and pairing_expires_at > received_at and pairing_hash = sha256(convert_to(p_text, 'UTF8'))
      ))
    order by (activated_at is not null) desc, created_at desc
    limit 1;
  if not found then return null; end if;
  -- Match the membership-first lock order used by revocation and owner actions.
  perform 1 from public.memberships where tenant_id = link.tenant_id and user_id = link.linked_by and role = 'owner' for share;
  if not found then return null; end if;
  if p_kind = 'command' then
    perform 1 from public.memberships where tenant_id = link.tenant_id and user_id = link.actor_user_id for share;
    if not found then return null; end if;
  end if;
  select * into link from public.telegram_connections
    where tenant_id = link.tenant_id and project_id = link.project_id and id = link.id and revoked_at is null
    for update;
  if not found then return null; end if;

  if p_kind = 'command' and (link.actor_user_id is null or link.activated_at is null) then return null; end if;

  select * into delivery from public.telegram_deliveries where bot_id = p_bot and update_id = p_update;
  if found then
    if (delivery.tenant_id, delivery.project_id, delivery.connection_id) <> (link.tenant_id, link.project_id, link.id) then
      return null;
    end if;
    if (delivery.kind = 'command') <> (p_kind = 'command') then return null; end if;
    if delivery.status = 'sending' and delivery.retry_at <= received_at then
      update public.telegram_deliveries set status = 'uncertain', lease = null, command_reply = null
        where bot_id = p_bot and update_id = p_update and status = 'sending';
      return null;
    end if;
    if delivery.status = 'sending' or (delivery.status = 'retry' and delivery.retry_at > received_at) then
      return jsonb_build_object('wait', true);
    end if;
    if delivery.status <> 'retry' then return null; end if;
  else
    if (select count(*) from public.telegram_deliveries
        where tenant_id = link.tenant_id and project_id = link.project_id and connection_id = link.id
          and created_at > received_at - interval '1 minute') >= 10 then
      return null;
    end if;
    if (p_kind = 'pair') <> (link.activated_at is null) then return null; end if;

    insert into public.telegram_deliveries (bot_id, update_id, tenant_id, project_id, connection_id, kind)
      values (p_bot, p_update, link.tenant_id, link.project_id, link.id, p_kind)
      on conflict (bot_id, update_id) do nothing;
    if not found then return null; end if;

    if p_kind = 'pair' then
      update public.telegram_connections set activated_at = received_at, pairing_hash = null
        where tenant_id = link.tenant_id and project_id = link.project_id and id = link.id;
    elsif p_kind = 'command' then
      reply := cfos_private.telegram_command(link, p_update, p_message, p_message_at, p_text);
      if reply is null then
        delete from public.telegram_deliveries where bot_id = p_bot and update_id = p_update;
        return null;
      end if;
      update public.telegram_deliveries set command_reply = reply where bot_id = p_bot and update_id = p_update;
    elsif p_kind = 'text' then
      insert into public.incoming_ideas (tenant_id, project_id, bot_id, update_id, message_id, message_at, body)
        values (link.tenant_id, link.project_id, p_bot, p_update, p_message, p_message_at, p_text)
        returning id into idea;
    end if;
    if p_kind <> 'command' then
      insert into public.telegram_audit_events (tenant_id, project_id, connection_id, idea_id, action)
        values (link.tenant_id, link.project_id, link.id, idea,
          case p_kind when 'pair' then 'linked' when 'text' then 'received' else 'discarded' end);
    end if;
  end if;

  update public.telegram_deliveries set
    status = 'sending', attempts = attempts + 1, lease = gen_random_uuid(), retry_at = received_at + interval '60 seconds'
    where bot_id = p_bot and update_id = p_update returning lease, kind, command_reply into claimed, delivery.kind, reply;
  if p_kind = 'command' then return jsonb_build_object('lease', claimed, 'kind', 'command', 'reply', reply); end if;
  return jsonb_build_object('lease', claimed, 'kind', delivery.kind);
exception when unique_violation then
  -- Concurrent pairing for an identity already bound elsewhere must disclose no scope.
  return null;
end;
$$;

-- Pending replies are only needed while Telegram can retry delivery.
create function cfos_private.clear_telegram_reply() returns trigger
language plpgsql set search_path = ''
as $$
begin
  new.command_reply := null;
  return new;
end;
$$;
revoke all on function cfos_private.clear_telegram_reply() from public, anon, authenticated, service_role;
create trigger clear_telegram_reply before update on public.telegram_deliveries
  for each row when (new.status in ('sent', 'failed', 'uncertain') and new.command_reply is not null)
  execute function cfos_private.clear_telegram_reply();

create function public.cfos_content_claim() returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  job public.content_jobs%rowtype;
  claimed_at timestamptz := clock_timestamp();
  idea text;
begin
  -- Mark one exhausted job per call without blocking another running worker.
  with exhausted as (
    select j.tenant_id, j.project_id, j.id from public.content_jobs j
      join cfos_private.content_runner_projects a using (tenant_id, project_id)
      where a.login = session_user and j.status = 'running' and j.attempt = 3 and j.lease_expires_at <= claimed_at
      order by j.created_at, j.id limit 1 for update of j skip locked
  )
  update public.content_jobs j set status = 'failed', failure = 'lease_expired', lease = null,
    lease_expires_at = null, retry_at = null, finished_at = claimed_at from exhausted e
    where (j.tenant_id, j.project_id, j.id) = (e.tenant_id, e.project_id, e.id);

  select j.* into job from public.content_jobs j
    join cfos_private.content_runner_projects a using (tenant_id, project_id)
    where a.login = session_user and (j.status = 'queued'
      or (j.status = 'running' and j.retry_at <= claimed_at))
    order by j.created_at, j.id limit 1 for update of j skip locked;
  if not found then return null; end if;
  update public.content_jobs set status = 'running', attempt = attempt + 1, lease = gen_random_uuid(),
    lease_expires_at = claimed_at + interval '2 minutes',
    retry_at = case attempt
      when 0 then claimed_at + interval '2 minutes 15 seconds'
      when 1 then claimed_at + interval '2 minutes 30 seconds'
    end
    where (tenant_id, project_id, id) = (job.tenant_id, job.project_id, job.id) returning * into job;
  select body into idea from public.incoming_ideas
    where (tenant_id, project_id, id) = (job.tenant_id, job.project_id, job.idea_id);
  return jsonb_build_object('tenant', job.tenant_id, 'project', job.project_id, 'id', job.id, 'lease', job.lease,
    'format', job.format, 'config', job.config, 'idea', idea, 'version', job.pipeline_version);
end;
$$;

create function public.cfos_content_finish(p_tenant uuid, p_project uuid, p_job uuid, p_lease uuid, p_result jsonb)
returns text language plpgsql security definer set search_path = ''
as $$
declare
  job public.content_jobs%rowtype;
  idea public.incoming_ideas%rowtype;
  publication uuid;
  failure_code text;
  member_allowed boolean;
  draft_format text;
  draft_title text := p_result->>'title';
  draft_body text := p_result->>'body';
begin
  if not exists (select 1 from cfos_private.content_runner_projects
    where login = session_user and (tenant_id, project_id) = (p_tenant, p_project) for share) then return null; end if;
  select * into job from public.content_jobs
    where (tenant_id, project_id, id) = (p_tenant, p_project, p_job) and status = 'running' and lease = p_lease
      and lease_expires_at > clock_timestamp() for update;
  if not found then return null; end if;
  perform 1 from public.memberships where tenant_id = job.tenant_id and user_id = job.actor_id
    and role in ('owner', 'editor') for share;
  member_allowed := found;
  perform 1 from public.telegram_connections where (tenant_id, project_id, id) = (job.tenant_id, job.project_id, job.connection_id)
    and revoked_at is null and activated_at is not null for share;
  if not found or not member_allowed then failure_code := 'access_revoked'; end if;

  select * into idea from public.incoming_ideas
    where (tenant_id, project_id, id) = (job.tenant_id, job.project_id, job.idea_id) for update;
  if failure_code is null then
    if idea.status = 'dismissed' then failure_code := 'idea_dismissed';
    elsif p_result is null or octet_length(p_result::text) > 32000
      or p_result->>'mode' is distinct from 'sample-only' or p_result->>'version' is distinct from job.pipeline_version::text
      or p_result->>'format' is distinct from job.format
      or jsonb_typeof(p_result->'strategy') is distinct from 'object'
      or jsonb_typeof(p_result->'research') is distinct from 'object'
      or jsonb_typeof(p_result->'qa') is distinct from 'object'
      or coalesce(draft_title, '') !~ '[^[:space:]]' or char_length(draft_title) > 160
      or coalesce(draft_body, '') !~ '[^[:space:]]' or char_length(draft_body) > 20000 then
      failure_code := 'invalid_sample';
    elsif idea.status = 'converted' then
      -- A web conversion may win the race. Preserve the existing publication and copy.
      publication := idea.publication_id;
      p_result := jsonb_build_object('mode', 'existing-draft');
    else
      draft_format := case job.format when 'threads' then 'Threads text' when 'carousel' then 'Carousel' else 'Reels storyboard' end;
      publication := cfos_private.apply_publication_as(job.actor_id, job.tenant_id, job.project_id, 'create',
        p_title => draft_title, p_format => draft_format, p_initial_status => 'draft');
      perform cfos_private.apply_publication_as(job.actor_id, job.tenant_id, job.project_id, 'edit', publication,
        1, draft_title, draft_body, draft_format);
      update public.incoming_ideas set status = 'converted', publication_id = publication, triaged_at = now()
        where (tenant_id, project_id, id) = (job.tenant_id, job.project_id, job.idea_id);
      insert into public.telegram_audit_events (tenant_id, project_id, connection_id, idea_id, actor_id, action)
        values (job.tenant_id, job.project_id, job.connection_id, job.idea_id, job.actor_id, 'converted');
    end if;
  end if;

  update public.content_jobs set status = case when failure_code is null then 'completed' else 'failed' end,
    failure = failure_code, result = case when failure_code is null then p_result end,
    publication_id = publication, lease = null, lease_expires_at = null, retry_at = null, finished_at = clock_timestamp()
    where (tenant_id, project_id, id) = (job.tenant_id, job.project_id, job.id) returning status into job.status;
  return job.status;
end;
$$;

revoke all on function public.cfos_content_claim(), public.cfos_content_finish(uuid, uuid, uuid, uuid, jsonb)
  from public, anon, authenticated, service_role, cfos_telegram_worker, cfos_content_runner;
grant execute on function public.cfos_content_claim(), public.cfos_content_finish(uuid, uuid, uuid, uuid, jsonb)
  to cfos_content_runner;

commit;
