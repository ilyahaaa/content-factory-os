begin;

create table public.strategy_center_versions (
  tenant_id uuid not null,
  project_id uuid not null,
  kind text not null check (kind in ('strategy', 'week', 'accounts', 'monitor')),
  version integer not null check (version > 0),
  status text not null default 'draft' check (status in ('draft', 'review', 'approved', 'returned', 'archived')),
  content jsonb not null check (jsonb_typeof(content) = 'object' and octet_length(content::text) <= 65536),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  primary key (tenant_id, project_id, kind, version),
  foreign key (tenant_id, project_id) references public.projects on delete restrict
);

create table public.strategy_center_events (
  id bigint generated always as identity primary key,
  tenant_id uuid not null,
  project_id uuid not null,
  kind text not null,
  version integer not null,
  action text not null,
  actor_id uuid not null,
  note text,
  created_at timestamptz not null default now(),
  foreign key (tenant_id, project_id, kind, version) references public.strategy_center_versions on delete restrict
);

alter table public.strategy_center_versions enable row level security;
alter table public.strategy_center_events enable row level security;
revoke all on public.strategy_center_versions, public.strategy_center_events
  from public, anon, authenticated, service_role, cfos_telegram_worker, cfos_content_runner;
grant select on public.strategy_center_versions, public.strategy_center_events to authenticated;
create policy strategy_center_versions_read on public.strategy_center_versions for select to authenticated
  using (cfos_private.is_member(tenant_id));
create policy strategy_center_events_read on public.strategy_center_events for select to authenticated
  using (cfos_private.is_member(tenant_id));

create function cfos_private.strategy_center_missing(p_content jsonb)
returns text[] language sql immutable set search_path = '' as $$
  select coalesce(array_agg(field order by position), array[]::text[]) ||
    array(select field from unnest(array['market','competitors','segments']) as rows(field)
      where case when jsonb_typeof(p_content->field) = 'array' then jsonb_array_length(p_content->field) = 0 else true end)
  from unnest(array[
    'topic','geography','objectives','resources','constraints','owner_role','audience','advantages','budget',
    'channels','cadence','revenue_methods','brand_limits','positioning','mission',
    'value','difference','promise','voice','visual','standards','fact_check','sources','growth','monetization',
    'pillars','business_goals','audience_goals','revenue_goals','kpis','milestones','hypotheses','priorities',
    'risks','strategy_resources','success','daily_target','monthly'
  ]) with ordinality keys(field, position)
  where jsonb_typeof(p_content->field) is distinct from 'string'
    or length(btrim(p_content->>field)) = 0
    or (field = 'daily_target' and p_content->>field !~ '^([1-9]|[1-9][0-9])$');
$$;

create function cfos_private.strategy_center_rows_valid(p_content jsonb)
returns boolean language plpgsql immutable set search_path = '' as $$
declare
  field text;
  row_data jsonb;
  required text[];
begin
  foreach field in array array['market','competitors','segments'] loop
    if jsonb_typeof(p_content->field) is distinct from 'array' then return false; end if;
    if jsonb_array_length(p_content->field) not between 1 and 100 then return false; end if;
    required := case field
      when 'market' then array['finding','source','date','status']
      when 'competitors' then array['name','accounts','niche','positioning','audience','platforms',
        'pillars','cadence','engagement','hooks','strengths','weaknesses','promotion','monetization','date','source']
      else array['name','needs','motivation','barriers']
    end;
    for row_data in select value from jsonb_array_elements(p_content->field) loop
      if jsonb_typeof(row_data) is distinct from 'object' then return false; end if;
      if exists (select 1 from unnest(required) as fields(key)
          where jsonb_typeof(row_data->key) is distinct from 'string'
            or length(btrim(row_data->>key)) not between 1 and 2000)
        or exists (select 1 from jsonb_object_keys(row_data) as keys(key) where not (key = any(required))) then
        return false;
      end if;
      if field <> 'segments' then
        if row_data->>'source' !~ '^https://[^/@[:space:]]+([/?#]|$)'
          or row_data->>'date' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
          or (row_data->>'date')::date not between date '0001-01-01' and date '9999-12-31'
          or (field = 'market' and row_data->>'status' not in ('candidate','hypothesis')) then return false; end if;
      end if;
    end loop;
  end loop;
  return true;
