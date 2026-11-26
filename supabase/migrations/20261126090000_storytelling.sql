begin;

create table public.storytelling_versions (
  tenant_id uuid not null,
  project_id uuid not null,
  kind text not null check (kind in ('series','goal','report')),
  stream uuid not null,
  revision integer not null check (revision > 0),
  strategy_version integer not null,
  strategy_kind text generated always as ('strategy'::text) stored,
  content jsonb not null check (jsonb_typeof(content) = 'object' and octet_length(content::text) <= 48000),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  approved_by uuid,
  approved_at timestamptz,
  primary key (tenant_id, project_id, kind, stream, revision),
  foreign key (tenant_id,project_id,strategy_kind,strategy_version) references public.strategy_center_versions
);
alter table public.storytelling_versions enable row level security;
revoke all on public.storytelling_versions from public, anon, authenticated, service_role, cfos_telegram_worker, cfos_content_runner;
grant select on public.storytelling_versions to authenticated;
create policy storytelling_read on public.storytelling_versions for select to authenticated using (
  exists (select 1 from public.memberships m where m.tenant_id = storytelling_versions.tenant_id
    and m.user_id = auth.uid() and m.role in ('owner','editor'))
);

create function cfos_private.valid_story_report(p jsonb)
returns boolean language plpgsql immutable set search_path = '' as $$
declare
  metric jsonb;
  key text;
