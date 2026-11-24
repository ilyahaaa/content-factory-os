begin;

alter table public.telegram_connections
  add column selected_at timestamptz,
  add column selected_update bigint,
  add check ((selected_at is null) = (selected_update is null));
-- Backfill the existing single active link, preserving its default routing.
update public.telegram_connections set selected_at = date_trunc('second', activated_at), selected_update = 0
  where activated_at is not null and revoked_at is null;

drop index public.telegram_active_identity;
create unique index telegram_active_project_identity on public.telegram_connections
  (bot_id, telegram_user_id, telegram_chat_id, tenant_id, project_id)
  where activated_at is not null and revoked_at is null;
create unique index telegram_selected_identity on public.telegram_connections
  (bot_id, telegram_user_id, telegram_chat_id) where selected_at is not null and revoked_at is null;

alter function cfos_private.telegram_command(public.telegram_connections, bigint, bigint, timestamptz, text)
  rename to telegram_calendar_command;

create function cfos_private.telegram_command(
  link public.telegram_connections, p_update bigint, p_message bigint, p_message_at timestamptz, p_text text
) returns jsonb language plpgsql set search_path = ''
as $$
declare
  requested uuid;
  candidate public.telegram_connections%rowtype;
  choices text;
  project_name text;
begin
  if p_text = '/projects' then
    select string_agg(entry, chr(10) order by name, id) into choices from (
      select p.name, p.id, p.name || case when c.selected_at is not null then ' (selected)' else '' end ||
        chr(10) || '/project ' || p.id::text as entry
      from public.telegram_connections c
      join public.projects p on (p.tenant_id, p.id) = (c.tenant_id, c.project_id)
      join public.memberships m on (m.tenant_id, m.user_id, m.role) = (c.tenant_id, c.linked_by, 'owner')
      where (c.bot_id, c.telegram_user_id, c.telegram_chat_id, c.tenant_id, c.actor_user_id) =
        (link.bot_id, link.telegram_user_id, link.telegram_chat_id, link.tenant_id, link.actor_user_id)
        and c.activated_at is not null and c.revoked_at is null
      order by p.name, p.id limit 8
    ) enabled;
    return jsonb_build_object('text', 'Linked projects' || chr(10) || coalesce(choices, 'No linked projects.'));
  end if;
  if p_text = '/project' or left(p_text, 9) = '/project ' then
    if p_text !~* '^/project [a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' then
      return jsonb_build_object('text', 'Use /projects to choose an available project.');
    end if;
    requested := substr(p_text, 10)::uuid;
    select c.* into candidate from public.telegram_connections c
      where (c.bot_id, c.telegram_user_id, c.telegram_chat_id, c.tenant_id, c.actor_user_id, c.project_id) =
        (link.bot_id, link.telegram_user_id, link.telegram_chat_id, link.tenant_id, link.actor_user_id, requested)
        and c.activated_at is not null and c.revoked_at is null
        and exists (select from public.memberships m
          where (m.tenant_id, m.user_id, m.role) = (c.tenant_id, c.linked_by, 'owner'))
      for update;
    if not found then return jsonb_build_object('text', 'Project unavailable. Use /projects.'); end if;
    if candidate.selected_at is null then
      update public.telegram_connections set selected_at = null, selected_update = null
        where (tenant_id, project_id, id) = (link.tenant_id, link.project_id, link.id);
      update public.telegram_connections set selected_at = p_message_at, selected_update = p_update
        where (tenant_id, project_id, id) = (candidate.tenant_id, candidate.project_id, candidate.id);
      update cfos_private.telegram_review_callbacks set consumed_at = clock_timestamp()
        where tenant_id = link.tenant_id and consumed_at is null
          and (project_id, connection_id) in ((link.project_id, link.id), (candidate.project_id, candidate.id));
    end if;
    select name into project_name from public.projects where (tenant_id, id) = (candidate.tenant_id, candidate.project_id);
    return jsonb_build_object('text', 'Selected project: ' || project_name);
  end if;
  if p_text = '/updates' then
    select string_agg(entry, chr(10) order by finished_at desc, id) into choices from (
      select id, finished_at, status || coalesce(' · ' || replace(failure, '_', ' '), '') ||
        chr(10) || '/status ' || id::text as entry
      from public.content_jobs
      where (tenant_id, project_id, actor_id, connection_id) =
        (link.tenant_id, link.project_id, link.actor_user_id, link.id)
        and status in ('completed', 'failed')
      order by finished_at desc, id limit 5
    ) recent;
    return jsonb_build_object('text', 'Recent job updates for this project' || chr(10) ||
      coalesce(choices, 'No finished jobs.'));
  end if;
  if p_text = '/help' then
    return jsonb_build_object('text', (cfos_private.telegram_calendar_command(link, p_update, p_message, p_message_at, p_text)->>'text') ||
      chr(10) || '/projects — choose a linked project' || chr(10) || '/updates — recent finished jobs');
  end if;
  return cfos_private.telegram_calendar_command(link, p_update, p_message, p_message_at, p_text);
