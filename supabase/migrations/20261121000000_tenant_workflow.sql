begin;

create schema cfos_private;
revoke all on schema cfos_private from public, anon, authenticated;

create table public.tenants (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 100),
  created_at timestamptz not null default now()
);

create table public.memberships (
  tenant_id uuid references public.tenants on delete restrict,
  user_id uuid references auth.users on delete restrict,
  role text not null check (role in ('owner', 'editor', 'reviewer')),
  created_at timestamptz not null default now(),
  primary key (tenant_id, user_id)
);

create index memberships_user_tenant_idx on public.memberships (user_id, tenant_id);

create table public.projects (
  tenant_id uuid references public.tenants on delete restrict,
  id uuid default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 100),
  created_by uuid not null references auth.users on delete restrict,
  created_at timestamptz not null default now(),
  primary key (tenant_id, id)
);

create table public.brand_configurations (
  tenant_id uuid,
  project_id uuid,
  audience text not null check (char_length(btrim(audience)) between 1 and 1000),
  voice text not null check (char_length(btrim(voice)) between 1 and 1000),
  primary key (tenant_id, project_id),
  foreign key (tenant_id, project_id) references public.projects on delete restrict
);

create table public.publications (
  tenant_id uuid,
  project_id uuid,
  id uuid default gen_random_uuid(),
  title text not null check (char_length(btrim(title)) between 1 and 160),
  body text not null default '' check (char_length(body) <= 20000),
  format text not null check (format in ('Threads text', 'Carousel', 'Reels storyboard')),
  status text not null check (status in ('idea', 'draft', 'in_review', 'approved', 'scheduled', 'published')),
  scheduled_on date,
  revision integer not null default 1 check (revision > 0),
  review_revision integer check (review_revision between 1 and revision),
  created_by uuid not null references auth.users on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  primary key (tenant_id, project_id, id),
  foreign key (tenant_id, project_id) references public.projects on delete restrict,
  check ((status in ('in_review', 'approved', 'scheduled', 'published')) = (review_revision is not null)),
  check ((status in ('scheduled', 'published')) = (scheduled_on is not null)),
  check (deleted_at is null or status in ('idea', 'draft'))
);

create index publications_project_recent_idx on public.publications (tenant_id, project_id, updated_at desc, id)
  where deleted_at is null;

create table public.approvals (
  tenant_id uuid,
  project_id uuid,
  publication_id uuid,
  review_revision integer check (review_revision > 0),
  decision text not null check (decision in ('approved', 'rejected')),
  note text,
  actor_id uuid not null references auth.users on delete restrict,
  created_at timestamptz not null default now(),
  primary key (tenant_id, project_id, publication_id, review_revision),
  foreign key (tenant_id, project_id, publication_id) references public.publications on delete restrict,
  check ((decision = 'approved' and note is null) or (
    decision = 'rejected' and note is not null and char_length(btrim(note)) between 1 and 2000
  ))
);

create table public.audit_events (
  tenant_id uuid,
  project_id uuid,
  id uuid default gen_random_uuid(),
  publication_id uuid,
  publication_revision integer,
  actor_id uuid not null references auth.users on delete restrict,
  action text not null check (action in (
    'create_project', 'create', 'edit', 'delete', 'start', 'submit', 'approve', 'reject', 'revise', 'schedule', 'publish'
  )),
  from_status text,
  to_status text,
  note text,
  created_at timestamptz not null default now(),
  primary key (tenant_id, project_id, id),
  foreign key (tenant_id, project_id) references public.projects on delete restrict,
  foreign key (tenant_id, project_id, publication_id) references public.publications on delete restrict,
  unique (tenant_id, project_id, publication_id, publication_revision),
  check (
    (action = 'create_project' and publication_id is null and publication_revision is null)
    or (action <> 'create_project' and publication_id is not null and publication_revision is not null)
  )
);

