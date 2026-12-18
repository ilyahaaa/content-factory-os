begin;

do $$
begin
  if exists (select from pg_catalog.pg_attribute where attrelid = 'public.telegram_connections'::regclass
      and attname = 'selected_at' and not attisdropped)
    and exists (select 1 from public.telegram_connections where activated_at is not null and revoked_at is null
      group by bot_id, telegram_user_id, telegram_chat_id having count(*) > 1) then
    raise exception 'Resolve multi-project pairings before downgrading Telegram routing.';
  end if;
end;
$$;
drop index if exists public.telegram_selected_identity;
drop index if exists public.telegram_active_project_identity;
create unique index if not exists telegram_active_identity on public.telegram_connections
  (bot_id, telegram_user_id, telegram_chat_id) where activated_at is not null and revoked_at is null;
alter table public.telegram_connections drop column if exists selected_at, drop column if exists selected_update;

drop function if exists public.cfos_import_extended_metrics(uuid, uuid, uuid, date, integer, integer, integer, integer, integer, integer, integer, integer);
drop function if exists public.cfos_import_publication_metrics(uuid, uuid, uuid, date, integer, integer, integer, integer);
drop table if exists public.publication_metrics;

drop function if exists public.cfos_export_project_template(uuid, uuid);
drop function if exists public.cfos_import_project_template(uuid, jsonb);
drop table if exists cfos_private.project_template_imports;

drop function if exists public.cfos_set_editorial_intent(uuid, uuid, uuid, integer, date);
alter table public.publications drop column if exists planned_on;

drop function if exists public.cfos_update_project_profile(uuid, uuid, integer, text, text, text, text, text, text, jsonb);
alter table public.brand_configurations drop column if exists editorial_profile;

drop trigger if exists snapshot_job_strategy on public.content_jobs;
drop function if exists cfos_private.snapshot_job_strategy();
drop function if exists public.cfos_update_project_strategy(uuid, uuid, integer, text, text, text, text, text, text);
alter table public.brand_configurations drop column if exists strategy_revision, drop column if exists hook,
  drop column if exists cta, drop column if exists evidence_notes, drop column if exists reviewed_source_url,
  drop column if exists reviewed_source_at, drop column if exists reviewed_source_by;

drop function if exists public.cfos_mock_publish(uuid, uuid, uuid, integer);
drop table if exists cfos_private.mock_publications;

drop function if exists public.cfos_approved_export(uuid, uuid, uuid, integer);

drop function if exists public.cfos_content_edge_reserve();
drop table if exists cfos_private.content_edge_quota;

drop function if exists public.cfos_content_heartbeat(uuid, uuid, uuid, uuid);
drop trigger if exists reset_content_heartbeat on public.content_jobs;
drop function if exists cfos_private.reset_content_heartbeat();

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
  received_at timestamptz := clock_timestamp();
begin
  if p_bot is null or p_bot not between 1 and 9007199254740991
    or p_update is null or p_update not between 0 and 9007199254740991
    or p_user is null or p_user not between 1 and 9007199254740991
    or p_chat is null or p_chat not between 1 and 9007199254740991
    or p_message is null or p_message not between 1 and 9007199254740991
    or p_message_at is null or p_message_at not between received_at - interval '24 hours' and received_at + interval '5 minutes'
    or p_kind is null or p_kind not in ('pair', 'text', 'media', 'too_long')
    or (p_kind = 'text' and (p_text is null or char_length(p_text) > 4000 or p_text !~ '[^[:space:]]'))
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
  select * into link from public.telegram_connections
    where tenant_id = link.tenant_id and project_id = link.project_id and id = link.id and revoked_at is null
    for update;
  if not found then return null; end if;

  select * into delivery from public.telegram_deliveries where bot_id = p_bot and update_id = p_update;
  if found then
    if (delivery.tenant_id, delivery.project_id, delivery.connection_id) <> (link.tenant_id, link.project_id, link.id) then
      return null;
    end if;
    if delivery.status = 'sending' and delivery.retry_at <= received_at then
      update public.telegram_deliveries set status = 'uncertain', lease = null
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
    elsif p_kind = 'text' then
      insert into public.incoming_ideas (tenant_id, project_id, bot_id, update_id, message_id, message_at, body)
        values (link.tenant_id, link.project_id, p_bot, p_update, p_message, p_message_at, p_text)
        returning id into idea;
    end if;
    insert into public.telegram_audit_events (tenant_id, project_id, connection_id, idea_id, action)
      values (link.tenant_id, link.project_id, link.id, idea,
        case p_kind when 'pair' then 'linked' when 'text' then 'received' else 'discarded' end);
  end if;

  update public.telegram_deliveries set
    status = 'sending', attempts = attempts + 1, lease = gen_random_uuid(), retry_at = received_at + interval '60 seconds'
    where bot_id = p_bot and update_id = p_update returning lease, kind into claimed, delivery.kind;
  return jsonb_build_object('lease', claimed, 'kind', delivery.kind);
