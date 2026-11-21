begin;

-- The operator grants this role to a dedicated LOGIN role after migration.
do $$
begin
  if not exists (select from pg_catalog.pg_roles where rolname = 'cfos_telegram_worker') then
    create role cfos_telegram_worker nologin;
  end if;
end;
$$;
grant usage on schema public to cfos_telegram_worker;

create table public.telegram_connections (
  tenant_id uuid,
  project_id uuid,
  id uuid default gen_random_uuid(),
  bot_id bigint not null check (bot_id between 1 and 9007199254740991),
  telegram_user_id bigint not null check (telegram_user_id between 1 and 9007199254740991),
  telegram_chat_id bigint not null check (telegram_chat_id between 1 and 9007199254740991),
  linked_by uuid not null references auth.users on delete restrict,
  created_at timestamptz not null default now(),
  activated_at timestamptz,
  revoked_at timestamptz,
  pairing_hash bytea,
  pairing_expires_at timestamptz not null default (now() + interval '15 minutes'),
  primary key (tenant_id, project_id, id),
  unique (tenant_id, project_id, id, bot_id),
  foreign key (tenant_id, project_id) references public.projects on delete restrict,
  check ((pairing_hash is not null) = (activated_at is null and revoked_at is null))
);
create unique index telegram_active_identity on public.telegram_connections (bot_id, telegram_user_id, telegram_chat_id)
  where activated_at is not null and revoked_at is null;
create index telegram_pending_identity on public.telegram_connections (bot_id, telegram_user_id, telegram_chat_id, pairing_hash)
  where revoked_at is null and activated_at is null;
create index telegram_connection_owner on public.telegram_connections (tenant_id, linked_by)
  where revoked_at is null;

create table public.telegram_deliveries (
  bot_id bigint,
  update_id bigint check (update_id between 0 and 9007199254740991),
  tenant_id uuid not null,
  project_id uuid not null,
  connection_id uuid not null,
  kind text not null check (kind in ('pair', 'text', 'media', 'too_long')),
  status text not null default 'retry' check (status in ('sending', 'retry', 'sent', 'failed', 'uncertain')),
  attempts integer not null default 0 check (attempts between 0 and 3),
  retry_at timestamptz not null default now(),
  lease uuid,
  created_at timestamptz not null default now(),
  primary key (bot_id, update_id),
  unique (tenant_id, project_id, bot_id, update_id),
  foreign key (tenant_id, project_id, connection_id, bot_id)
    references public.telegram_connections (tenant_id, project_id, id, bot_id) on delete restrict,
  check ((status = 'sending') = (lease is not null))
);
create index telegram_delivery_recent on public.telegram_deliveries (tenant_id, project_id, connection_id, created_at desc);

create table public.incoming_ideas (
  tenant_id uuid,
  project_id uuid,
  id uuid default gen_random_uuid(),
  bot_id bigint not null,
  update_id bigint not null,
  message_id bigint not null check (message_id between 1 and 9007199254740991),
  message_at timestamptz not null,
  body text not null check (char_length(body) between 1 and 4000 and body ~ '[^[:space:]]'),
  status text not null default 'new' check (status in ('new', 'dismissed', 'converted')),
  publication_id uuid,
  created_at timestamptz not null default now(),
  triaged_at timestamptz,
  primary key (tenant_id, project_id, id),
  unique (tenant_id, project_id, bot_id, update_id),
  unique (tenant_id, project_id, publication_id),
  foreign key (tenant_id, project_id, bot_id, update_id) references public.telegram_deliveries (tenant_id, project_id, bot_id, update_id) on delete restrict,
  foreign key (tenant_id, project_id, publication_id) references public.publications on delete restrict,
  check ((status = 'converted') = (publication_id is not null)),
  check ((status = 'new') = (triaged_at is null))
);
create index telegram_ideas_recent on public.incoming_ideas (tenant_id, project_id, created_at desc, id);