end;
$$;
revoke all on function cfos_private.telegram_command(public.telegram_connections, bigint, bigint, timestamptz, text)
  from public, anon, authenticated, service_role, cfos_telegram_worker, cfos_content_runner;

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

  -- Serialize selection, pairing and webhook processing for this identity.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    concat_ws(':', 'cfos-telegram-identity', p_bot, p_user, p_chat), 0));
  select * into delivery from public.telegram_deliveries where bot_id = p_bot and update_id = p_update;
  if found then
    select * into link from public.telegram_connections
      where (tenant_id, project_id, id, bot_id, telegram_user_id, telegram_chat_id) =
        (delivery.tenant_id, delivery.project_id, delivery.connection_id, p_bot, p_user, p_chat)
        and revoked_at is null;
  elsif p_kind = 'pair' then
    select * into link from public.telegram_connections
      where (bot_id, telegram_user_id, telegram_chat_id) = (p_bot, p_user, p_chat)
        and revoked_at is null and activated_at is null and pairing_expires_at > received_at
        and pairing_hash = sha256(convert_to(p_text, 'UTF8'))
      order by created_at desc limit 1;
    if not found then return null; end if;
    if exists (
      select from public.telegram_connections c
      where (c.bot_id, c.telegram_user_id, c.telegram_chat_id) = (p_bot, p_user, p_chat)
        and c.activated_at is not null and c.revoked_at is null
        and (c.tenant_id <> link.tenant_id or link.actor_user_id is null or c.actor_user_id is distinct from link.actor_user_id)
    ) then return null; end if;
  else
    select * into link from public.telegram_connections
      where (bot_id, telegram_user_id, telegram_chat_id) = (p_bot, p_user, p_chat)
        and revoked_at is null and activated_at is not null
        and (selected_at is not null or (p_kind = 'command' and
          (p_text in ('/projects', '/project') or left(p_text, 9) = '/project ')))
      order by selected_at desc nulls last, activated_at desc limit 1;
    if link.selected_at is not null and
      (p_message_at, p_update) < (link.selected_at, link.selected_update) then return null; end if;
  end if;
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
    if delivery.kind <> p_kind then return null; end if;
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
      update public.telegram_connections set activated_at = received_at, pairing_hash = null,
        selected_at = case when not exists (select from public.telegram_connections c
          where (c.bot_id, c.telegram_user_id, c.telegram_chat_id) = (p_bot, p_user, p_chat)
            and c.selected_at is not null and c.revoked_at is null) then p_message_at end,
        selected_update = case when not exists (select from public.telegram_connections c
          where (c.bot_id, c.telegram_user_id, c.telegram_chat_id) = (p_bot, p_user, p_chat)
            and c.selected_at is not null and c.revoked_at is null) then p_update end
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

commit;