exception when unique_violation then
  -- Concurrent pairing for an identity already bound elsewhere must disclose no scope.
  return null;
end;
$$;

create or replace function public.cfos_apply_publication(
  p_tenant uuid, p_project uuid, p_action text, p_publication uuid default null,
  p_revision integer default null, p_title text default null, p_body text default null,
  p_format text default null, p_initial_status text default null, p_note text default null,
  p_date date default null
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid;
  current_item public.publications%rowtype;
  previous_status text;
  next_status text;
  next_review integer;
  next_date date;
  note text;
begin
  actor := cfos_private.require_role(p_tenant, case when p_action in ('approve', 'reject')
    then array['owner', 'reviewer'] else array['owner', 'editor'] end);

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
      select 1 from public.approvals where tenant_id = p_tenant and project_id = p_project
        and publication_id = p_publication and review_revision = next_review and decision = 'approved'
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
drop function public.cfos_content_finish(uuid, uuid, uuid, uuid, jsonb);
drop function public.cfos_content_claim();
drop trigger clear_telegram_reply on public.telegram_deliveries;
drop function cfos_private.clear_telegram_reply();
drop function cfos_private.telegram_command(public.telegram_connections, bigint, bigint, timestamptz, text);
drop function if exists cfos_private.telegram_project_command(public.telegram_connections, bigint, bigint, timestamptz, text);
drop function if exists cfos_private.telegram_calendar_command(public.telegram_connections, bigint, bigint, timestamptz, text);
drop function if exists cfos_private.telegram_editorial_command(public.telegram_connections, bigint, bigint, timestamptz, text);
drop function public.cfos_telegram_request_actor_link(uuid, uuid, bigint, bigint, bigint, uuid);
drop function cfos_private.apply_publication_as(uuid, uuid, uuid, text, uuid, integer, text, text, text, text, text, date);
drop trigger telegram_actor_removed on public.memberships;
drop function cfos_private.revoke_telegram_actor();
drop trigger require_review_version on public.approvals;
drop function cfos_private.require_review_version();
drop trigger capture_review_version on public.publications;
drop function cfos_private.capture_review_version();
drop table public.publication_review_versions, public.content_jobs,
  cfos_private.telegram_review_callbacks, cfos_private.telegram_command_logins, cfos_private.content_runner_projects;
drop index public.telegram_actor_active;

-- Preserve Inbox rows linked to command receipts across the downgrade.
update public.telegram_deliveries set kind = 'text', status = 'uncertain', lease = null where kind = 'command';
alter table public.telegram_deliveries drop column command_reply;
alter table public.telegram_deliveries drop constraint telegram_deliveries_kind_check;
alter table public.telegram_deliveries add constraint telegram_deliveries_kind_check
  check (kind in ('pair', 'text', 'media', 'too_long'));
alter table public.telegram_connections drop column actor_user_id;

alter table public.projects drop column editorial_timezone;

commit;