create table public.telegram_audit_events (
  tenant_id uuid,
  project_id uuid,
  id uuid default gen_random_uuid(),
  connection_id uuid,
  idea_id uuid,
  actor_id uuid references auth.users on delete restrict,
  action text not null check (action in ('link_requested', 'linked', 'revoked', 'received', 'discarded', 'dismissed', 'converted')),
  created_at timestamptz not null default now(),
  primary key (tenant_id, project_id, id),
  foreign key (tenant_id, project_id) references public.projects on delete restrict,
  foreign key (tenant_id, project_id, connection_id) references public.telegram_connections on delete restrict,
  foreign key (tenant_id, project_id, idea_id) references public.incoming_ideas on delete restrict
);

alter table public.telegram_connections enable row level security;
alter table public.telegram_deliveries enable row level security;
alter table public.incoming_ideas enable row level security;
alter table public.telegram_audit_events enable row level security;

revoke all on public.telegram_connections, public.telegram_deliveries, public.incoming_ideas, public.telegram_audit_events
  from public, anon, authenticated, service_role, cfos_telegram_worker;
grant select (tenant_id, project_id, id, bot_id, telegram_user_id, telegram_chat_id, activated_at, revoked_at, pairing_expires_at)
  on public.telegram_connections to authenticated;
grant select (tenant_id, project_id, bot_id, update_id, status, retry_at, created_at) on public.telegram_deliveries to authenticated;
grant select on public.incoming_ideas, public.telegram_audit_events to authenticated;

create function cfos_private.telegram_can_read(p_tenant uuid, p_roles text[]) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.memberships where tenant_id = p_tenant and user_id = (select auth.uid()) and role = any(p_roles)
  );
$$;
revoke all on function cfos_private.telegram_can_read(uuid, text[]) from public, anon, authenticated, service_role, cfos_telegram_worker;
grant execute on function cfos_private.telegram_can_read(uuid, text[]) to authenticated;

create policy telegram_connections_read on public.telegram_connections for select to authenticated
  using (cfos_private.telegram_can_read(tenant_id, array['owner']));
create policy telegram_delivery_read on public.telegram_deliveries for select to authenticated
  using (cfos_private.telegram_can_read(tenant_id, array['owner', 'editor']));
create policy telegram_inbox_read on public.incoming_ideas for select to authenticated
  using (cfos_private.telegram_can_read(tenant_id, array['owner', 'editor']));
create policy telegram_audit_read on public.telegram_audit_events for select to authenticated
  using (cfos_private.telegram_can_read(tenant_id, array['owner', 'editor']));

create function public.cfos_telegram_request_link(p_tenant uuid, p_project uuid, p_bot bigint, p_user bigint, p_chat bigint)
returns text language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := cfos_private.require_role(p_tenant, array['owner']);
  pairing_code text := replace(gen_random_uuid()::text, '-', '');
  link_id uuid;
begin
  if not exists (select from public.projects where tenant_id = p_tenant and id = p_project) then
    raise exception 'Project unavailable.' using errcode = '42501';
  end if;
  insert into public.telegram_connections (tenant_id, project_id, bot_id, telegram_user_id, telegram_chat_id, linked_by, pairing_hash)
    values (p_tenant, p_project, p_bot, p_user, p_chat, actor, sha256(convert_to(pairing_code, 'UTF8')))
    returning id into link_id;
  insert into public.telegram_audit_events (tenant_id, project_id, connection_id, actor_id, action)
    values (p_tenant, p_project, link_id, actor, 'link_requested');
  return pairing_code;
end;
$$;

create function public.cfos_telegram_revoke_link(p_tenant uuid, p_project uuid, p_link uuid)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := cfos_private.require_role(p_tenant, array['owner']);
begin
  update public.telegram_connections set revoked_at = now(), pairing_hash = null
    where tenant_id = p_tenant and project_id = p_project and id = p_link and revoked_at is null;
  if not found then return false; end if;
  insert into public.telegram_audit_events (tenant_id, project_id, connection_id, actor_id, action)
    values (p_tenant, p_project, p_link, actor, 'revoked');
  return true;
end;
$$;

-- Clearing an owner's membership permanently revokes links it authorized.
create function cfos_private.telegram_revoke_membership() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if old.role <> 'owner' then return null; end if;
  if tg_op = 'UPDATE' then
    if (new.tenant_id, new.user_id, new.role) = (old.tenant_id, old.user_id, old.role) then return null; end if;
  end if;
  with revoked as (
    update public.telegram_connections set revoked_at = now(), pairing_hash = null
      where tenant_id = old.tenant_id and linked_by = old.user_id and revoked_at is null
      returning tenant_id, project_id, id
  )
  insert into public.telegram_audit_events (tenant_id, project_id, connection_id, action)
    select tenant_id, project_id, id, 'revoked' from revoked;
  return null;