end;
$$;

create function public.cfos_strategy_center_write(
  p_tenant uuid, p_project uuid, p_kind text, p_version integer, p_action text,
  p_content jsonb default null, p_note text default null
) returns integer language plpgsql security definer set search_path = '' as $$
declare
  actor uuid;
  latest integer;
  item public.strategy_center_versions%rowtype;
  next_status text;
  strategy_version integer;
  start_day date;
  approved_strategy jsonb;
  entry jsonb;
begin
  if p_kind is null or p_kind not in ('strategy', 'week', 'accounts', 'monitor') or p_action is null
     or p_action not in ('save','submit','approve','return','archive') or p_version is null or p_version < 0 then
    raise exception 'Invalid strategy operation.' using errcode = '22023';
  end if;
  actor := cfos_private.require_role(p_tenant,
    case when p_kind = 'accounts' or p_action in ('approve','return','archive') then array['owner'] else array['owner','editor'] end);
  perform 1 from public.projects where (tenant_id,id) = (p_tenant,p_project) for update;
  if not found then raise exception 'Project unavailable.' using errcode = '42501'; end if;
  select coalesce(max(version), 0) into latest from public.strategy_center_versions
    where (tenant_id,project_id,kind) = (p_tenant,p_project,p_kind);
  if p_version <> latest then raise exception 'Strategy revision changed.' using errcode = '40001'; end if;
  select * into item from public.strategy_center_versions
    where (tenant_id,project_id,kind,version) = (p_tenant,p_project,p_kind,latest);

  if p_kind = 'monitor' then
    if p_action <> 'save' or coalesce(p_content->>'cadence','') not in ('weekly','monthly')
      or coalesce(p_content->>'observed_on','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      or (p_content->>'observed_on')::date not between date '0001-01-01' and current_date
      or exists (select 1 from unnest(array['changes','gaps','patterns','hypotheses','sources']) as fields(field)
        where jsonb_typeof(p_content->field) is distinct from 'string'
          or length(btrim(p_content->>field)) not between 1 and 4000)
      or exists (select 1 from jsonb_object_keys(p_content) as keys(key)
        where key not in ('cadence','observed_on','changes','gaps','patterns','hypotheses','sources')) then
      raise exception 'Invalid monitoring report.' using errcode = '22023';
    end if;
    if item.content = p_content then return latest; end if;
    if exists (select 1 from public.strategy_center_versions
      where (tenant_id,project_id,kind) = (p_tenant,p_project,'monitor')
        and content->>'cadence' = p_content->>'cadence'
        and content->>'observed_on' >= p_content->>'observed_on') then
      raise exception 'A report already covers this period or a later one.' using errcode = '40001';
    end if;

    latest := latest + 1;
    insert into public.strategy_center_versions (tenant_id,project_id,kind,version,content,created_by)
      values (p_tenant,p_project,p_kind,latest,p_content,actor);
    insert into public.strategy_center_events (tenant_id,project_id,kind,version,action,actor_id)
      values (p_tenant,p_project,p_kind,latest,'record_monitoring_report',actor);
    return latest;
  end if;

  if p_kind = 'accounts' then
    select max(version) into strategy_version from public.strategy_center_versions
      where (tenant_id,project_id,kind,status) = (p_tenant,p_project,'strategy','approved');
    if p_action <> 'save' or strategy_version is null or p_content->>'strategy_version' is distinct from strategy_version::text
      or jsonb_typeof(p_content->'accounts') is distinct from 'string'
      or length(btrim(p_content->>'accounts')) not between 1 and 4000 then
      raise exception 'Account readiness requires confirmation against the approved strategy.' using errcode = '22023';
    end if;
    if item.content = p_content then return latest; end if;
    if latest > 0 then
      update public.strategy_center_versions set status = 'archived'
        where (tenant_id,project_id,kind,version) = (p_tenant,p_project,p_kind,latest);
      insert into public.strategy_center_events (tenant_id,project_id,kind,version,action,actor_id)
        values (p_tenant,p_project,p_kind,latest,'superseded',actor);
    end if;
    latest := latest + 1;
    insert into public.strategy_center_versions (tenant_id,project_id,kind,version,content,created_by,status)
      values (p_tenant,p_project,p_kind,latest,p_content,actor,'approved');
    insert into public.strategy_center_events (tenant_id,project_id,kind,version,action,actor_id)
      values (p_tenant,p_project,p_kind,latest,'confirm_accounts',actor);
    return latest;
  end if;

  if p_action = 'save' then
    if item.status = 'review' or jsonb_typeof(p_content) is distinct from 'object'
       or octet_length(p_content::text) > 65536 then
      raise exception 'Invalid strategy draft.' using errcode = '22023';
    end if;
    if item.status in ('draft','returned') and item.content = p_content then return latest; end if;
    if item.status in ('draft','returned') then
      update public.strategy_center_versions set status = 'archived'
        where (tenant_id,project_id,kind,version) = (p_tenant,p_project,p_kind,latest);
      insert into public.strategy_center_events (tenant_id,project_id,kind,version,action,actor_id)
        values (p_tenant,p_project,p_kind,latest,'superseded',actor);
    end if;
    latest := latest + 1;
    insert into public.strategy_center_versions (tenant_id,project_id,kind,version,content,created_by)
      values (p_tenant,p_project,p_kind,latest,p_content,actor);
  else
    next_status := case
      when p_action = 'submit' and item.status = 'draft' then 'review'
      when p_action = 'approve' and item.status = 'review' then 'approved'
      when p_action = 'return' and item.status = 'review' and length(btrim(p_note)) between 1 and 2000 then 'returned'
      when p_action = 'archive' and item.status in ('draft','returned','approved') then 'archived'
    end;
    if next_status is null then raise exception 'Invalid strategy transition.' using errcode = '22023'; end if;
    if p_action in ('submit','approve') then
      if p_kind = 'strategy' and (cardinality(cfos_private.strategy_center_missing(item.content)) <> 0
        or not cfos_private.strategy_center_rows_valid(item.content)) then
        raise exception 'Strategy fields incomplete.' using errcode = '22023';
      end if;
      if p_kind = 'week' then
        select version, content into strategy_version, approved_strategy from public.strategy_center_versions
          where (tenant_id,project_id,kind,status) = (p_tenant,p_project,'strategy','approved');
        if strategy_version is null or item.content->>'strategy_version' is distinct from strategy_version::text
          or coalesce(item.content->>'week_start','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
          or jsonb_typeof(item.content->'entries') is distinct from 'array' then
          raise exception 'Weekly plan must bind a current approved strategy.' using errcode = '22023';
        end if;
        start_day := (item.content->>'week_start')::date;
        if jsonb_array_length(item.content->'entries') not between 1 and 100 then
          raise exception 'Weekly plan requires entries.' using errcode = '22023';
        end if;
        for entry in select value from jsonb_array_elements(item.content->'entries') loop
          if exists (select 1 from unnest(array['topic','format','channel','date','hook','cta','segment','goal','materials','sources']) as required(field)
              where jsonb_typeof(entry->field) is distinct from 'string' or length(btrim(entry->>field)) = 0)
              or coalesce(entry->>'date','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
              or (entry->>'date')::date not between start_day and start_day + 6
              or not exists (select 1 from jsonb_array_elements(approved_strategy->'segments') as segments(segment)
                where segment->>'name' = entry->>'segment') then
            raise exception 'Invalid weekly entry.' using errcode = '22023';
          end if;
        end loop;
      end if;
    end if;
    if next_status = 'approved' then
      with superseded as (
        update public.strategy_center_versions set status = 'archived'
          where (tenant_id,project_id,kind,status) = (p_tenant,p_project,p_kind,'approved')
            and (p_kind = 'strategy' or content->>'week_start' = item.content->>'week_start')
          returning version
      )
      insert into public.strategy_center_events (tenant_id,project_id,kind,version,action,actor_id)
        select p_tenant,p_project,p_kind,version,'superseded',actor from superseded;
    end if;
    update public.strategy_center_versions set status = next_status
      where (tenant_id,project_id,kind,version) = (p_tenant,p_project,p_kind,latest);
  end if;
  insert into public.strategy_center_events (tenant_id,project_id,kind,version,action,actor_id,note)
    values (p_tenant,p_project,p_kind,latest,p_action,actor,case when p_action = 'return' then btrim(p_note) end);
  return latest;
end;
$$;

create function cfos_private.strategy_launch_ready(p_tenant uuid, p_project uuid, p_day date)
returns boolean language sql stable set search_path = '' as $$
  select exists (
    select 1 from public.strategy_center_versions s
    join public.strategy_center_versions w on (s.tenant_id,s.project_id,s.version::text) =
      (w.tenant_id,w.project_id,w.content->>'strategy_version')
    join public.strategy_center_versions a on (s.tenant_id,s.project_id,s.version::text) =
      (a.tenant_id,a.project_id,a.content->>'strategy_version')
    where (s.tenant_id,s.project_id,s.kind,s.status) = (p_tenant,p_project,'strategy','approved')
      and (w.kind,w.status) = ('week','approved') and (a.kind,a.status) = ('accounts','approved')
      and p_day between (w.content->>'week_start')::date and (w.content->>'week_start')::date + 6
  );
$$;

create function cfos_private.require_strategy_launch()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.projects where (tenant_id,id) = (new.tenant_id,new.project_id) for update;
  if exists (select 1 from public.publications p
    where (p.tenant_id,p.project_id,p.status) = (new.tenant_id,new.project_id,'published')) then return new; end if;
  if not cfos_private.strategy_launch_ready(new.tenant_id,new.project_id,new.scheduled_on) then
    raise exception 'Project launch requires an approved strategy, weekly plan and account confirmation.' using errcode = '23514';
  end if;
  return new;
end;
$$;

create function public.cfos_strategy_launch_export(p_tenant uuid, p_project uuid, p_publication uuid, p_revision integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  publication_day date;
begin
  perform cfos_private.require_role(p_tenant, array['owner','editor']);
  perform 1 from public.projects where (tenant_id,id) = (p_tenant,p_project) for share;
  if not found then return null; end if;
  select scheduled_on into publication_day from public.publications
    where (tenant_id,project_id,id,revision,status) = (p_tenant,p_project,p_publication,p_revision,'scheduled')
      and deleted_at is null;
  if not found then return null; end if;
  if not exists (select 1 from public.publications
    where (tenant_id,project_id,status) = (p_tenant,p_project,'published'))
    and not cfos_private.strategy_launch_ready(p_tenant,p_project,publication_day) then return null; end if;
  return public.cfos_approved_export(p_tenant,p_project,p_publication,p_revision);
end;
$$;

create trigger require_strategy_launch before update of status on public.publications
  for each row when (old.status is distinct from new.status and new.status = 'published')
  execute function cfos_private.require_strategy_launch();

revoke all on function cfos_private.strategy_center_missing(jsonb), cfos_private.strategy_center_rows_valid(jsonb), cfos_private.require_strategy_launch(),
  cfos_private.strategy_launch_ready(uuid,uuid,date), public.cfos_strategy_launch_export(uuid,uuid,uuid,integer),
  public.cfos_strategy_center_write(uuid,uuid,text,integer,text,jsonb,text)
  from public, anon, authenticated, service_role, cfos_telegram_worker, cfos_content_runner;
grant execute on function public.cfos_strategy_center_write(uuid,uuid,text,integer,text,jsonb,text) to authenticated;

grant execute on function public.cfos_strategy_launch_export(uuid,uuid,uuid,integer) to authenticated;

commit;