begin
  if coalesce(p->>'period','') not in ('week','month','quarter','year')
    or coalesce(p->>'start','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    or coalesce(p->>'end','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    or (p->>'start')::date > (p->>'end')::date
    or jsonb_typeof(p->'metrics') is distinct from 'array' then return false; end if;
  if jsonb_array_length(p->'metrics') not between 1 and 30 then return false; end if;
  for metric in select value from jsonb_array_elements(p->'metrics') loop
    if coalesce(metric->>'code','') not in ('debt','savings','contributions','investment_result','revenue','expense','profit','interest','principal','payment')
      or coalesce(metric->>'mode','') not in ('private','exact','rounded','percentage','excluded')
      or coalesce(metric->>'currency','') not in ('RUB','USD','EUR','GBP','JPY','KZT')
      or coalesce(metric->>'amount','') !~ '^-?[0-9]{1,15}$' then return false; end if;
    if metric->>'mode' = 'percentage' and coalesce(metric->>'baseline','') !~ '^[1-9][0-9]{0,14}$' then return false; end if;
    if metric->>'mode' = 'rounded' and coalesce(metric->>'rounding','') !~ '^([1-9][0-9]{0,8})$' then return false; end if;
  end loop;
  for key in select concat(m->>'code', ':', m->>'currency') from jsonb_array_elements(p->'metrics') m
    group by 1 having count(*) > 1 loop return false; end loop;
  return true;
end;
$$;

create function public.cfos_storytelling_save(p_tenant uuid, p_project uuid, p_kind text, p_stream uuid,
  p_revision integer, p_content jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := cfos_private.require_role(p_tenant, array['owner','editor']);
  active_version integer;
  latest integer;
  existing jsonb;
begin
  perform 1 from public.projects where (tenant_id,id)=(p_tenant,p_project) for update;
  if not found then raise exception 'Project unavailable.' using errcode = '42501'; end if;
  select version into active_version from public.strategy_center_versions
    where (tenant_id,project_id,kind,status)=(p_tenant,p_project,'strategy','approved');
  if active_version is null then raise exception 'An approved strategy is required.' using errcode = '23514'; end if;
  if p_kind is null or p_kind not in ('series','goal','report') or p_stream is null
    or jsonb_typeof(p_content) is distinct from 'object' or octet_length(p_content::text) > 48000 then
    raise exception 'Invalid document.' using errcode = '22023';
  end if;
  if p_kind = 'report' and not cfos_private.valid_story_report(p_content) then
    raise exception 'Invalid report.' using errcode = '22023';
  end if;
  if p_kind <> 'report' and (jsonb_typeof(p_content->'title') is distinct from 'string'
    or length(btrim(p_content->>'title')) not between 1 and 160) then
    raise exception 'A title is required.' using errcode = '22023';
  end if;
  select revision,content into latest,existing from public.storytelling_versions
    where (tenant_id,project_id,kind,stream)=(p_tenant,p_project,p_kind,p_stream)
    order by revision desc limit 1;
  if p_revision is distinct from coalesce(latest,0) then raise exception 'Stale document.' using errcode = '40001'; end if;
  if p_content = existing then return latest; end if;
  latest := coalesce(latest,0) + 1;
  insert into public.storytelling_versions (tenant_id,project_id,kind,stream,revision,strategy_version,content,created_by)
    values(p_tenant,p_project,p_kind,p_stream,latest,active_version,p_content,actor);
  return latest;
end;
$$;

create function public.cfos_storytelling_approve(p_tenant uuid, p_project uuid, p_stream uuid, p_revision integer)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := cfos_private.require_role(p_tenant, array['owner']);
begin
  perform 1 from public.projects where (tenant_id,id)=(p_tenant,p_project) for update;
  if not found then raise exception 'Project unavailable.' using errcode = '42501'; end if;
  update public.storytelling_versions r set approved_by=coalesce(r.approved_by,actor), approved_at=coalesce(r.approved_at,now())
    where (r.tenant_id,r.project_id,r.kind,r.stream,r.revision)=(p_tenant,p_project,'report',p_stream,p_revision)
      and not exists (select 1 from public.storytelling_versions v where
        (v.tenant_id,v.project_id,v.kind,v.stream)=(p_tenant,p_project,'report',p_stream) and v.revision > p_revision);
  if not found then raise exception 'Stale report.' using errcode = '40001'; end if;
  return p_revision;
end;
$$;

create function public.cfos_story_public_report(p_tenant uuid, p_project uuid, p_stream uuid, p_revision integer)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  result jsonb;
begin
  if not cfos_private.is_member(p_tenant) then return null; end if;
  select jsonb_build_object('version',r.revision,'start',r.content->>'start','end',r.content->>'end','metrics',
    coalesce((select jsonb_agg(jsonb_build_object(
      'code',m->>'code',
      'currency',case when m->>'mode' = 'percentage' then '%' else m->>'currency' end,
      'amount',case m->>'mode'
        when 'exact' then (m->>'amount')::numeric::text
        when 'rounded' then (round((m->>'amount')::numeric / (m->>'rounding')::numeric) * (m->>'rounding')::numeric)::text
        when 'percentage' then round(100 * ((m->>'amount')::numeric - (m->>'baseline')::numeric) / (m->>'baseline')::numeric, 1)::text
      end,
      'mode',m->>'mode') order by pos)
      from jsonb_array_elements(r.content->'metrics') with ordinality as metrics(m,pos)
      where m->>'mode' in ('exact','rounded','percentage')), '[]'::jsonb))
  into result from public.storytelling_versions r
  where (r.tenant_id,r.project_id,r.kind,r.stream,r.revision)=(p_tenant,p_project,'report',p_stream,p_revision)
    and r.approved_at is not null;
  return result;
end;
$$;

create table public.storytelling_publications (
  tenant_id uuid not null,
  project_id uuid not null,
  publication_id uuid not null,
  stream uuid not null,
  report_revision integer not null,
  report_kind text generated always as ('report'::text) stored,
  week_version integer not null,
  week_kind text generated always as ('week'::text) stored,
  content_format text not null,
  primary key (tenant_id,project_id,publication_id),
  unique (tenant_id,project_id,stream,report_revision,content_format),
  foreign key (tenant_id,project_id,report_kind,stream,report_revision) references public.storytelling_versions,
  foreign key (tenant_id,project_id,week_kind,week_version) references public.strategy_center_versions,
  foreign key (tenant_id,project_id,publication_id) references public.publications
);
alter table public.storytelling_publications enable row level security;
revoke all on public.storytelling_publications from public, anon, authenticated, service_role, cfos_telegram_worker, cfos_content_runner;
grant select on public.storytelling_publications to authenticated;
create policy storytelling_publications_read on public.storytelling_publications for select to authenticated
  using (cfos_private.is_member(tenant_id));

create function public.cfos_story_produce(p_tenant uuid,p_project uuid,p_stream uuid,p_revision integer,p_format text,p_order integer[] default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := cfos_private.require_role(p_tenant,array['owner','editor']);
  report jsonb;
  strategy integer;
  weekly integer;
  publication uuid;
  body text;
  title text;
  language text;
  labels jsonb;
begin
  perform 1 from public.projects where (tenant_id,id)=(p_tenant,p_project) for update;
  if not found then raise exception 'Project unavailable.' using errcode = '42501'; end if;
  select publication_id into publication from public.storytelling_publications
    where (tenant_id,project_id,stream,report_revision,content_format)=(p_tenant,p_project,p_stream,p_revision,p_format);
  if publication is not null then return publication; end if;
  if p_format is null or p_format not in ('Threads text','Carousel','Reels storyboard') then
    raise exception 'Unsupported content format.' using errcode = '22023';
  end if;
  report := public.cfos_story_public_report(p_tenant,p_project,p_stream,p_revision);
  if report is null or jsonb_array_length(report->'metrics') = 0 then
    raise exception 'An approved report with public metrics is required.' using errcode = '23514';
  end if;
  if p_order is not null and (
    cardinality(p_order) <> jsonb_array_length(report->'metrics') or
    array(select i from unnest(p_order) as items(i) order by i) <>
      array(select generate_series(1,jsonb_array_length(report->'metrics')))
  ) then raise exception 'Invalid public metric order.' using errcode = '22023'; end if;
  select strategy_version into strategy from public.storytelling_versions
    where (tenant_id,project_id,kind,stream,revision)=(p_tenant,p_project,'report',p_stream,p_revision);
  if not exists (select 1 from public.strategy_center_versions
    where (tenant_id,project_id,kind,version,status)=(p_tenant,p_project,'strategy',strategy,'approved')) then
    raise exception 'Report strategy is no longer current.' using errcode = '40001';
  end if;
  select version into weekly from public.strategy_center_versions
    where (tenant_id,project_id,kind,status)=(p_tenant,p_project,'week','approved')
      and content->>'strategy_version'=strategy::text
      and ((report->>'end')::date between (content->>'week_start')::date and (content->>'week_start')::date + 6)
    order by version desc limit 1;
  if weekly is null then raise exception 'The report end requires an approved weekly plan.' using errcode = '23514'; end if;
  select editorial_profile->>'language' into language from public.brand_configurations
    where (tenant_id,project_id)=(p_tenant,p_project);
  if language = 'ru' then
    title := 'Финансовый отчёт';
    labels := '{"debt":"Остаток долга","savings":"Накопления","contributions":"Взносы","investment_result":"Результат инвестиций","revenue":"Доходы","expense":"Расходы","profit":"Прибыль","interest":"Проценты","principal":"Основной долг","payment":"Платежи"}';
  else
    title := 'Financial report';
    labels := '{"debt":"Outstanding debt","savings":"Savings","contributions":"Contributions","investment_result":"Investment result","revenue":"Revenue","expense":"Expenses","profit":"Profit","interest":"Interest","principal":"Principal","payment":"Payments"}';
  end if;
  select string_agg((labels->>(metric->>'code')) || ' - ' ||
    case when metric->>'currency' in ('%', 'JPY') then metric->>'amount'
      else round((metric->>'amount')::numeric / 100, 2)::text end || ' ' || (metric->>'currency'),
    case when p_format='Threads text' then E'\n' else E'\n\n' end order by coalesce(array_position(p_order,pos::integer),pos::integer))
    into body from jsonb_array_elements(report->'metrics') with ordinality as metrics(metric,pos);
  if p_format='Threads text' and char_length(body) > 500 then
    raise exception 'The public figures exceed the Threads limit.' using errcode = '22023';
  end if;
  publication := cfos_private.apply_publication_as(actor,p_tenant,p_project,'create',
    p_title=>title,p_format=>p_format,p_initial_status=>'draft');
  perform cfos_private.apply_publication_as(actor,p_tenant,p_project,'edit',publication,1,title,body,p_format);
  insert into public.storytelling_publications(tenant_id,project_id,publication_id,stream,report_revision,week_version,content_format)
    values(p_tenant,p_project,publication,p_stream,p_revision,weekly,p_format);
  return publication;
end;
$$;

create function cfos_private.guard_story_copy()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if exists (select 1 from public.storytelling_publications
    where (tenant_id,project_id,publication_id)=(old.tenant_id,old.project_id,old.id)) then
    raise exception 'Report copy is generated from approved public figures.' using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger guard_story_copy before update of title,body,format on public.publications
  for each row when ((old.title,old.body,old.format) is distinct from (new.title,new.body,new.format))
  execute function cfos_private.guard_story_copy();

revoke all on function public.cfos_story_produce(uuid,uuid,uuid,integer,text,integer[]),cfos_private.guard_story_copy()
  from public, anon, authenticated, service_role, cfos_telegram_worker, cfos_content_runner;
grant execute on function public.cfos_story_produce(uuid,uuid,uuid,integer,text,integer[]) to authenticated;

revoke all on function cfos_private.valid_story_report(jsonb),
 public.cfos_storytelling_save(uuid,uuid,text,uuid,integer,jsonb),
 public.cfos_storytelling_approve(uuid,uuid,uuid,integer),
 public.cfos_story_public_report(uuid,uuid,uuid,integer)
 from public, anon, authenticated, service_role, cfos_telegram_worker, cfos_content_runner;
grant execute on function public.cfos_storytelling_save(uuid,uuid,text,uuid,integer,jsonb),
 public.cfos_storytelling_approve(uuid,uuid,uuid,integer),
 public.cfos_story_public_report(uuid,uuid,uuid,integer) to authenticated;

commit;