end;
$$;
revoke all on function cfos_private.telegram_revoke_membership() from public, anon, authenticated, service_role, cfos_telegram_worker;
create trigger telegram_membership_revoked after update or delete on public.memberships
  for each row execute function cfos_private.telegram_revoke_membership();

create function public.cfos_telegram_receive(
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

create function public.cfos_telegram_finish(
  p_bot bigint, p_update bigint, p_lease uuid, p_status text, p_delay integer
) returns text language plpgsql security definer set search_path = ''
as $$
declare
  recorded text;
begin
  if p_status is null or p_status not in ('sent', 'retry', 'failed', 'uncertain') then return null; end if;
  update public.telegram_deliveries set
    status = case when p_status = 'retry' and attempts >= 3 then 'failed' else p_status end,
    lease = null, retry_at = clock_timestamp() + make_interval(secs => greatest(1, least(3600, coalesce(p_delay, 5))))
    where bot_id = p_bot and update_id = p_update and lease = p_lease and status = 'sending'
    returning status into recorded;
  return recorded;
end;
$$;

create function public.cfos_telegram_triage(p_tenant uuid, p_project uuid, p_idea uuid, p_action text, p_format text default null)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := cfos_private.require_role(p_tenant, array['owner', 'editor']);
  idea public.incoming_ideas%rowtype;
  publication uuid;
  draft_title text;
begin
  if p_action is null or p_action not in ('dismiss', 'convert') then
    raise exception 'Invalid triage action.' using errcode = '22023';
  end if;
  select * into idea from public.incoming_ideas where tenant_id = p_tenant and project_id = p_project and id = p_idea for update;
  if not found then raise exception 'Idea unavailable.' using errcode = '42501'; end if;
  if idea.status = 'converted' and p_action = 'convert' then return idea.publication_id; end if;
  if idea.status = 'dismissed' and p_action = 'dismiss' then return null; end if;
  if idea.status <> 'new' then raise exception 'Idea already triaged.' using errcode = '40001'; end if;
  if p_action = 'convert' then
    draft_title := left(btrim(regexp_replace(idea.body, '[[:space:]]+', ' ', 'g')), 160);
    publication := public.cfos_apply_publication(p_tenant, p_project, 'create', p_title => draft_title,
      p_format => p_format, p_initial_status => 'draft');
    perform public.cfos_apply_publication(p_tenant, p_project, 'edit', publication, 1, draft_title, idea.body, p_format);
  end if;
  update public.incoming_ideas set
    status = case when p_action = 'convert' then 'converted' else 'dismissed' end,
    publication_id = publication, triaged_at = now()
    where tenant_id = p_tenant and project_id = p_project and id = p_idea;
  insert into public.telegram_audit_events (tenant_id, project_id, idea_id, actor_id, action)
    values (p_tenant, p_project, p_idea, actor, case when p_action = 'convert' then 'converted' else 'dismissed' end);
  return publication;
end;
$$;

revoke all on function public.cfos_telegram_request_link(uuid, uuid, bigint, bigint, bigint),
  public.cfos_telegram_revoke_link(uuid, uuid, uuid), public.cfos_telegram_triage(uuid, uuid, uuid, text, text),
  public.cfos_telegram_receive(bigint, bigint, bigint, bigint, bigint, timestamptz, text, text),
  public.cfos_telegram_finish(bigint, bigint, uuid, text, integer)
  from public, anon, authenticated, service_role, cfos_telegram_worker;
grant execute on function public.cfos_telegram_request_link(uuid, uuid, bigint, bigint, bigint),
  public.cfos_telegram_revoke_link(uuid, uuid, uuid), public.cfos_telegram_triage(uuid, uuid, uuid, text, text)
  to authenticated;
grant execute on function public.cfos_telegram_receive(bigint, bigint, bigint, bigint, bigint, timestamptz, text, text),
  public.cfos_telegram_finish(bigint, bigint, uuid, text, integer) to cfos_telegram_worker;

commit;