create index audit_events_project_idx on public.audit_events (tenant_id, project_id, created_at desc, id);
create index audit_events_publication_idx on public.audit_events (tenant_id, project_id, publication_id, created_at desc, id);

alter table public.tenants enable row level security;
alter table public.memberships enable row level security;
alter table public.projects enable row level security;
alter table public.brand_configurations enable row level security;
alter table public.publications enable row level security;
alter table public.approvals enable row level security;
alter table public.audit_events enable row level security;

revoke all on public.tenants, public.memberships, public.projects, public.brand_configurations,
  public.publications, public.approvals, public.audit_events from public, anon, authenticated, service_role;
grant select on public.tenants, public.memberships, public.projects, public.brand_configurations,
  public.publications, public.approvals, public.audit_events to authenticated;

create function cfos_private.is_member(p_tenant uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.memberships where tenant_id = p_tenant and user_id = (select auth.uid())
  );
$$;
revoke all on function cfos_private.is_member(uuid) from public, anon, authenticated, service_role;
grant execute on function cfos_private.is_member(uuid) to authenticated;

create policy tenants_read on public.tenants for select to authenticated using (cfos_private.is_member(id));
create policy memberships_read on public.memberships for select to authenticated using (user_id = (select auth.uid()));
create policy projects_read on public.projects for select to authenticated using (cfos_private.is_member(tenant_id));
create policy brand_read on public.brand_configurations for select to authenticated using (cfos_private.is_member(tenant_id));
create policy publications_read on public.publications for select to authenticated using (cfos_private.is_member(tenant_id));
create policy approvals_read on public.approvals for select to authenticated using (cfos_private.is_member(tenant_id));
create policy audit_read on public.audit_events for select to authenticated using (cfos_private.is_member(tenant_id));

create function cfos_private.require_role(p_tenant uuid, p_roles text[]) returns uuid
language plpgsql set search_path = ''
as $$
declare
  actor uuid := auth.uid();
begin
  perform 1 from public.memberships
    where tenant_id = p_tenant and user_id = actor and role = any(p_roles)
    for share;
  if not found then
    raise exception 'Operation is unavailable in this organization.' using errcode = '42501';
  end if;
  return actor;
end;
$$;
revoke all on function cfos_private.require_role(uuid, text[]) from public, anon, authenticated, service_role;

create function public.cfos_create_project(p_tenant uuid, p_name text, p_audience text, p_voice text)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := cfos_private.require_role(p_tenant, array['owner']);
  project uuid;
begin
  if p_name is null or p_name !~ '[^[:space:]]' or char_length(btrim(p_name)) not between 1 and 100
    or p_audience is null or p_audience !~ '[^[:space:]]' or char_length(btrim(p_audience)) not between 1 and 1000
    or p_voice is null or p_voice !~ '[^[:space:]]' or char_length(btrim(p_voice)) not between 1 and 1000 then
    raise exception 'Enter a project name, audience and brand voice.' using errcode = '22023';
  end if;
  insert into public.projects (tenant_id, name, created_by)
    values (p_tenant, btrim(p_name), actor) returning id into project;
  insert into public.brand_configurations (tenant_id, project_id, audience, voice)
    values (p_tenant, project, btrim(p_audience), btrim(p_voice));
  insert into public.audit_events (tenant_id, project_id, actor_id, action)
    values (p_tenant, project, actor, 'create_project');
  return project;
end;
$$;
revoke all on function public.cfos_create_project(uuid, text, text, text) from public, anon, authenticated, service_role;
grant execute on function public.cfos_create_project(uuid, text, text, text) to authenticated;

create function public.cfos_apply_publication(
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
revoke all on function public.cfos_apply_publication(uuid, uuid, text, uuid, integer, text, text, text, text, text, date)
  from public, anon, authenticated, service_role;
grant execute on function public.cfos_apply_publication(uuid, uuid, text, uuid, integer, text, text, text, text, text, date)
  to authenticated;

commit;
